/**
 * Competitor discovery scoring.
 *
 * Search engines, marketplace "similar items" and store search endpoints all
 * return plausible-looking products. Most are not real alternatives for the
 * shopper who would otherwise buy the anchor. This module scores a candidate
 * against the anchor on six dimensions and explains, in words, why it does or
 * does not qualify. It never fetches anything: descriptors come from a
 * capture (or, for snippet-only results, from the search result), and the
 * analyst can correct them in the study file.
 *
 * Rules that make a match misleading regardless of score:
 * - a different product category (a saree blouse is not a saree);
 * - the same product resold elsewhere (a marketplace copy is a channel, not a competitor);
 * - not sold to shoppers in India;
 * - a different audience (kids vs adults);
 * - a price more than 4x apart (a different market tier, not a substitute);
 * - only seen in a search snippet: it may qualify later, but is unverified now.
 */
import type { CandidateRole, DiscoveryResult, ProductDescriptor } from "./contracts";

export const WEIGHTS = { attributes: 0.3, price: 0.25, use: 0.15, positioning: 0.15, channel: 0.15 } as const;
export const QUALIFY_SCORE = 0.45;
/** Price ratios (candidate / anchor). */
export const PRICE_BANDS = { direct: [0.67, 1.5], near: [0.4, 2.5], substitute: [0.25, 4] } as const;

const attrKey = (a: string) => a.split(":")[0];

/** Materials a shopper treats as close substitutes (V4): a different fabric in the same family costs half. */
export const MATERIAL_FAMILY: Record<string, string> = {
  cotton: "natural-plant", "mul-cotton": "natural-plant", linen: "natural-plant", chanderi: "natural-plant", denim: "natural-plant",
  silk: "natural-silk", organza: "natural-silk", georgette: "sheer", modal: "regenerated", rayon: "regenerated",
  polyester: "synthetic", leather: "hide", suede: "hide",
};
const family = (token: string) => (attrKey(token) === "fabric" ? MATERIAL_FAMILY[token.split(":")[1]] : undefined);

function attributeScore(anchor: string[], cand: string[]) {
  if (!anchor.length) return { score: 0.5, shared: [] as string[], differs: [] as string[], related: [] as string[] };
  const c = new Set(cand);
  const shared = anchor.filter((a) => c.has(a));
  // A different value for the same key ("pattern:plain" vs "pattern:block-print") is a real difference;
  // a key the candidate does not describe is unknown and costs half; a related material earns half.
  const differs = anchor.filter((a) => !c.has(a) && cand.some((x) => attrKey(x) === attrKey(a)));
  const related = differs.filter((a) => family(a) && cand.some((x) => family(x) === family(a)));
  const unknown = anchor.length - shared.length - differs.length;
  return { score: (shared.length + unknown * 0.5 + related.length * 0.5) / anchor.length, shared, differs, related };
}

function priceScore(ratio: number) {
  const within = (b: readonly [number, number]) => ratio >= b[0] && ratio <= b[1];
  return within(PRICE_BANDS.direct) ? 1 : within(PRICE_BANDS.near) ? 0.5 : within(PRICE_BANDS.substitute) ? 0.2 : 0;
}

const TIERS = ["value", "mid", "premium"] as const;

