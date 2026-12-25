/**
 * Wholesale catalogue planner. Pure and deterministic: a product snapshot + a catalogue request in,
 * an ordered page plan with exclusions and caveats out. It never writes, sends or publishes anything.
 *
 * Safety rules enforced here (and tested):
 * - only the requested buyer tier's price is copied into the plan; other tiers and cost are never read
 *   into output fields;
 * - unknown stock (null) is never shown as available; stale stock is shown as "to be confirmed";
 * - free-text descriptions and internal notes are never copied; only reviewed facts are shown, and
 *   phone numbers / emails inside them are redacted.
 */
import type {
  CatalogueItem,
  CataloguePage,
  CataloguePlan,
  CatalogueProduct,
  CatalogueRequest,
  CatalogueSnapshot,
  Exclusion,
  ExclusionReason,
  TierPrice,
  VariantLine,
} from "./types";
import {
  cleanText,
  daysBetween,
  formatDate,
  formatPaise,
  hash,
  isIsoDate,
  isMoney,
} from "./text";

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const MAX_DETAILS = 4;

function validTierPrice(
  price: TierPrice | undefined,
): price is TierPrice & { pricePaise: number } {
  return !!price && isMoney(price.pricePaise) && price.pricePaise > 0;
}

function matchesFilter(
  p: CatalogueProduct,
  req: CatalogueRequest,
  tierPrice: number | null,
) {
  const f = req.filter;
  const same = (a: string | null, list?: string[]) =>
    !list?.length ||
    (!!a && list.some((x) => x.toLowerCase() === a.toLowerCase()));
  if (!same(p.category, f.categories) || !same(p.fabric, f.fabrics))
    return false;
  if (f.newSince && !(isIsoDate(p.arrivedOn) && p.arrivedOn >= f.newSince))
    return false;
  // A product with no price for this tier cannot be placed in a band; it is kept so the exclusion is visible.
  if (f.priceBand && tierPrice !== null) {
    if (f.priceBand.minPaise != null && tierPrice < f.priceBand.minPaise)
      return false;
    if (f.priceBand.maxPaise != null && tierPrice > f.priceBand.maxPaise)
      return false;
  }
  return true;
}

type Built = {
  item: CatalogueItem | null;
  exclusions: Exclusion[];
  caveats: string[];
};

function buildItem(
  p: CatalogueProduct,
  req: CatalogueRequest,
  stale: boolean,
): Built {
  const caveats: string[] = [];
  const reasons: ExclusionReason[] = [];
  const code = p.businessCode ? cleanText(p.businessCode, 40).text : null;
  const price = p.prices[req.buyerTier];
  if (!validTierPrice(price)) reasons.push("price_missing_for_tier");
  const hero =
    p.heroPhotoRef && p.photos.some((ph) => ph.ref === p.heroPhotoRef)
      ? p.heroPhotoRef
      : null;
  if (!hero) reasons.push("no_hero_photo");
  const reviewed = p.facts.filter((f) => f.reviewed === true);
  const unreviewed = p.facts.length - reviewed.length;
  if (unreviewed > 0 && reviewed.length === 0) reasons.push("unreviewed_facts");
  else if (unreviewed > 0)
    caveats.push(`${code ?? p.id}: ${unreviewed} unreviewed fact(s) left out.`);

  // Stock. null stays unknown; 0 is a verified zero; negative is a conflict and treated as unknown.
  const variantExclusions: Exclusion[] = [];
  const lines: VariantLine[] = [];
  let knownZero = 0;
  for (const v of p.variants) {
    let units = v.availableUnits;
    if (units !== null && (!Number.isInteger(units) || units < 0)) {
      caveats.push(
        `${code ?? p.id}/${v.id}: stock figure ${String(units)} is not a valid count; shown as to be confirmed.`,
      );
      units = null;
    }
    let stock: string;
    if (p.madeToOrder) stock = "Made to order";
    else if (units === 0) {
      knownZero++;
      variantExclusions.push({
        productId: p.id,
        variantId: v.id,
        code,
        reasons: ["variant_out_of_stock"],
      });
      continue;
    } else if (units === null || stale) stock = "Stock to be confirmed";
    else
      stock =
        req.stockDisplay === "levels" ? `${units} pcs available` : "Available";
    lines.push({
      id: v.id,
      design: cleanText(v.design, 40).text,
      colourway: cleanText(v.colourway, 40).text,
      sizes: v.sizes.map((s) => cleanText(s, 24).text),
      stock,
    });
  }
  if (
    !p.madeToOrder &&
    p.variants.length > 0 &&
    knownZero === p.variants.length
  )
    reasons.push("out_of_stock");

  if (reasons.length)
    return {
      item: null,
      exclusions: [{ productId: p.id, code, reasons }],
      caveats,
    };

  const details: string[] = [];
  for (const f of reviewed.slice(0, MAX_DETAILS)) {
    const label = cleanText(f.label, 30);
    const value = cleanText(f.value, 80);
    if (label.redacted || value.redacted)
      caveats.push(`${code ?? p.id}: contact details removed from a fact.`);
    if (label.text && value.text) details.push(`${label.text}: ${value.text}`);
  }
  if (!code) caveats.push(`${p.id}: business code not recorded.`);
  const tp = price as TierPrice & { pricePaise: number };
  const moqValid = tp.moq !== null && Number.isInteger(tp.moq) && tp.moq > 0;
  const unit =
    tp.moqUnit === "pack"
      ? tp.moq === 1
        ? "pack"
        : "packs"
      : tp.moq === 1
        ? "piece"
        : "pcs";
  return {
    item: {
      productId: p.id,
      heroPhotoRef: hero as string,
      title: cleanText(p.title, 70).text,
      code: code ?? "Code not recorded",
      details,
      price: `${formatPaise(tp.pricePaise)} / piece${req.pricesIncludeGst ? ", with GST" : ""}`,
      pricePaise: tp.pricePaise,
      moq: moqValid ? `MOQ ${tp.moq} ${unit}` : "Smallest order: ask us",
      pack: tp.pack ? cleanText(tp.pack.label, 40).text || null : null,
      variants: lines,
    },
    exclusions: variantExclusions,
    caveats,
  };
}

