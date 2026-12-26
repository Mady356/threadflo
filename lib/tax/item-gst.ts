import { classificationIssue, perPieceUnit, validTaxDate, type TaxProfile } from "./classification";
import { perPieceRule } from "./gst";

/** GST for many items at once: what a group is, what is asked about it, and the dated record each item gets.
 * Nothing is worked out from an item's name. Every answer is a person's. */
export type GstGroup = {
  category: string;
  /** From the shop's own list, its confirmed items or its supplier's bill. Empty when none of them has one. */
  hsn: string;
  /** Every code the group takes in: suppliers write the same one as 5007, 500720 or 50072010. */
  codes: string[];
  from: "list" | "shop" | "bill" | "";
  /** Designs, counted as on the Items screen. Each may have several colours and sizes. */
  items: number;
  /** What suppliers charged on their bills. Shown as a hint, never used as the answer. */
  billRates: number[];
  /** The newest record of a confirmed group; nothing while the group waits. */
  confirmed: TaxProfile | null;
  by: string | null;
};
export type GstOverview = {
  today: string; items: number; waiting: number; groups: GstGroup[];
  /** HSN digits this shop's bills need today. */
  digits: 4 | 6;
  /** What Business details still needs before a GST bill. */
  details: "done" | "registration" | "turnover";
};
export type GstItem = { id: string; title: string; code: string; /** Selling price with GST. */ price: number | null };
/** `left` is how many colours and sizes of the group are still to save. */
export type GstSaved = { saved: number; left: number };
export type GstAnswers = {
  hsn: string;
  form: TaxProfile["form"] | "";
  /** Percent, for a heading with one rate. */
  rate: string;
  /** "alike" is the shop's own earlier answer for the same kind of thing. The server checks that it is the same. */
  basis: keyof typeof BASES | "alike" | "";
  note: string;
  from: string;
};

/** What the articles are, in the shop's words. */
export const FORMS: Record<Exclude<TaxProfile["form"], "service">, string> = {
  "finished garment": "Stitched clothes", "semi-stitched": "Semi-stitched", "garment set": "Stitched sets",
  accessory: "Dupattas and accessories", fabric: "Sarees or fabric", "unstitched set": "Unstitched suits", other: "Something else",
};
export const BASES = {
  accountant: { label: "Our CA or accountant", reference: "The shop's CA or accountant", evidence: "Confirmed by the shop's CA or accountant." },
  bills: { label: "Our own GST bills", reference: "The shop's own GST bills", evidence: "Same as on the shop's own GST bills." },
  notified: { label: "The government's rate list", reference: "CBIC GST rate notification", evidence: "Checked against the government's GST rate list." },
} as const;
/** No group screen starts before the present rates did. */
export const RATES_SINCE = "2025-09-22";
/** Things with no category of their own can be very different from each other. "Imported" is what a Tally list without one becomes. */
const NO_CATEGORY = "Uncategorised", loose = (category: string) => /^(?:uncategorised|imported)$/i.test(category);
/** "kurta_set" in the app's own list reads as "Kurta set"; the shop's own words stay as they are. */
export const groupName = (category: string) => category === NO_CATEGORY ? "No category" : /^[a-z]+(?:_[a-z]+)*$/.test(category) ? category[0].toUpperCase() + category.slice(1).replaceAll("_", " ") : category;
export const cleanHsn = (value: string) => value.replace(/[\s.]/g, "");
export const goodHsn = (hsn: string) => /^(?:\d{4}|\d{6}|\d{8})$/.test(hsn);

/** Codes that start with 99 are services and 64 is shoes, so neither needs the question. */
export function formsFor(hsn: string): (keyof typeof FORMS)[] {
  if (/^(?:99|64)/.test(hsn)) return [];
  return /^6[12]/.test(hsn) ? ["finished garment", "semi-stitched", "garment set", "accessory"] : ["fabric", "unstitched set", "accessory", "other"];
}
/** The rule in rupees and percent, for clothes, made-up articles and shoes. Nothing when the heading has one rate. */
export function pieceRule(hsn: string, date: string) {
  const rule = perPieceRule(hsn, date);
  return rule && { unit: rule.unit, limit: rule.threshold / 100, low: rule.low / 100, high: rule.high / 100, lowTop: rule.threshold * (10_000 + rule.low) / 1_000_000, highFrom: rule.threshold * (10_000 + rule.high) / 1_000_000 };
}
/** With GST inside the price, nothing from ₹2,625.01 to ₹2,950 fits: at 5% it is above ₹2,500, at 18% it is not. */
export function betweenRates(hsn: string, date: string, price: number | null) {
  const rule = pieceRule(hsn, date);
  return Boolean(rule && price !== null && price > rule.lowTop && price <= rule.highFrom);
}

/** One code written shorter by some suppliers is one group, unless the short one could mean two longer ones. */
export function joinCodes(raw: Omit<GstGroup, "codes">[]): GstGroup[] {
  const joined: GstGroup[] = raw.map(group => ({ ...group, codes: [group.hsn] }));
  for (const short of [...joined].sort((a, b) => b.hsn.length - a.hsn.length)) {
    if (short.confirmed || !short.hsn) continue;
    const longer = joined.filter(other => other !== short && !other.confirmed && other.category.toLowerCase() === short.category.toLowerCase() && other.hsn.length > short.hsn.length && other.hsn.startsWith(short.hsn));
    if (longer.length !== 1) continue;
    const [into] = longer;
    Object.assign(into, { codes: [...into.codes, ...short.codes], items: into.items + short.items, billRates: [...new Set([...into.billRates, ...short.billRates])].sort((a, b) => a - b), from: into.from || short.from });
    joined.splice(joined.indexOf(short), 1);
  }
  return joined.sort((a, b) => Number(Boolean(a.confirmed)) - Number(Boolean(b.confirmed)) || b.items - a.items || a.category.localeCompare(b.category));
}

