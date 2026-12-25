import {
  DEFAULT_COLOUR_FAMILIES,
  GARMENT_NOUNS,
  SIGNALS,
  STOPWORDS,
  TOPIC_RULES,
  canonicalColour,
  careQuestionsIn,
  instructionRules,
  languageOf,
  isSegment,
  normalise,
  normaliseSize,
  orderRefsIn,
  quantityIn,
  singular,
  sizeOf,
  tokens,
} from "./text";
import type {
  CatalogueItem,
  Category,
  PastedMessage,
  MessageAnalysis,
  ProductReference,
  Topic,
} from "./types";

/** Catalogue view used for matching. `availabilityTrusted` is false when the snapshot is stale. */
export type CatalogueIndex = {
  items: CatalogueItem[];
  colours: Map<string, CatalogueItem[]>;
  titleWords: Set<string>;
  /** Broad colour word → catalogue items in that family (close matches only). */
  families: Map<string, CatalogueItem[]>;
  availabilityTrusted: boolean;
};

/** True when a catalogue colour belongs to a family: the family word or a member, as whole words. */
function inFamily(colour: string, family: string, members: string[]): boolean {
  const padded = ` ${colour} `;
  return [family, ...members]
    .map((m) => normalise(m))
    .filter(Boolean)
    .some((m) => padded.includes(` ${m} `));
}

export function indexCatalogue(
  items: CatalogueItem[],
  availabilityTrusted: boolean,
  families: Record<string, string[]> = {},
): CatalogueIndex {
  const colours = new Map<string, CatalogueItem[]>();
  const titleWords = new Set<string>();
  const familyMap = new Map<string, CatalogueItem[]>();
  const config = { ...DEFAULT_COLOUR_FAMILIES, ...families };
  for (const item of items) {
    const words = [item.colour ?? "", ...(item.colourAliases ?? [])]
      .map((c) => canonicalColour(normalise(c)))
      .filter(Boolean);
    for (const c of new Set(words))
      colours.set(c, [...(colours.get(c) ?? []), item]);
    for (const w of tokens(normalise(item.title))) titleWords.add(singular(w));
    const colour = normalise(item.colour ?? "");
    if (!colour) continue;
    for (const [family, members] of Object.entries(config)) {
      const key = canonicalColour(normalise(family));
      if (inFamily(colour, key, members))
        familyMap.set(key, [...(familyMap.get(key) ?? []), item]);
    }
  }
  return {
    items,
    colours,
    titleWords,
    families: familyMap,
    availabilityTrusted,
  };
}

function titleHits(item: CatalogueItem, words: Set<string>): number {
  return tokens(normalise(item.title)).filter((w) => words.has(singular(w)))
    .length;
}

function slug(parts: (string | null)[]): string {
  return parts
    .filter(Boolean)
    .join("-")
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 48);
}

function statusFor(
  item: CatalogueItem,
  quantity: number,
  trusted: boolean,
): ProductReference["status"] {
  const available = trusted ? item.available : null;
  if (available == null) return "availability_unknown";
  if (available <= 0) return "out_of_stock";
  return quantity > available ? "insufficient_stock" : "available";
}

/**
 * Catalogue colours named in the message; two-word colours ("sky blue") win
 * over their parts. A broad colour word with no exact catalogue colour falls
 * back to its family ("laal" → Maroon, Rani) when `families` is allowed.
 */
function coloursIn(
  toks: string[],
  cat: CatalogueIndex,
  families: boolean,
): { key: string; family: boolean }[] {
  const found = new Map<string, boolean>();
  for (let i = 0; i < toks.length; i++) {
    const one = canonicalColour(toks[i]);
    const pair = `${one} ${canonicalColour(toks[i + 1] ?? "")}`;
    if (cat.colours.has(pair)) {
      found.set(pair, false);
      i++;
    } else if (cat.colours.has(one)) found.set(one, false);
    else if (families && cat.families.has(one) && !found.has(one))
      found.set(one, true);
  }
  return [...found].map(([key, family]) => ({ key, family }));
}

