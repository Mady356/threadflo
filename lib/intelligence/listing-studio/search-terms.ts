/**
 * Search words buyers use. A vocabulary of Indian ethnic-wear terms (weave, region, fabric, work, occasion) with
 * English, Hindi (Devanagari) and Hinglish spellings. A term is used only when a reviewed fact (an accepted `Fact`
 * from resolveFacts: reviewId, accepted basis, no conflict) in the term's slot names it. Nothing is inferred from a
 * photo, a supplier description or OCR text: this module never receives them.
 *
 * Purity, handloom and certification wording ("pure silk", "handloom", "Silk Mark", "GI") carries legal and buyer
 * trust risk, so it needs a declared basis, and certification needs the label itself. Otherwise the fact is refused
 * here, as `unsafeReason` in content.ts refuses contact details and price claims.
 */
import { unsafeReason, type Fact } from "./content";
import type { CategoryKind } from "./image-qa";

export type TermKind = "weave" | "region" | "fabric" | "work" | "occasion";
export type VocabularyTerm = {
  id: string;
  kind: TermKind;
  en: string;
  hi: string;
  /** Latin-script spellings buyers type, first is preferred. */
  hinglish: string[];
  /** Lower-case words that, inside a reviewed value, name this term. */
  aliases: string[];
  /** The fact slots that must hold a reviewed value naming the term before it can be used. */
  requires: string[];
};

/** Status of the table itself: drafted by this agent, not yet reviewed by the owner or a native speaker. */
export const VOCABULARY_STATUS = "draft_for_owner_review" as const;

const WEAVE = ["craft", "origin", "fabric"];
const WORK = ["craft", "zari"];
const t = (
  id: string,
  kind: TermKind,
  en: string,
  hi: string,
  hinglish: string[],
  requires: string[],
  aliases: string[] = hinglish,
): VocabularyTerm => ({ id, kind, en, hi, hinglish, aliases, requires });