function abstain(
  snapshot: CatalogueSnapshot,
  req: CatalogueRequest,
  caveat: string,
): CataloguePlan {
  const base = {
    agent: "wholesale-catalogue" as const,
    status: "abstained" as const,
    requestId: req.id,
    merchantId: snapshot.merchantId,
    tier: req.buyerTier,
    fingerprint: hash([
      "wholesale-catalogue",
      snapshot.merchantId,
      req.id,
      req.buyerTier,
    ]),
    pages: [],
    excluded: [],
    caveats: [caveat],
    evidence: { snapshotCapturedAt: snapshot.capturedAt, productIds: [] },
    authorizedActions: [] as [],
  };
  return { ...base, revision: hash(base) };
}

export function planCatalogue(
  snapshot: CatalogueSnapshot,
  req: CatalogueRequest,
): CataloguePlan {
  if (!snapshot.tiers.includes(req.buyerTier))
    return abstain(
      snapshot,
      req,
      `Buyer tier "${cleanText(req.buyerTier, 30).text}" is not a configured price tier.`,
    );
  if (!isIsoDate(req.asOf))
    return abstain(snapshot, req, "Catalogue date is missing or invalid.");

  const caveats: string[] = [];
  const captured = String(snapshot.capturedAt ?? "").slice(0, 10);
  const staleAfter = req.staleAfterDays ?? 1;
  const stale =
    !isIsoDate(captured) || daysBetween(captured, req.asOf) > staleAfter;
  if (stale)
    caveats.push(
      `Stock snapshot from ${isIsoDate(captured) ? formatDate(captured) : "an unknown date"} is older than ${staleAfter} day(s); stock is shown as to be confirmed.`,
    );

  const items: Array<{ section: string; item: CatalogueItem }> = [];
  const excluded: Exclusion[] = [];
  const codes = new Map<string, string[]>();
  const sorted = [...snapshot.products].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const p of sorted) {
    const tp = p.prices[req.buyerTier];
    if (!matchesFilter(p, req, validTierPrice(tp) ? tp.pricePaise : null))
      continue;
    const built = buildItem(p, req, stale);
    excluded.push(...built.exclusions);
    caveats.push(...built.caveats);
    if (!built.item) continue;
    const key = (req.sectionBy === "fabric" ? p.fabric : p.category) ?? "";
    items.push({
      section: cleanText(key, 40).text || "Other",
      item: built.item,
    });
    if (p.businessCode)
      codes.set(p.businessCode, [...(codes.get(p.businessCode) ?? []), p.id]);
  }
  for (const [code, ids] of codes)
    if (ids.length > 1)
      caveats.push(
        `Business code ${cleanText(code, 40).text} is used by ${ids.length} products; check before sharing.`,
      );

  const branding = req.branding;
  const gstinRaw = branding.gstin?.trim().toUpperCase() ?? null;
  let gstin: string | null = null;
  if (branding.showGstin) {
    if (gstinRaw && GSTIN.test(gstinRaw)) gstin = gstinRaw;
    else
      caveats.push(
        "GSTIN display was requested but no valid GSTIN is recorded; it is left off.",
      );
  }
  const businessName = cleanText(branding.businessName, 60, false).text;

  const pages: CataloguePage[] = [
    {
      number: 1,
      kind: "cover",
      title: cleanText(req.title, 60).text,
      businessName,
      logoRef: branding.logoRef ?? null,
      gstin,
      subtitle: `Trade price list · ${formatDate(req.asOf)}`,
    },
  ];
  const perPage = Math.min(
    12,
    Math.max(1, Math.floor(req.productsPerPage ?? 4)),
  );
  const sections = [...new Set(items.map((i) => i.section))].sort();
  for (const section of sections) {
    const inSection = items
      .filter((i) => i.section === section)
      .map((i) => i.item)
      .sort((a, b) =>
        a.code < b.code
          ? -1
          : a.code > b.code
            ? 1
            : a.productId < b.productId
              ? -1
              : 1,
      );
    for (let i = 0; i < inSection.length; i += perPage)
      pages.push({
        number: pages.length + 1,
        kind: "products",
        section,
        items: inSection.slice(i, i + perPage),
      });
  }
  pages.push({
    number: pages.length + 1,
    kind: "contact",
    businessName,
    contactLine: cleanText(branding.contactLine, 120, false).text,
    gstin,
    note: `Prices are per piece for trade buyers${req.pricesIncludeGst ? " and include GST" : ""}. Stock and terms are confirmed when you place the order.`,
  });
  if (!items.length) caveats.push("No products qualify for this catalogue.");

  const base = {
    agent: "wholesale-catalogue" as const,
    status: "planned" as const,
    requestId: req.id,
    merchantId: snapshot.merchantId,
    tier: req.buyerTier,
    fingerprint: hash([
      "wholesale-catalogue",
      snapshot.merchantId,
      req.id,
      req.buyerTier,
    ]),
    pages,
    excluded,
    caveats: [...new Set(caveats)],
    evidence: {
      snapshotCapturedAt: snapshot.capturedAt,
      productIds: items.map((i) => i.item.productId).sort(),
    },
    authorizedActions: [] as [],
  };
  return { ...base, revision: hash(base) };
}