/** What the shop already confirmed for the same kind of thing, or nothing when it gave two different answers. */
export function alreadyConfirmed(group: Pick<GstGroup, "category" | "codes">, groups: GstGroup[]): GstGroup | null {
  if (loose(group.category)) return null;
  const fits = (code: string) => group.codes.every(own => !own || code.startsWith(own) || own.startsWith(code));
  const alike = groups.filter(other => other.confirmed && other.category.toLowerCase() === group.category.toLowerCase() && fits(other.hsn));
  return alike.length === 1 ? alike[0] : null;
}
/** The same code, kind and rate as that earlier answer. New items of a confirmed kind then need one tap. */
export function sameAnswer(answers: GstAnswers, known: GstGroup | null): boolean {
  const record = known?.confirmed, hsn = cleanHsn(answers.hsn);
  return Boolean(record && hsn === record.hsn && (!formsFor(hsn).length || answers.form === record.form) && (record.rule !== "fixed" || Number(answers.rate) === record.rate));
}
export function firstAnswers(group: GstGroup, groups: GstGroup[], today: string): GstAnswers {
  const known = group.confirmed ? group : alreadyConfirmed(group, groups), record = known?.confirmed;
  return { hsn: record?.hsn || group.hsn, form: record?.form || "", rate: record?.rule === "fixed" && record.rate != null ? String(record.rate) : "", basis: known && !group.confirmed ? "alike" : "", note: "", from: today };
}
/** With neither a category nor a code, nothing is chosen until a person chooses. */
export const chooseFirst = (group: GstGroup) => !group.confirmed && !group.hsn && loose(group.category);

/** The first thing still missing, in the order the screen asks. */
export function missingAnswer(answers: GstAnswers, today: string, known: GstGroup | null = null): { field: keyof GstAnswers; text: string } | null {
  const hsn = cleanHsn(answers.hsn), forms = formsFor(hsn);
  if (!goodHsn(hsn)) return { field: "hsn", text: "An HSN code has 4, 6 or 8 digits." };
  if (forms.length && !forms.includes(answers.form as never)) return { field: "form", text: "Say what these items are." };
  if (!perPieceUnit(hsn) && /^0+(?:\.0+)?$/.test(answers.rate.trim())) return { field: "rate", text: "Items with no GST are confirmed one at a time, on the item's own page." };
  if (!perPieceUnit(hsn) && !(/^\d{1,2}(?:\.\d{1,2})?$/.test(answers.rate.trim()) && Number(answers.rate) > 0 && Number(answers.rate) <= 40)) return { field: "rate", text: "Choose the GST rate, or type it." };
  if (answers.basis === "alike" ? !sameAnswer(answers, known) : !Object.hasOwn(BASES, answers.basis)) return { field: "basis", text: "Say where this is from." };
  if (!validTaxDate(answers.from) || answers.from < RATES_SINCE || answers.from > today) return { field: "from", text: "Choose a date from 22 September 2025 up to today." };
  return null;
}

/** The dated record each item gets. The server adds its number, who confirmed it and when. */
export function groupProfile(answers: GstAnswers, group: Pick<GstGroup, "category" | "codes" | "from">, known: GstGroup | null = null): Omit<TaxProfile, "id" | "reviewedBy" | "reviewedAt"> {
  const hsn = cleanHsn(answers.hsn), rule = perPieceRule(hsn, answers.from), before = answers.basis === "alike" ? known?.confirmed : null, shoes = hsn.startsWith("64"), note = answers.note.trim();
  const basis = before ? { reference: before.reference, evidence: `Same as the shop's other items in ${groupName(group.category)}, confirmed on ${(before.reviewedAt || before.effectiveFrom).slice(0, 10)}.` } : BASES[answers.basis as keyof typeof BASES];
  const form = hsn.startsWith("99") ? "service" : shoes ? "other" : answers.form as TaxProfile["form"];
  const profile: Omit<TaxProfile, "id" | "reviewedBy" | "reviewedAt"> = {
    effectiveFrom: answers.from, status: "approved", hsn, category: group.category, form,
    description: `${groupName(group.category)}: ${form === "service" ? "services" : shoes ? "shoes" : FORMS[form].toLowerCase()}`,
    // The chapter itself says how the cloth is made, and the screen says so beside the code: 61 is knitted, 62 is not.
    construction: hsn.startsWith("61") ? "knitted" : hsn.startsWith("62") ? "woven" : "", fibre: "",
    rule: rule ? "apparel" : "fixed", treatment: "standard", ...(rule ? {} : { rate: Number(answers.rate) }),
    source: before ? "approved rule suggestion" : !group.codes.includes(hsn) ? "manual" : group.from === "list" ? "ERP import" : group.from === "bill" ? "supplier invoice" : "manual",
    reference: rule ? rule.reference : basis.reference,
    evidence: `${basis.evidence}${note ? ` ${note}${/[.!?]$/.test(note) ? "" : "."}` : ""} Confirmed for a group of items: ${groupName(group.category)}.`,
  };
  const issue = classificationIssue({ ...profile, id: "" });
  if (issue) throw Error(issue);
  return profile;
}
