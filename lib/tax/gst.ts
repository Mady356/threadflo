import { gstStates } from "./states";
import { classificationIssue, perPieceUnit, validTaxDate, type TaxProfile } from "./classification";

export const GST_VERSION = "gst-in-v1";
export const apparelRules = [
  { from: "2017-07-01", threshold: 100_000, low: 500, high: 1200, reference: "01/2017-Central Tax (Rate) and 01/2017-Integrated Tax (Rate)" },
  { from: "2025-09-22", threshold: 250_000, low: 500, high: 1800, reference: "09/2025-Central Tax (Rate), Sch I 388–389 / Sch II 197–198; 09/2025-Integrated Tax (Rate)" },
] as const;
const pieceUnits = ["pc", "pcs", "piece", "pieces", "nos", "no", "nos."], pairUnits = ["pair", "pairs", "pr", "prs"];
/** The dated per-piece rule for a heading: clothes (61, 62), other made-up articles (63) and shoes by the pair (64).
 * Nothing for a heading with one rate, nor for shoes sold before their present rule began. */
export function perPieceRule(hsn: string, date: string) {
  const unit = perPieceUnit(hsn), now = date >= apparelRules[1].from, rule = apparelRules[now ? 1 : 0];
  if (!unit || date < apparelRules[0].from || (unit === "pair" && !now)) return null;
  const reference = !now || /^6[12]/.test(hsn) ? rule.reference
    : `09/2025-Central Tax (Rate), ${unit === "pair" ? "Sch I 392 / Sch II 202–206" : "Sch I 390 / Sch II 199"}; 09/2025-Integrated Tax (Rate)`;
  return { ...rule, reference, unit, units: unit === "pair" ? [...pieceUnits, ...pairUnits] : pieceUnits };
}
export const validState = (value: string) => Object.hasOwn(gstStates, value);
export const gstinState = (value: string) =>
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value) && validState(value.slice(0, 2)) ? value.slice(0, 2) : "";
const utgstStates = ["04", "26", "31", "35", "38"];

function scaled(value: number, decimals: number, label: string) {
  const factor = 10 ** decimals;
  const result = Math.round(value * factor);
  if (!Number.isSafeInteger(result) || result < 0 || Math.abs(result - value * factor) > 0.0001)
    throw Error(`Enter a valid ${label} with at most ${decimals} decimals.`);
  return BigInt(result);
}
const divide = (amount: bigint, by: bigint) => (amount + by / BigInt(2)) / by;
const paise = (value: number) => scaled(value, 2, "amount");
const total = (values: bigint[]) => values.reduce((sum, value) => sum + value, BigInt(0));

/** Use cumulative proportions so allocated paise always reconcile to the original amount. */
function allocate(amount: bigint, weights: bigint[]) {
  const denominator = total(weights);
  if (!denominator) {
    if (amount) throw Error("Allocate adjustments to items with a positive value.");
    return weights;
  }
  let cumulative = BigInt(0), allocated = BigInt(0);
  return weights.map(weight => {
    cumulative += weight;
    const next = divide(amount * cumulative, denominator);
    const share = next - allocated;
    allocated = next;
    return share;
  });
}

export type GstLineInput = {
  id: string; name: string; quantity: number; unit: string; unitPrice: number;
  discountPercent?: number; profile?: TaxProfile;
};
export type GstInput = {
  transaction: "sale" | "purchase" | "adjustment";
  date: string; taxDate?: string; inclusive: boolean;
  sellerGstin: string; recipientGstin?: string;
  placeOfSupply: string; specialInterstate?: boolean;
  lines: GstLineInput[]; discount?: number; incidentalCharges?: number;
};
export type GstLine = {
  id: string; hsn: string; profileId: string; reference: string; treatment: TaxProfile["treatment"];
  rate: number; gross: number; discount: number; charges: number; taxable: number;
  cgst: number; sgst: number; utgst: number; igst: number; reverseCharge: number; amount: number;
};
const moneyKeys = ["gross", "discount", "charges", "taxable", "cgst", "sgst", "utgst", "igst", "reverseCharge", "amount"] as const;
export type GstSnapshot = {
  version: string; transaction: GstInput["transaction"]; date: string; taxDate: string;
  sellerGstin: string; recipientGstin: string; placeOfSupply: string; interstate: boolean; unionTerritory: boolean; inclusive: boolean;
  lines: GstLine[];
  summary: (Pick<GstLine, "hsn" | "rate" | "treatment"> & Record<typeof moneyKeys[number], number>)[];
  totals: Record<typeof moneyKeys[number], number> & { roundOff: number; payable: number };
};