export function scoreCandidate(listing_id: string, anchor: ProductDescriptor, cand: ProductDescriptor): DiscoveryResult {
  const reasons: string[] = [];
  const misleading: string[] = [];
  // Compare per unit when one listing is a pack ("Pack of 3 socks" against a single pair).
  const packA = anchor.pack ?? 1;
  const packC = cand.pack ?? 1;
  const ratio = cand.price / packC / (anchor.price / packA);
  const pct = (x: number) => `${Math.round(x * 100)}%`;

  const category = cand.category === anchor.category ? 1 : 0;
  if (!category) misleading.push(`Different category (${cand.category}, anchor is ${anchor.category}).`);

  const attr = attributeScore(anchor.attributes, cand.attributes);
  if (attr.shared.length) reasons.push(`Shares ${attr.shared.map((a) => a.replace(":", " ")).join(", ")}.`);
  if (attr.differs.length) reasons.push(`Differs on ${attr.differs.map(attrKey).join(", ")} (${cand.attributes.filter((x) => attr.differs.some((d) => attrKey(d) === attrKey(x))).join(", ")}).`);

  const price = priceScore(ratio);
  reasons.push(`Price ₹${cand.price} is ${pct(ratio)} of the anchor's ₹${anchor.price}.`);
  if (ratio < PRICE_BANDS.substitute[0] || ratio > PRICE_BANDS.substitute[1]) misleading.push(`Price is ${pct(ratio)} of the anchor: a different market tier, not a substitute.`);

  const sharedUse = cand.use_cases.filter((u) => anchor.use_cases.includes(u));
  const use = anchor.use_cases.length ? (sharedUse.length ? 1 : 0) : 0.5;
  if (sharedUse.length) reasons.push(`Same use: ${sharedUse.join(", ")}.`);
  else if (anchor.use_cases.length) reasons.push(`No shared use case (${cand.use_cases.join(", ") || "none stated"}).`);

  const itemGap = Math.abs(TIERS.indexOf(cand.positioning) - TIERS.indexOf(anchor.positioning));
  // Brand positioning: where each seller's whole range sits, not just this item (a premium brand's sale item is still premium).
  const storeGap = anchor.store_tier && cand.store_tier ? Math.abs(TIERS.indexOf(cand.store_tier) - TIERS.indexOf(anchor.store_tier)) : null;
  const gap = storeGap == null ? itemGap : Math.max(itemGap, storeGap);
  const positioning = gap === 0 ? 1 : gap === 1 ? 0.5 : 0;
  if (itemGap) reasons.push(`Positioned ${cand.positioning}; anchor is ${anchor.positioning}.`);
  if (storeGap) reasons.push(`Seller's range is ${cand.store_tier}; the anchor's seller is ${anchor.store_tier}.`);
  if (packA !== packC) reasons.push(`Sold as ${packC > 1 ? `a pack of ${packC}` : "a single unit"}; anchor is ${packA > 1 ? `a pack of ${packA}` : "a single unit"}. Prices compared per unit.`);
  const construction = (d: ProductDescriptor) => d.attributes.find((t) => attrKey(t) === "construction");
  const constructionDiffers = !!construction(anchor) && !!construction(cand) && construction(anchor) !== construction(cand);
  if (attr.related.length) reasons.push(`Related material (${attr.related.map((a) => a.split(":")[1]).join(", ")} family).`);
  if (cand.channels.includes("marketplace") && !anchor.channels.includes("marketplace")) reasons.push("Marketplace listing: price and stock may be set by a reseller, not the brand.");

  const sharedChannel = cand.channels.filter((c) => anchor.channels.includes(c));
  const channel = !cand.ships_in_india ? 0 : sharedChannel.length ? 1 : 0.5;
  if (!cand.ships_in_india) misleading.push("Not sold to shoppers in India.");
  else if (sharedChannel.length) reasons.push(`Sold through the same channel (${sharedChannel.join(", ")}).`);

  if (!audiencesOverlap(anchor.audience, cand.audience)) misleading.push(`Different audience (${cand.audience}; anchor is ${anchor.audience}).`);
  if (cand.same_product_as) misleading.push(`Same product as ${cand.same_product_as}, sold through another channel.`);

  const score = category
    ? Math.round((WEIGHTS.attributes * attr.score + WEIGHTS.price * price + WEIGHTS.use * use + WEIGHTS.positioning * positioning + WEIGHTS.channel * channel) * 100) / 100
    : 0;
  if (category && score < QUALIFY_SCORE) misleading.push(`Overall similarity ${score} is below ${QUALIFY_SCORE}.`);

  let role: CandidateRole;
  if (misleading.length) role = "not_a_competitor";
  else if (ratio < PRICE_BANDS.direct[0]) role = "price_challenger";
  else if (ratio > PRICE_BANDS.direct[1]) role = "premium_peer";
  else if (attr.score < 0.6 || gap || constructionDiffers || packA !== packC) role = "adjacent";
  else role = "direct";

  const verified = cand.evidence_source === "listing";
  if (!verified) misleading.push("Only seen in a search snippet: price and attributes are unverified until the listing is read.");

  return {
    listing_id,
    score,
    dimensions: { category, attributes: Math.round(attr.score * 100) / 100, price, use, positioning, channel },
    role,
    qualifies: role !== "not_a_competitor" && verified,
    reasons,
    misleading,
  };
}

/** "adult-unisex" overlaps "adult-men"; "kids-unisex" does not overlap "adult-women". */
export function audiencesOverlap(a: string, b: string) {
  if (a === b) return true;
  const [ageA, genderA = "unisex"] = a.split("-");
  const [ageB, genderB = "unisex"] = b.split("-");
  return ageA === ageB && (genderA === "unisex" || genderB === "unisex" || genderA === genderB);
}

/** Attribute tokens a Shopify store already publishes as tags ("Fabric_Mul Cotton", "Colour: Black"). */
export function attributesFromTags(tags: string[]): string[] {
  const out = new Set<string>();
  for (const t of tags) {
    const m = t.match(/^(fabric|colou?r|pattern|occasion|fit|sleeve|neck|material)\s*[_:]\s*(.+)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase().replace("color", "colour");
    out.add(`${key}:${m[2].trim().toLowerCase().replace(/\s+/g, "-")}`);
  }
  return [...out].sort();
}