export const VOCABULARY: VocabularyTerm[] = [
  // Weaves
  t(
    "banarasi",
    "weave",
    "Banarasi",
    "बनारसी",
    ["banarasi", "benarasi", "banarsi"],
    WEAVE,
    ["banarasi", "benarasi", "banarsi", "varanasi"],
  ),
  t(
    "kanjivaram",
    "weave",
    "Kanjivaram",
    "कांजीवरम",
    ["kanjivaram", "kanjeevaram", "kanchipuram"],
    WEAVE,
    ["kanjivaram", "kanjeevaram", "kanchipuram", "kancheepuram"],
  ),
  t("chanderi", "weave", "Chanderi", "चंदेरी", ["chanderi"], WEAVE),
  t("paithani", "weave", "Paithani", "पैठणी", ["paithani"], WEAVE),
  t("patola", "weave", "Patola", "पटोला", ["patola", "patan patola"], WEAVE, [
    "patola",
  ]),
  t("ikat", "weave", "Ikat", "इकत", ["ikat", "ikkat"], WEAVE),
  t("jamdani", "weave", "Jamdani", "जामदानी", ["jamdani"], WEAVE),
  t(
    "kota_doria",
    "weave",
    "Kota Doria",
    "कोटा डोरिया",
    ["kota doria", "kota"],
    WEAVE,
    ["kota doria"],
  ),
  // Regions
  t(
    "lucknowi",
    "region",
    "Lucknowi",
    "लखनवी",
    ["lucknowi"],
    ["origin", "craft"],
    ["lucknowi", "lucknow"],
  ),
  t(
    "jaipuri",
    "region",
    "Jaipuri",
    "जयपुरी",
    ["jaipuri"],
    ["origin", "craft"],
    ["jaipuri", "jaipur"],
  ),
  t(
    "rajasthani",
    "region",
    "Rajasthani",
    "राजस्थानी",
    ["rajasthani"],
    ["origin", "craft"],
    ["rajasthani", "rajasthan"],
  ),
  t(
    "bengal",
    "region",
    "Bengal",
    "बंगाल",
    ["bengal", "bengali"],
    ["origin"],
    ["bengal", "bengali"],
  ),
  // Fabrics
  t("silk", "fabric", "Silk", "सिल्क", ["silk", "resham"], ["fabric", "fibre"]),
  t(
    "cotton",
    "fabric",
    "Cotton",
    "सूती",
    ["cotton", "suti"],
    ["fabric", "fibre"],
  ),
  t(
    "tussar",
    "fabric",
    "Tussar",
    "टसर",
    ["tussar", "tasar", "tussore"],
    ["fabric", "fibre"],
  ),
  t("georgette", "fabric", "Georgette", "जॉर्जेट", ["georgette"], ["fabric"]),
  t("chiffon", "fabric", "Chiffon", "शिफॉन", ["chiffon"], ["fabric"]),
  t("organza", "fabric", "Organza", "ऑर्गेंज़ा", ["organza"], ["fabric"]),
  t("linen", "fabric", "Linen", "लिनन", ["linen"], ["fabric", "fibre"]),
  t("crepe", "fabric", "Crepe", "क्रेप", ["crepe"], ["fabric"]),
  // Work
  t("zari", "work", "Zari", "ज़री", ["zari", "jari"], WORK),
  t("zardozi", "work", "Zardozi", "ज़रदोज़ी", ["zardozi", "zardosi"], WORK),
  t(
    "gota_patti",
    "work",
    "Gota Patti",
    "गोटा पट्टी",
    ["gota patti", "gota"],
    WORK,
    ["gota patti", "gota"],
  ),
  t(
    "bandhani",
    "work",
    "Bandhani",
    "बांधनी",
    ["bandhani", "bandhej", "bandhni"],
    ["craft"],
  ),
  t(
    "leheriya",
    "work",
    "Leheriya",
    "लहरिया",
    ["leheriya", "lehariya", "laheriya"],
    ["craft"],
  ),
  t(
    "chikankari",
    "work",
    "Chikankari",
    "चिकनकारी",
    ["chikankari", "chikan"],
    ["craft"],
  ),
  t("kalamkari", "work", "Kalamkari", "कलमकारी", ["kalamkari"], ["craft"]),
  t("ajrakh", "work", "Ajrakh", "अजरख", ["ajrakh", "ajrak"], ["craft"]),
  t(
    "block_print",
    "work",
    "Hand Block Print",
    "हैंड ब्लॉक प्रिंट",
    ["block print", "hand block"],
    ["craft"],
    ["block print", "hand block", "block printed"],
  ),
  t(
    "mirror_work",
    "work",
    "Mirror Work",
    "शीशा वर्क",
    ["mirror work", "shisha"],
    ["craft"],
  ),
  // Occasions: a merchant's positioning, used only from a reviewed `merchandising.occasion` fact.
  t(
    "wedding",
    "occasion",
    "Wedding",
    "शादी",
    ["wedding", "shaadi", "shadi"],
    ["occasion"],
  ),
  t(
    "festive",
    "occasion",
    "Festive",
    "त्योहार",
    ["festive", "tyohar"],
    ["occasion"],
    ["festive", "festival", "tyohar"],
  ),
  t(
    "party_wear",
    "occasion",
    "Party Wear",
    "पार्टी वियर",
    ["party wear"],
    ["occasion"],
    ["party wear", "party"],
  ),
  t(
    "daily_wear",
    "occasion",
    "Daily Wear",
    "डेली वियर",
    ["daily wear", "everyday"],
    ["occasion"],
    ["daily wear", "everyday", "casual"],
  ),
];

const NOUN: Record<CategoryKind, { en: string[]; hi: string | null }> = {
  saree: { en: ["saree", "sari"], hi: "साड़ी" },
  kurta: { en: ["kurta"], hi: "कुर्ता" },
  lehenga: { en: ["lehenga", "lehnga"], hi: "लहंगा" },
  dupatta: { en: ["dupatta"], hi: "दुपट्टा" },
  cap: { en: ["cap"], hi: "टोपी" },
  other: { en: [], hi: null },
};

const DECLARED = new Set([
  "supplier_declared",
  "manufacturer_declared",
  "label_declared",
]);

/** Wording that needs more than an ordinary reviewed fact. */
export function claimRisk(
  value: string,
): "purity" | "handloom" | "certification" | null {
  const v = value.toLowerCase();
  if (
    /\bsilk\s*mark\b|\bhandloom\s*mark\b|\bgi\b|\bgi[\s-]*tag|geographical indication|\bcertified\b/.test(
      v,
    )
  )
    return "certification";
  if (/\bhand\s*-?\s*loom|\bhand\s*-?\s*woven\b|\bhandwoven\b/.test(v))
    return "handloom";
  if (
    /\bpure\b|\b100\s*%|\bgenuine\b|\boriginal\b|\bauthentic\b|\breal\s+(silk|zari)\b|\btested\s+zari\b/.test(
      v,
    )
  )
    return "purity";
  return null;
}

export function claimRefusal(
  fact: Pick<Fact, "value" | "basis">,
): string | null {
  const unsafe = unsafeReason(fact.value);
  if (unsafe) return `unsafe_value:${unsafe}`;
  const risk = claimRisk(fact.value);
  if (risk === "certification" && fact.basis !== "label_declared")
    return `unsafe_claim:certification:basis_${fact.basis}`;
  if ((risk === "purity" || risk === "handloom") && !DECLARED.has(fact.basis))
    return `unsafe_claim:${risk}:basis_${fact.basis}`;
  return null;
}

