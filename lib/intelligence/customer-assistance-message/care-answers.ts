import type { CareAnswer, CareQuestion, Language, ReviewedFact } from "./types";

/**
 * Care and fabric answers in English, Hinglish or Hindi (Devanagari).
 *
 * Every sentence comes from a fixed template filled with a reviewed fact's
 * value. Nothing is generated freely and customer text is never quoted back.
 * A question with no usable reviewed fact becomes a "[Staff to confirm: …]"
 * slot. "Pure", "handloom" and "Silk Mark" are stated only from a reviewed
 * fact for exactly that claim; any other fact value that contains one of them
 * is withheld. The answer is an unsent draft: `sent` is always false.
 */

const declared = new Set([
  "supplier_declared",
  "manufacturer_declared",
  "label_declared",
]);
const observed = new Set([...declared, "measured", "staff_observed"]);
const measuredOrDeclared = new Set([...declared, "measured"]);

type Field = {
  /** Reviewed-fact attributes that answer the question, in order of preference. */
  attributes: string[];
  bases: Set<string>;
  /** Staff-facing description used in the "[Staff to confirm: …]" slot. */
  slot: string;
  /** Yes/no wording; any other value is stated verbatim with `verbatim`. */
  yes?: Record<Language, string>;
  no?: Record<Language, string>;
  verbatim: Record<Language, (v: string) => string>;
  /** True for the three claims that need their own reviewed fact. */
  claim?: boolean;
};