/** Extracts product references for one message. Judges each colour separately. */
export function extractReferences(
  toks: string[],
  cat: CatalogueIndex,
): ProductReference[] {
  const words = new Set(toks.map(singular));
  const { quantity, stated } = quantityIn(toks);
  const sizes = [...new Set(toks.map(sizeOf).filter((s): s is string => !!s))];
  const segment = toks.find(isSegment) ?? null;
  const catalogueNoun =
    toks
      .map(singular)
      .find((w) => cat.titleWords.has(w) && GARMENT_NOUNS.has(w)) ?? null;
  const foreignNounAt = toks.findIndex(
    (w) => GARMENT_NOUNS.has(singular(w)) && !cat.titleWords.has(singular(w)),
  );
  // Families stay out of requests for a garment the catalogue does not carry.
  const colours = coloursIn(toks, cat, !(foreignNounAt >= 0 && !catalogueNoun));
  const refs: ProductReference[] = [];
  const base = { quantity, quantityStated: stated, candidates: [] as string[] };

  if (!colours.length && foreignNounAt >= 0 && !catalogueNoun) {
    const noun = singular(toks[foreignNounAt]);
    const prev = toks[foreignNounAt - 1];
    const modifier =
      prev && /^[a-z]{3,20}$/.test(prev) && !STOPWORDS.has(prev)
        ? canonicalColour(prev)
        : null;
    refs.push({
      ...base,
      item: `uncatalogued:${slug([modifier, noun])}`,
      status: "not_in_catalogue",
      colour: null,
      size: null,
    });
    return refs;
  }

  const groups: ({ key: string; family: boolean } | null)[] = colours.length
    ? colours
    : catalogueNoun
      ? [null]
      : [];
  for (const group of groups) {
    const colour = group?.key ?? null;
    const close = group?.family
      ? {
          colourMatch: {
            kind: "close_match" as const,
            asked: group.key,
            family: group.key,
          },
        }
      : {};
    let pool = group
      ? (group.family ? cat.families : cat.colours).get(group.key)!
      : cat.items.filter((i) => titleHits(i, words) > 0);
    const best = Math.max(0, ...pool.map((i) => titleHits(i, words)));
    if (best > 0) pool = pool.filter((i) => titleHits(i, words) === best);
    const noun = catalogueNoun ?? "item";
    if (
      segment &&
      !pool.some((i) =>
        normalise(i.size ?? "").includes(segment.replace(/s$/, "")),
      )
    ) {
      refs.push({
        ...base,
        item: `uncatalogued:${slug([segment.replace(/^(kid|child|children|childrens)$/, "kids"), noun])}`,
        status: "not_in_catalogue",
        colour,
        size: segment,
      });
      continue;
    }
    if (sizes.length) {
      const sized = pool.filter((i) =>
        sizes.includes(normaliseSize(i.size) ?? ""),
      );
      if (!sized.length) {
        refs.push({
          ...base,
          item: `uncatalogued:${slug([colour, noun, "size", sizes[0]])}`,
          status: "not_in_catalogue",
          colour,
          size: sizes[0],
        });
        continue;
      }
      pool = sized;
    }
    if (pool.length === 1) {
      const item = pool[0];
      refs.push({
        ...base,
        ...close,
        item: item.sku,
        status: statusFor(item, quantity, cat.availabilityTrusted),
        colour: item.colour,
        size: item.size,
      });
    } else if (pool.length > 1) {
      refs.push({
        ...base,
        ...close,
        item: `ambiguous:${slug([colour, noun])}`,
        status: "ambiguous",
        colour,
        size: sizes[0] ?? null,
        candidates: pool.map((i) => i.sku).sort(),
      });
    }
  }
  return refs;
}

function choose(
  found: Set<Category>,
  orderRefs: string[],
): { category: Category; rule: string | null } {
  const set = new Set(found);
  if (set.size > 1) set.delete("compliment_or_other");
  const has = (c: Category) => set.has(c);
  if (set.size === 0) return { category: "unclear", rule: "no_pattern" };
  if (set.size === 1) return { category: [...set][0], rule: null };
  if (has("return_or_complaint") && has("payment_claim"))
    return { category: "unclear", rule: "conflicting_signals" };
  if (has("return_or_complaint"))
    return {
      category: "return_or_complaint",
      rule: "complaint_takes_precedence",
    };
  if (has("payment_claim"))
    return {
      category: "payment_claim",
      rule: "payment_claim_takes_precedence",
    };
  // order_status + product_request: only an explicit order reference decides it.
  if (orderRefs.length)
    return { category: "order_status", rule: "order_reference_present" };
  return { category: "unclear", rule: "conflicting_signals" };
}

export function classifyMessage(
  message: PastedMessage,
  cat: CatalogueIndex,
  /** A product is open, so "this" or "it" can refer to it. */
  productOpen = false,
): MessageAnalysis {
  const t = normalise(message.text);
  // "blouse piece" is a saree question, not a request for a blouse.
  const toks = tokens(t).filter(
    (w, i, all) =>
      !(w === "blouse" && /^(piece|pieces|pc|kapda)$/.test(all[i + 1] ?? "")),
  );
  const instructions = instructionRules(t);
  const orderRefs = [
    ...new Set([
      ...(message.orderRef ? [message.orderRef.toUpperCase()] : []),
      ...orderRefsIn(t),
    ]),
  ];
  const references = extractReferences(toks, cat);
  const careQuestions = careQuestionsIn(message.text);
  const productHint =
    productOpen ||
    careQuestions.length > 0 ||
    references.length > 0 ||
    toks.some(
      (w) => GARMENT_NOUNS.has(singular(w)) || cat.titleWords.has(singular(w)),
    );
  const rules: string[] = [...instructions];
  const found = new Set<Category>();
  for (const s of SIGNALS) {
    if (!s.re.test(t)) continue;
    if (s.category === "product_request" && !productHint) continue;
    found.add(s.category);
    rules.push(`${s.category}:${s.rule}`);
  }
  const decided = choose(found, orderRefs);
  if (decided.rule) rules.push(`choice:${decided.rule}`);
  const topics: Topic[] =
    decided.category === "product_request"
      ? TOPIC_RULES.filter(([, re]) => re.test(t)).map(([topic]) => topic)
      : [];
  if (decided.category === "product_request" && !topics.length)
    topics.push("availability");
  return {
    messageId: message.id,
    citation: `pasted/messages/${message.id}`,
    category: decided.category,
    rules,
    candidates: decided.category === "unclear" ? [...found].sort() : [],
    topics,
    references: decided.category === "product_request" ? references : [],
    orderRefs,
    flags: instructions.length ? ["untrusted_instruction"] : [],
    careQuestions: decided.category === "product_request" ? careQuestions : [],
    language: languageOf(message.text),
  };
}