export type UsedTerm = Pick<
  VocabularyTerm,
  "id" | "kind" | "en" | "hi" | "hinglish"
> & {
  /** "print" when the reviewed value says the look is printed, so a weave or work name is not overclaimed. */
  qualifier: "print" | null;
  slot: string;
  observationId: string;
  reviewId: string;
};
export type SearchTermsResult = {
  terms: UsedTerm[];
  tags: string[];
  seoKeywords: string[];
  hindiLine: string | null;
  hindiLineReview: "needs_native_speaker_review" | null;
  refused: { slot: string; observationId: string; reason: string }[];
  /** Claim wording that passed its stricter basis rule; the owner still confirms it before publishing. */
  ownerConfirm: { slot: string; observationId: string; risk: string }[];
  vocabularyStatus: typeof VOCABULARY_STATUS;
};

export const SEARCH_LIMITS = { tags: 20, seoKeywords: 12 } as const;
const KIND_ORDER: TermKind[] = [
  "region",
  "weave",
  "fabric",
  "work",
  "occasion",
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const names = (value: string, alias: string) =>
  new RegExp(`(^|[^a-z])${escapeRe(alias)}([^a-z]|$)`).test(value);

/** Search terms from accepted facts only. */
export function searchTerms(input: {
  kind: CategoryKind;
  facts: Fact[];
}): SearchTermsResult {
  const refused: SearchTermsResult["refused"] = [];
  const ownerConfirm: SearchTermsResult["ownerConfirm"] = [];
  const used = new Map<string, UsedTerm>();
  for (const f of input.facts) {
    const reason = claimRefusal(f);
    if (reason) {
      refused.push({ slot: f.slot, observationId: f.observationId, reason });
      continue;
    }
    const risk = claimRisk(f.value);
    if (risk)
      ownerConfirm.push({ slot: f.slot, observationId: f.observationId, risk });
    const value = f.value.toLowerCase().normalize("NFKC");
    const printed = /\bprint(ed)?\b/.test(value);
    for (const term of VOCABULARY) {
      if (used.has(term.id) || !term.requires.includes(f.slot)) continue;
      if (!term.aliases.some((a) => names(value, a))) continue;
      used.set(term.id, {
        id: term.id,
        kind: term.kind,
        en: term.en,
        hi: term.hi,
        hinglish: term.hinglish,
        qualifier:
          printed &&
          (term.kind === "weave" || term.kind === "work") &&
          term.id !== "block_print"
            ? "print"
            : null,
        slot: f.slot,
        observationId: f.observationId,
        reviewId: f.reviewId,
      });
    }
  }
  const terms = [...used.values()].sort(
    (a, b) =>
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      a.id.localeCompare(b.id),
  );
  const word = (x: UsedTerm, s: string) => (x.qualifier ? `${s} print` : s);
  const tags = [
    ...new Set(
      terms.flatMap((x) =>
        [x.en.toLowerCase(), ...x.hinglish].map((s) => word(x, s)),
      ),
    ),
  ].slice(0, SEARCH_LIMITS.tags);
  const noun = NOUN[input.kind];
  const lead = terms.filter(
    (x) => x.kind !== "occasion" && x.kind !== "fabric",
  );
  const fabric = terms.find((x) => x.kind === "fabric");
  const occasion = terms.filter((x) => x.kind === "occasion");
  const seo: string[] = [];
  for (const n of noun.en) {
    for (const x of lead) {
      const w = word(x, x.hinglish[0]);
      if (fabric) seo.push(`${w} ${fabric.hinglish[0]} ${n}`);
      seo.push(`${w} ${n}`);
    }
    if (fabric) seo.push(`${fabric.hinglish[0]} ${n}`);
    for (const o of occasion) seo.push(`${o.hinglish[0]} ${n}`);
  }
  const seoKeywords = [...new Set(seo)].slice(0, SEARCH_LIMITS.seoKeywords);
  const hiWords = terms
    .filter((x) => x.kind !== "occasion")
    .map((x) => (x.qualifier ? `${x.hi} प्रिंट` : x.hi));
  const hindiLine = hiWords.length
    ? [...hiWords, ...(noun.hi ? [noun.hi] : [])].join(" ")
    : null;
  return {
    terms,
    tags,
    seoKeywords,
    hindiLine,
    hindiLineReview: hindiLine ? "needs_native_speaker_review" : null,
    refused,
    ownerConfirm,
    vocabularyStatus: VOCABULARY_STATUS,
  };
}