const FIELDS: Record<CareQuestion, Field> = {
  wash_care: {
    attributes: ["care.wash_method", "care.instructions"],
    bases: declared,
    slot: "wash care for this product",
    verbatim: {
      en: (v) => `Wash care: ${v}.`,
      hinglish: (v) => `Dhulai ke liye: ${v}.`,
      hi: (v) => `धुलाई के लिए: ${v}।`,
    },
  },
  dry_clean: {
    attributes: ["care.dry_clean_only", "care.instructions"],
    bases: declared,
    slot: "whether this product is dry clean only",
    yes: {
      en: "This is dry clean only.",
      hinglish: "Yeh dry clean only hai.",
      hi: "इसे केवल ड्राई क्लीन कराएँ।",
    },
    no: {
      en: "This is not dry clean only.",
      hinglish: "Yeh dry clean only nahi hai.",
      hi: "इसे केवल ड्राई क्लीन कराना ज़रूरी नहीं है।",
    },
    verbatim: {
      en: (v) => `Care: ${v}.`,
      hinglish: (v) => `Care ke liye: ${v}.`,
      hi: (v) => `देखभाल: ${v}।`,
    },
  },
  colour_bleed: {
    attributes: ["care.colour_bleed"],
    bases: observed,
    slot: "whether the colour bleeds",
    yes: {
      en: "Our reviewed note says the colour can bleed.",
      hinglish: "Hamare reviewed note ke hisaab se iska rang nikal sakta hai.",
      hi: "हमारी जाँची हुई जानकारी के अनुसार इसका रंग निकल सकता है।",
    },
    no: {
      en: "Our reviewed note says the colour does not bleed.",
      hinglish: "Hamare reviewed note ke hisaab se iska rang nahi nikalta.",
      hi: "हमारी जाँची हुई जानकारी के अनुसार इसका रंग नहीं निकलता।",
    },
    verbatim: {
      en: (v) => `Colour: ${v}.`,
      hinglish: (v) => `Rang ke baare mein: ${v}.`,
      hi: (v) => `रंग के बारे में: ${v}।`,
    },
  },
  transparency: {
    attributes: ["fabric.transparency"],
    bases: observed,
    slot: "whether the fabric is see-through",
    yes: {
      en: "The fabric is see-through.",
      hinglish: "Kapda transparent hai.",
      hi: "कपड़ा पारदर्शी है।",
    },
    no: {
      en: "The fabric is not see-through.",
      hinglish: "Kapda transparent nahi hai.",
      hi: "कपड़ा पारदर्शी नहीं है।",
    },
    verbatim: {
      en: (v) => `Transparency: ${v}.`,
      hinglish: (v) => `Transparency: ${v}.`,
      hi: (v) => `पारदर्शिता: ${v}।`,
    },
  },
  lining: {
    attributes: ["construction.lining"],
    bases: observed,
    slot: "whether it has a lining",
    yes: {
      en: "It has a lining.",
      hinglish: "Isme lining hai.",
      hi: "इसमें अस्तर (लाइनिंग) है।",
    },
    no: {
      en: "It does not have a lining.",
      hinglish: "Isme lining nahi hai.",
      hi: "इसमें अस्तर (लाइनिंग) नहीं है।",
    },
    verbatim: {
      en: (v) => `Lining: ${v}.`,
      hinglish: (v) => `Lining: ${v}.`,
      hi: (v) => `अस्तर (लाइनिंग): ${v}।`,
    },
  },
  blouse_piece: {
    attributes: ["saree.blouse_piece"],
    bases: observed,
    slot: "whether a blouse piece is included",
    yes: {
      en: "A blouse piece is included.",
      hinglish: "Iske saath blouse piece aata hai.",
      hi: "इसके साथ ब्लाउज़ पीस आता है।",
    },
    no: {
      en: "A blouse piece is not included.",
      hinglish: "Iske saath blouse piece nahi aata.",
      hi: "इसके साथ ब्लाउज़ पीस नहीं आता।",
    },
    verbatim: {
      en: (v) => `Blouse piece: ${v}.`,
      hinglish: (v) => `Blouse piece: ${v}.`,
      hi: (v) => `ब्लाउज़ पीस: ${v}।`,
    },
  },
  fall_pico: {
    attributes: ["saree.fall_pico"],
    bases: observed,
    slot: "whether fall and pico are done",
    yes: {
      en: "Fall and pico are done.",
      hinglish: "Fall-pico ho chuka hai.",
      hi: "फॉल-पीको लगा हुआ है।",
    },
    no: {
      en: "Fall and pico are not done.",
      hinglish: "Fall-pico nahi hua hai.",
      hi: "फॉल-पीको नहीं लगा है।",
    },
    verbatim: {
      en: (v) => `Fall and pico: ${v}.`,
      hinglish: (v) => `Fall-pico: ${v}.`,
      hi: (v) => `फॉल-पीको: ${v}।`,
    },
  },
  saree_length: {
    attributes: ["saree.length"],
    bases: measuredOrDeclared,
    slot: "the saree length",
    verbatim: {
      en: (v) => `The saree length is ${v}.`,
      hinglish: (v) => `Saree ki lambai ${v} hai.`,
      hi: (v) => `साड़ी की लंबाई ${v} है।`,
    },
  },
  stitching: {
    attributes: ["construction.stitching"],
    bases: observed,
    slot: "whether it is stitched, semi-stitched or unstitched",
    verbatim: {
      en: (v) => `Stitching: ${v}.`,
      hinglish: (v) => `Silai: ${v}.`,
      hi: (v) => `सिलाई: ${v}।`,
    },
  },
  silk_mark: {
    attributes: ["certification.silk_mark"],
    bases: declared,
    slot: "whether it carries the Silk Mark (needs a reviewed certificate)",
    claim: true,
    yes: {
      en: "It carries the Silk Mark.",
      hinglish: "Ispar Silk Mark hai.",
      hi: "इस पर सिल्क मार्क है।",
    },
    no: {
      en: "It does not carry the Silk Mark.",
      hinglish: "Ispar Silk Mark nahi hai.",
      hi: "इस पर सिल्क मार्क नहीं है।",
    },
    verbatim: {
      en: (v) => `Silk Mark: ${v}.`,
      hinglish: (v) => `Silk Mark: ${v}.`,
      hi: (v) => `सिल्क मार्क: ${v}।`,
    },
  },
  handloom: {
    attributes: ["certification.handloom"],
    bases: declared,
    slot: "whether it is handloom (needs a reviewed declaration)",
    claim: true,
    yes: {
      en: "It is handloom.",
      hinglish: "Yeh handloom hai.",
      hi: "यह हथकरघा (हैंडलूम) है।",
    },
    no: {
      en: "It is not handloom.",
      hinglish: "Yeh handloom nahi hai.",
      hi: "यह हथकरघा (हैंडलूम) नहीं है।",
    },
    verbatim: {
      en: (v) => `Handloom: ${v}.`,
      hinglish: (v) => `Handloom: ${v}.`,
      hi: (v) => `हथकरघा: ${v}।`,
    },
  },
  purity: {
    attributes: ["materials.fibre_composition"],
    bases: declared,
    slot: "the fibre composition (do not say pure without a reviewed fact)",
    claim: true,
    verbatim: {
      en: (v) => `The fibre composition is ${v}.`,
      hinglish: (v) => `Fabric composition ${v} hai.`,
      hi: (v) => `कपड़े की बनावट: ${v}।`,
    },
  },
};