/** Amounts in the snapshot are integer paise. A missing statutory decision prevents issuance. */
export function calculateGst(input: GstInput): { snapshot: GstSnapshot | null; issues: string[] } {
  try {
    const taxDate = input.taxDate || input.date;
    if (!validTaxDate(input.date) || !validTaxDate(taxDate) || taxDate < "2017-07-01") throw Error("Enter a valid GST applicability date.");
    const sellerState = gstinState(input.sellerGstin);
    if (!sellerState) throw Error("Set up the selling registration’s GSTIN.");
    if (input.recipientGstin && !gstinState(input.recipientGstin)) throw Error("Check the recipient GSTIN.");
    if (!validState(input.placeOfSupply)) throw Error("Select a valid place of supply.");
    if (!input.lines.length) throw Error("Add an invoice item.");
    if (new Set(input.lines.map(line => line.id)).size !== input.lines.length) throw Error("Invoice line identities must be unique.");
    const interstate = input.specialInterstate || input.placeOfSupply !== sellerState;
    const unionTerritory = !interstate && utgstStates.includes(sellerState);
    const base = input.lines.map(line => {
      const quantity = scaled(line.quantity, 4, "quantity");
      if (!quantity) throw Error(`${line.name}: enter a positive quantity.`);
      const gross = divide(paise(line.unitPrice) * quantity, BigInt(10000));
      const percent = scaled(line.discountPercent ?? 0, 2, "discount percentage");
      if (percent > BigInt(10000)) throw Error(`${line.name}: check the discount.`);
      const discount = divide(gross * percent, BigInt(10000));
      return { quantity, gross, discount, remaining: gross - discount };
    });
    const discount = paise(input.discount ?? 0);
    if (discount > total(base.map(line => line.remaining))) throw Error("Invoice discount exceeds the item value.");
    const discounts = allocate(discount, base.map(line => line.remaining));
    const charges = allocate(paise(input.incidentalCharges ?? 0), base.map(line => line.remaining));
    const issues: string[] = [];
    const lines: GstLine[] = [];
    input.lines.forEach((line, index) => {
      try {
        const p = line.profile;
        if (!p || p.status !== "approved" || p.effectiveFrom > taxDate) throw Error("Review the Item Master tax classification for this date.");
        const issue = classificationIssue(p);
        if (issue) throw Error(issue);
        const b = base[index], d = b.discount + discounts[index], c = charges[index];
        const value = b.gross - d + c;
        let rate = Math.round((p.rate ?? 0) * 100), reference = p.reference;
        if (p.rule === "apparel") {
          const rule = perPieceRule(p.hsn, taxDate);
          if (!rule) throw Error("Shoes sold before 22 September 2025 had a different rule. Review this line separately.");
          if (!rule.units.includes(line.unit.toLowerCase()) || b.quantity % BigInt(10000) !== BigInt(0))
            throw Error("Record the reviewed number of pieces for the apparel threshold.");
          const threshold = BigInt(rule.threshold) * b.quantity / BigInt(10000);
          const qualifiesLow = value * BigInt(10000) <= threshold * BigInt(input.inclusive ? 10000 + rule.low : 10000);
          const qualifiesHigh = value * BigInt(10000) > threshold * BigInt(input.inclusive ? 10000 + rule.high : 10000);
          if (!qualifiesLow && !qualifiesHigh) throw Error("The GST-inclusive amount falls between the two rate bands. Review the taxable unit price or revise the quote.");
          rate = qualifiesLow ? rule.low : rule.high;
          reference = rule.reference;
        }
        if (p.treatment === "reverse charge" && input.inclusive) throw Error("Reverse charge requires a supplier price exclusive of GST.");
        if (p.treatment === "zero rated" && !input.specialInterstate) throw Error("Review export or SEZ evidence for zero rating.");
        const tax = divide(value * BigInt(rate), BigInt(input.inclusive ? 10000 + rate : 10000));
        const taxable = input.inclusive ? value - tax : value;
        const supplierTax = p.treatment === "reverse charge" ? BigInt(0) : tax;
        const central = interstate ? BigInt(0) : supplierTax / BigInt(2);
        const local = interstate ? BigInt(0) : supplierTax - central;
        lines.push({
          id: line.id, hsn: p.hsn, profileId: p.id, reference, treatment: p.treatment, rate: rate / 100,
          gross: Number(b.gross), discount: Number(d), charges: Number(c), taxable: Number(taxable),
          cgst: Number(central), sgst: unionTerritory ? 0 : Number(local), utgst: unionTerritory ? Number(local) : 0,
          igst: interstate ? Number(supplierTax) : 0, reverseCharge: p.treatment === "reverse charge" ? Number(tax) : 0,
          amount: Number(taxable + supplierTax),
        });
      } catch (error) { issues.push(`${line.name}: ${(error as Error).message}`); }
    });
    if (issues.length) return { snapshot: null, issues };
    const summary = new Map<string, GstSnapshot["summary"][number]>();
    const totals = Object.fromEntries(moneyKeys.map(key => [key, 0])) as GstSnapshot["totals"];
    for (const line of lines) {
      const key = `${line.hsn}:${line.rate}:${line.treatment}`;
      const group = summary.get(key) ?? { ...totals, hsn: line.hsn, rate: line.rate, treatment: line.treatment };
      for (const field of moneyKeys) { group[field] += line[field]; totals[field] += line[field]; }
      summary.set(key, group);
    }
    if (moneyKeys.some(key => !Number.isSafeInteger(totals[key]) || totals[key] >= 100_000_000_000_000)) throw Error("Invoice exceeds the supported amount.");
    totals.payable = Number(divide(BigInt(totals.amount), BigInt(100)) * BigInt(100));
    totals.roundOff = totals.payable - totals.amount;
    return { issues, snapshot: {
      version: GST_VERSION, transaction: input.transaction, date: input.date, taxDate, sellerGstin: input.sellerGstin,
      recipientGstin: input.recipientGstin || "", placeOfSupply: input.placeOfSupply, interstate, unionTerritory,
      inclusive: input.inclusive, lines, summary: [...summary.values()], totals,
    } };
  } catch (error) { return { snapshot: null, issues: [(error as Error).message] }; }
}
