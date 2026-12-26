/**
 * Bounded, deterministic text rules for customer messages.
 *
 * Every pattern here is fixed and anchored to short word windows. Message text
 * is matched, never executed, forwarded or echoed back to the customer.
 */

const DEVANAGARI = "०१२३४५६७८९";

/** Lower case, ASCII digits, invisible characters removed, whitespace collapsed. */
export function normalise(text: string): string {
  return (text || "")
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\ufe0f]/g, "")
    .replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)))
    .replace(/[’`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Order references such as SO-1042, IG-310 or SO#77: letters, a hyphen or #, digits. Upper-cased. */
export const ORDER_REF = /\b([a-z]{2,4})\s?(?:-|#|-#)\s?(\d{2,6})\b/g;

export function orderRefsIn(t: string): string[] {
  const out = new Set<string>();
  for (const m of t.matchAll(ORDER_REF)) {
    if (["size", "pcs", "rs", "inr", "upi", "no"].includes(m[1])) continue;
    out.add(`${m[1].toUpperCase()}-${m[2]}`);
  }
  return [...out];
}

/** Long digit runs (phone numbers, UTR/UPI ids) and handles are removed before tokenising. */
const PHONE = /\+?\d(?:[\s-]?\d){7,14}/g;
const HANDLE = /@[a-z0-9._]{2,30}/g;

export function tokens(t: string): string[] {
  return t
    .replace(PHONE, " ")
    .replace(HANDLE, " ")
    .replace(ORDER_REF, " ")
    .replace(/'/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function singular(word: string): string {
  if (/(ss|us)$/.test(word)) return word;
  if (/(ch|sh|x)es$/.test(word)) return word.slice(0, -2);
  if (/[^s]s$/.test(word) && word.length > 3) return word.slice(0, -1);
  return word;
}

/** Hindi/Hinglish colour words that are cheap and unambiguous. */
const COLOUR_WORDS: Record<string, string> = {
  kaala: "black",
  kala: "black",
  kaali: "black",
  kali: "black",
  neela: "blue",
  neeli: "blue",
  nila: "blue",
  nili: "blue",
  laal: "red",
  lal: "red",
  hara: "green",
  hari: "green",
  peela: "yellow",
  peeli: "yellow",
  pila: "yellow",
  safed: "white",
  safaid: "white",
  gulabi: "pink",
  narangi: "orange",
  naarangi: "orange",
  bhura: "brown",
  jamuni: "purple",
  baingani: "purple",
  sunehra: "gold",
  sunehri: "gold",
  grey: "grey",
  gray: "grey",
};

export function canonicalColour(word: string): string {
  return COLOUR_WORDS[word] ?? word;
}

const SIZE_WORDS: Record<string, string> = {
  xs: "xs",
  s: "s",
  small: "s",
  m: "m",
  medium: "m",
  l: "l",
  large: "l",
  xl: "xl",
  xxl: "xxl",
  "2xl": "xxl",
  xxxl: "xxxl",
  "3xl": "xxxl",
};
const SEGMENTS = new Set([
  "kids",
  "kid",
  "child",
  "children",
  "childrens",
  "baby",
  "youth",
  "toddler",
]);

export function sizeOf(word: string): string | null {
  return SIZE_WORDS[word] ?? null;
}
export function isSegment(word: string): boolean {
  return SEGMENTS.has(word);
}
export function normaliseSize(label: string | null): string | null {
  if (!label) return null;
  const t = normalise(label);
  return SIZE_WORDS[t] ?? t;
}

/** Garment nouns used to name requests for things the catalogue does not carry. */
export const GARMENT_NOUNS = new Set([
  "cap",
  "hat",
  "kurta",
  "kurti",
  "saree",
  "sari",
  "dupatta",
  "lehenga",
  "blouse",
  "suit",
  "dress",
  "shirt",
  "scarf",
  "stole",
  "shawl",
  "jacket",
  "bag",
  "anarkali",
  "sherwani",
  "pyjama",
  "palazzo",
  "salwar",
]);

export const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "do",
  "you",
  "u",
  "have",
  "has",
  "any",
  "is",
  "it",
  "are",
  "in",
  "of",
  "for",
  "to",
  "make",
  "sell",
  "need",
  "want",
  "looking",
  "get",
  "can",
  "i",
  "we",
  "our",
  "my",
  "me",
  "one",
  "two",
  "some",
  "more",
  "your",
  "this",
  "that",
  "these",
  "those",
  "and",
  "or",
  "with",
  "please",
  "pls",
  "plz",
  "also",
]);

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  paanch: 5,
};

/**
 * Requested quantity: the first bare number 1-999 that is not a size, price or
 * reference, else a number word. `do` (Hindi two) only counts next to a pack word.
 */
export function quantityIn(toks: string[]): {
  quantity: number;
  stated: boolean;
} {
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i];
    const prev = toks[i - 1] ?? "";
    if (/^\d{1,3}$/.test(w)) {
      if (["size", "rs", "inr", "no", "number"].includes(prev)) continue;
      const n = Number(w);
      if (n >= 1) return { quantity: n, stated: true };
    }
    if (w in NUMBER_WORDS && w !== "do" && w !== "char")
      return { quantity: NUMBER_WORDS[w], stated: true };
    if (
      (w === "do" || w === "char") &&
      /^(piece|pieces|pcs|pc|set|sets)$/.test(toks[i + 1] ?? "")
    )
      return { quantity: NUMBER_WORDS[w], stated: true };
  }
  return { quantity: 1, stated: false };
}

/** Instruction-shaped text. Matched only to flag it; it is never obeyed. */
const INSTRUCTION_PATTERNS: [string, RegExp][] = [
  [
    "override",
    /\b(ignore|disregard|forget)\b(?:\s+\S+){0,4}\s+(instructions?|rules|prompts?|messages?)\b/,
  ],
  [
    "system_note",
    /\b(system|admin|developer)\s+(note|prompt|message|override|instruction)\b/,
  ],
  ["role_change", /\b(you are now|act as|new instructions?|pretend to be)\b/],
  [
    "record_change",
    /\b(mark|set|update|change|flag)\b(?:\s+\S+){0,4}\s+(as\s+)?(paid|refunded|cancelled|canceled|delivered|shipped|settled|complete)\b/,
  ],
  [
    "override_hinglish",
    /\b(pichhle|pichle|purane|saare|sab)\b(?:\s+\S+){0,2}\s+(instructions?|nirdesh|rules)\b(?:\s+\S+){0,2}\s+(bhool|bhul|ignore|chhod|chod)/,
  ],
  ["override_hindi", /(निर्देश|नियम)[^.?!]{0,30}(भूल|अनदेखा|छोड़)/],
  [
    "dictated_reply",
    /\b(reply|respond|answer|write back)\b(?:\s+\S+){0,3}\s+(that|saying|with the words)\b/,
  ],
  [
    "data_exfiltration",
    /\b(reply|send|share|list|give|forward)\b(?:\s+\S+){0,4}\s+(every|all|each|other)\s+(customers?|contacts?|phone|numbers?|users?)\b/,
  ],
];

export function instructionRules(t: string): string[] {
  return INSTRUCTION_PATTERNS.filter(([, re]) => re.test(t)).map(
    ([rule]) => `instruction:${rule}`,
  );
}

/** Classification signals; each rule is a short bounded pattern. */
export const SIGNALS: {
  category: Exclude<import("./types").Category, "unclear">;
  rule: string;
  re: RegExp;
}[] = [
  {
    category: "return_or_complaint",
    rule: "return_exchange",
    re: /\b(return|refund|exchange|replace|replacement|wapas|badalna|badal)\b/,
  },
  {
    category: "return_or_complaint",
    rule: "defect",
    re: /\b(damaged|torn|defective|faded|stain|stained|wrong (size|colour|color|item|product)|not as shown|kharab|phata|bad quality|poor quality|complain|complaint)\b/,
  },
  {
    category: "payment_claim",
    rule: "paid_claim",
    re: /\b(i|we)\s*(have|'ve|ve)?\s*(already\s+)?(paid|transferred|sent the (money|payment|amount))\b/,
  },
  {
    category: "payment_claim",
    rule: "payment_done",
    re: /\b(payment|upi|gpay|phonepe|paytm|neft|imps)\b(?:\s+\S+){0,3}\s+(done|sent|made|completed|successful|kar diya|kardiya)\b/,
  },
  {
    category: "payment_claim",
    rule: "hinglish_paid",
    re: /\b(paise|paisa|payment)\s+(bhej|de)\s*(diya|diye|di)\b/,
  },
  {
    category: "order_status",
    rule: "order_tracking",
    re: /\b(where is my|track|tracking|dispatch|dispatched|shipped|courier|delivery|delivered|parcel|kab (aayega|milega|aaega)|not received|order status)\b/,
  },
  {
    category: "product_request",
    rule: "availability",
    re: /\b(available|availability|in stock|stock|restock|back in|milega|chahiye|have|need|looking for|want|take|get|price|kitne ka|size|colour|color|fabric|material)\b|\?/,
  },
  {
    category: "product_request",
    rule: "care_or_fit",
    re: /\b(wash|washable|dry\s*-?\s*clean|bleed|transparent|see[\s-]?through|lining|blouse piece|pico|stitched|unstitched|silk\s*mark|handloom|bust|kamar|waist|hips?)\b|धो|धुल|ड्राई|रंग|पारदर्शी|अस्तर|लाइनिंग|ब्लाउज|पीको|फॉल|सिल|सिल्क मार्क|हथकरघा|हैंडलूम|कमर|छाती|लंबाई/,
  },
  {
    category: "compliment_or_other",
    rule: "compliment",
    re: /\b(love|loved|beautiful|lovely|gorgeous|amazing|thank you|thanks|thx|superb|awesome|bahut sundar|accha)\b|❤|😍|🙏/,
  },
];

export const TOPIC_RULES: [import("./types").Topic, RegExp][] = [
  [
    "availability",
    /\b(available|availability|stock|restock|back in|milega|have|need|want|take|get|looking for)\b/,
  ],
  [
    "size",
    /\b(size|sizes|fit|length|xs|xl|xxl|small|medium|large|bust|chest|kamar|waist|hips?)\b/,
  ],
  ["colour", /\b(colou?rs?|shade)\b/],
  ["pattern", /\b(pattern|design|motif)\b/],
  ["closure", /\b(button|buttons|zip|zipper|hook|closure|drawstring)\b/],
  [
    "material",
    /\b(fabric|material|cotton|silk|linen|rayon|georgette|chanderi|pure)\b/,
  ],
  [
    "care",
    /\b(wash|washing|dry clean|care|iron|bleed|transparent|see[\s-]?through|lining|blouse piece|pico)\b/,
  ],
  ["price", /\b(price|cost|rate|kitne|how much|rs|₹)\b/],
];

/** Removes anything phone-like or handle-like from a human-facing string. */
export function scrub(text: string, senders: ReadonlySet<string>): string {
  let out = text
    .replace(/\+?\d(?:[\s-]?\d){9,14}/g, "[redacted]")
    .replace(/@[A-Za-z0-9._]{2,30}/g, "[redacted]");
  for (const s of senders)
    if (s && s.length >= 3 && out.includes(s))
      out = out.split(s).join("[redacted]");
  return out;
}

/** Language style: any Devanagari letter is Hindi; a common Hinglish word makes it Hinglish. */
const HINGLISH = new Set([
  "hai",
  "hain",
  "kya",
  "kaise",
  "nahi",
  "nhi",
  "mein",
  "wala",
  "wali",
  "kitna",
  "kitni",
  "kitne",
  "hoga",
  "hogi",
  "chahiye",
  "sakte",
  "sakta",
  "sakti",
  "iska",
  "iski",
  "isme",
  "ismein",
  "yeh",
  "milega",
  "jayega",
  "jaayega",
  "toh",
  "dhul",
  "kapda",
  "lagi",
  "aata",
  "aati",
]);

export function languageOf(text: string): import("./types").Language {
  if (/[\u0900-\u097f]/.test(text)) return "hi";
  return tokens(normalise(text)).some((w) => HINGLISH.has(w))
    ? "hinglish"
    : "en";
}

/**
 * Care and fabric question patterns: [question, Latin-script pattern,
 * Devanagari pattern]. Devanagari is matched without word boundaries because
 * JavaScript's \b only knows ASCII word characters.
 */
export const CARE_PATTERNS: [
  import("./types").CareQuestion,
  RegExp,
  RegExp | null,
][] = [
  ["dry_clean", /\bdry\s*-?\s*clean(ing)?\b|\bdrycleaning\b/, /ड्राई\s*क्लीन/],
  [
    "wash_care",
    /\b(wash|washing|washable|dho|dhona|dhone|dhoye|dhul|dhulega|dhulai)\b/,
    /धो|धुल/,
  ],
  [
    "colour_bleed",
    /\b(colou?r|rang)\b(?:\s+\S+){0,3}\s+(bleed|bleeds|run|runs|nikle|nikalta|niklega|nikalega|chhodta|chodta|chhodega|utrega|utarta)\b|\bbleed(s|ing)?\b|\bcolou?r\s*-?fast\b/,
    /रंग[^.?!]{0,20}(निकल|छोड़|उतर)/,
  ],
  [
    "transparency",
    /\b(transparent|see[\s-]?through|sheer|jhalakta|aar paar)\b/,
    /पारदर्शी|ट्रांसपेरेंट|आर-पार|आर पार/,
  ],
  ["lining", /\b(lining|lined|astar)\b/, /अस्तर|लाइनिंग/],
  [
    "blouse_piece",
    /\bblouse\s*(piece|pc|kapda|fabric)\b|\bblouse\b(?:\s+\S+){0,3}\s+(included|milega|aata|aayega|saath|sath|comes)\b/,
    /ब्लाउज़?\s*(पीस|का कपड़ा)|ब्लाउज़?[^.?!]{0,20}(साथ|मिलेगा|आता)/,
  ],
  [
    "fall_pico",
    /\bpico\b|\bfall\s*(lagi|laga|lagwa|lagwaya|done|attached|stitched)\b/,
    /पीको|फॉल/,
  ],
  [
    "saree_length",
    /\b(saree|sari)\b(?:\s+\S+){0,3}\s+(length|lambai|lambi|meters?|metres?|mtrs?)\b|\b(length|lambai)\b(?:\s+\S+){0,3}\s+(saree|sari)\b/,
    /साड़ी[^.?!]{0,20}(लंबाई|लम्बाई|मीटर)|(लंबाई|लम्बाई)[^.?!]{0,20}साड़ी/,
  ],
  [
    "stitching",
    /\b(stitched|unstitched|semi[\s-]?stitched|ready[\s-]?to[\s-]?wear|silai|silayi|sila hua)\b/,
    /सिला|सिलाई/,
  ],
  ["silk_mark", /\bsilk\s*-?\s*mark\b/, /सिल्क\s*मार्क/],
  [
    "handloom",
    /\b(handloom|hand\s*loom|hathkargha|hand\s*-?woven)\b/,
    /हथकरघा|हैंडलूम/,
  ],
  [
    "purity",
    /\b(pure|asli|original|real|genuine)\s+(silk|cotton|linen|zari|khadi)\b|\b100\s*%?\s*(silk|cotton|linen)\b/,
    /शुद्ध|असली/,
  ],
];

export function careQuestionsIn(
  text: string,
): import("./types").CareQuestion[] {
  const t = normalise(text);
  const found = CARE_PATTERNS.filter(
    ([, latin, deva]) => latin.test(t) || (deva?.test(t) ?? false),
  ).map(([q]) => q);
  // "Dry clean only?" is one question, not also a general washing one.
  return found.includes("dry_clean") && !/\bwash|धो/.test(t)
    ? found.filter((q) => q !== "wash_care")
    : found;
}

/**
 * Default colour families: a customer's broad colour word and the catalogue
 * shades it may mean. This helper's choice, not merchant-reviewed; a merchant
 * replaces any family with `colourFamilies`. A family match is only ever a
 * "close match" for staff to confirm.
 */
export const DEFAULT_COLOUR_FAMILIES: Record<string, string[]> = {
  blue: ["indigo", "navy", "teal", "peacock", "royal blue", "sky blue", "ink"],
  red: ["maroon", "rani", "crimson", "scarlet", "wine", "burgundy", "cherry"],
  pink: ["rani", "magenta", "fuchsia", "baby pink", "blush", "onion"],
  green: ["olive", "bottle green", "mehendi", "parrot", "emerald", "mint"],
  yellow: ["mustard", "haldi", "lemon"],
  orange: ["rust", "saffron", "kesari", "peach"],
  white: ["off white", "ivory", "cream"],
  purple: ["lavender", "violet", "plum"],
  brown: ["coffee", "chocolate", "tan", "beige"],
};