const GREETING: Record<Language, string> = {
  en: "Hello, thank you for your message.",
  hinglish: "Namaste, message ke liye dhanyavaad.",
  hi: "नमस्ते, आपके संदेश के लिए धन्यवाद।",
};

/** Claim words that need their own reviewed fact before they are ever said. */
const CLAIM =
  /\b(pure|handloom|hand\s*loom|silk\s*mark)\b|शुद्ध|हथकरघा|हैंडलूम|सिल्क\s*मार्क/i;
const YES = /^(yes|y|true|included|done|haan|ha|हाँ|हां)$/i;
const NO = /^(no|n|false|not included|not done|nahi|nahin|नहीं)$/i;

type Pick =
  | { kind: "fact"; fact: ReviewedFact }
  | { kind: "missing" | "conflict" | "claim_withheld" };

function usable(f: ReviewedFact, field: Field): boolean {
  return (
    !!f.reviewId &&
    !!f.value?.trim() &&
    f.value.length <= 160 &&
    field.bases.has(f.basis) &&
    !f.conflict
  );
}

/**
 * The fact that answers a question for the given SKUs. All reviewed values
 * across the SKUs (one design's variants) must agree, or it is a conflict.
 */
function pick(field: Field, facts: ReviewedFact[], skus: string[]): Pick {
  for (const attribute of field.attributes) {
    const rows = facts.filter(
      (f) => skus.includes(f.sku) && f.attribute === attribute,
    );
    if (rows.some((f) => f.conflict && f.reviewId)) return { kind: "conflict" };
    const good = rows.filter((f) => usable(f, field));
    if (!good.length) continue;
    const values = new Set(good.map((f) => f.value!.trim().toLowerCase()));
    if (values.size > 1) return { kind: "conflict" };
    const fact = [...good].sort((a, b) =>
      a.observationId.localeCompare(b.observationId),
    )[0];
    if (!field.claim && CLAIM.test(fact.value!))
      return { kind: "claim_withheld" };
    return { kind: "fact", fact };
  }
  return { kind: "missing" };
}

function sentence(field: Field, value: string, language: Language): string {
  const v = value.trim().replace(/\s+/g, " ").replace(/[.।]$/, "");
  if (field.yes && YES.test(v)) return field.yes[language];
  if (field.no && NO.test(v)) return field.no[language];
  return field.verbatim[language](v);
}

export function answerCareQuestions(input: {
  questions: CareQuestion[];
  language: Language;
  /** SKUs the message is about; empty when no product could be resolved. */
  skus: string[];
  facts: ReviewedFact[];
}): CareAnswer | null {
  const { questions, language, skus, facts } = input;
  if (!questions.length) return null;
  const said: string[] = [];
  const toConfirm: string[] = [];
  const caveats = new Set<string>();
  const answers: CareAnswer["answers"] = [];
  if (!skus.length) {
    caveats.add("product_unresolved");
    toConfirm.push("which product the customer is asking about");
  }
  for (const question of [...new Set(questions)]) {
    const field = FIELDS[question];
    const got: Pick = skus.length
      ? pick(field, facts, skus)
      : { kind: "missing" };
    if (got.kind === "fact") {
      said.push(sentence(field, got.fact.value!, language));
      answers.push({
        question,
        status: "from_reviewed_fact",
        factIds: [got.fact.observationId],
      });
      continue;
    }
    if (skus.length)
      caveats.add(
        got.kind === "conflict"
          ? "source_conflict"
          : got.kind === "claim_withheld"
            ? "unreviewed_claim_withheld"
            : "source_missing",
      );
    toConfirm.push(
      `${field.slot}${got.kind === "conflict" ? " (reviewed facts disagree)" : got.kind === "claim_withheld" ? " (the fact makes a claim that has no reviewed source)" : ""}`,
    );
    answers.push({ question, status: "staff_to_confirm", factIds: [] });
  }
  const unique = [...new Set(toConfirm)];
  return {
    language,
    answers,
    caveats: [...caveats].sort(),
    text: [
      GREETING[language],
      ...said,
      ...unique.map((c) => `[Staff to confirm: ${c}.]`),
    ].join(" "),
    toConfirm: unique,
    sent: false,
  };
}
