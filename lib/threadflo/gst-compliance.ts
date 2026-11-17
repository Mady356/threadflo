/**
 * India GST review primitives for Threadflo.
 *
 * A rule engine is NOT an HSN classifier or an IRP/EWB client. Neither a
 * historical purchase GST rate nor a product name is evidence of current tax
 * classification. Keep this module side-effect free; only an authorised tax
 * profile (reviewed against effective-dated notifications) may supply a rate.
 *
 * Rule sources and unresolved exceptions: docs/compliance/INDIA_GST_PHASE_1.md
 */
export type ReviewDecision = "required" | "not_required" | "needs_review";
export type ComplianceFinding = { decision: ReviewDecision; reasons: string[] };

export type TaxProfile = {
  hsnSac: string | null;
  supply: "goods" | "services" | "qualifying_apparel" | "unknown";
  gstPercent: number | null;
  verified: boolean;
  verifiedForDate: string | null;
  zeroRateBasis?: "exempt" | "nil_rated" | "zero_rated" | null;
  // Tax-exclusive, after applicable discounts, for one piece of apparel.
  saleValuePerPiece?: number | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function validIsoDate(date: string): boolean {
  return ISO_DATE.test(date) &&
    !Number.isNaN(Date.parse(date + "T00:00:00Z")) &&
    new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date;
}
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
function finiteNonNegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function validateSaleTaxProfile(profile: TaxProfile, invoiceDate: string): string[] {
  const errors: string[] = [];
  if (!validIsoDate(invoiceDate)) errors.push("Valid invoice date is required.");
  const hsn = String(profile.hsnSac || "").trim();
  if (!/^[0-9]{4,8}$/.test(hsn)) errors.push("A reviewed 4–8 digit HSN/SAC is required.");
  if (!profile.verified || !validIsoDate(String(profile.verifiedForDate || "")) ||
    (validIsoDate(invoiceDate) && String(profile.verifiedForDate) > invoiceDate))
    errors.push("Tax classification must be reviewed for the transaction date.");
  if (profile.supply === "unknown") errors.push("Select goods, services, or qualifying apparel.");
  if (profile.gstPercent === null || !finiteNonNegative(profile.gstPercent) || profile.gstPercent > 100)
    errors.push("Select a verified GST rate; missing is not zero.");
  if (profile.gstPercent === 0 && !profile.zeroRateBasis)
    errors.push("Zero GST requires an explicit exempt, nil-rated, or zero-rated basis.");
  if (profile.gstPercent !== 0 && profile.zeroRateBasis)
    errors.push("Zero-rate basis conflicts with a positive GST rate.");
  // This bracket applies ONLY after the user has affirmatively classified the
  // product as qualifying apparel under Ch 61/62; not sarees/fabric by analogy.
  if (profile.supply === "qualifying_apparel") {
    if (!/^6[12]/.test(hsn)) errors.push("Confirm a Chapter 61/62 apparel HSN.");
    if (!validIsoDate(invoiceDate) || invoiceDate < "2025-09-22") {
      errors.push("Historical apparel tax schedule requires date-specific review.");
    } else if (profile.saleValuePerPiece == null ||
      !finiteNonNegative(profile.saleValuePerPiece)) {
      errors.push("Review tax-exclusive sale value per apparel piece after discounts.");
    } else if (profile.gstPercent !== (profile.saleValuePerPiece <= 2500 ? 5 : 18)) {
      errors.push("GST rate conflicts with the reviewed ₹2,500 apparel value bracket.");
    }
  }
  return errors;
}

export type GstCalculationInput = {
  lines: Array<{
    id: string;
    qty: number;
    rate: number;
    discountPercent?: number;
    taxInclusive: boolean;
    profile: TaxProfile;
  }>;
  invoiceDate: string;
  // A discount on taxable value, allocated to every line proportionally.
  billDiscountTaxable?: number;
  // These are explicit separate supplies; no blended/default GST rate.
  charges?: Array<{ id: string; taxable: number; profile: TaxProfile }>;
  interstate: boolean;
};

export type GstCalculatedLine = {
  id: string;
  taxable: number;
  gstPercent: number;
  discountTaxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
};
export type GstCalculationResult = {
  lines: GstCalculatedLine[];
  taxable: number;
  discountTaxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  grandTotal: number;
};

/** Round cumulative shares so every allocation is nonnegative and totals reconcile. */
function proratedCents(amount: number, bases: number[]): number[] {
  const total = bases.reduce((a, b) => a + b, 0);
  if (!bases.length || total <= 0) return bases.map(() => 0);
  const cents = Math.round(amount * 100);
  let assigned = 0;
  let cumulative = 0;
  return bases.map(base => {
    cumulative += base;
    const next = Math.round(cents * cumulative / total);
    const share = next - assigned;
    assigned = next;
    return share / 100;
  });
}

/**
 * Calculates tax from explicit reviewed classifications. No automatic HSN
 * guesses, no blended GST rate for a different service or charge.
 * Amounts returned to the ledger are rounded to paise; the caller separately
 * decides invoice-level round-off per its approved accounting policy.
 */
export function calculateReviewedGst(input: GstCalculationInput): GstCalculationResult {
  if (!validIsoDate(input.invoiceDate)) throw Error("Invalid GST transaction date.");
  if (!input.lines.length) throw Error("Add invoice lines.");
  if (!finiteNonNegative(input.billDiscountTaxable ?? 0))
    throw Error("Invalid invoice-level discount.");
  const raw = input.lines.map(line => {
    if (!finiteNonNegative(line.qty) || line.qty <= 0 ||
      !finiteNonNegative(line.rate) || !finiteNonNegative(line.discountPercent ?? 0) ||
      (line.discountPercent ?? 0) > 100)
      throw Error("Invalid quantity, rate or discount.");
    const errors = validateSaleTaxProfile(line.profile, input.invoiceDate);
    if (errors.length) throw Error(line.id + ": " + errors.join(" "));
    const gross = line.qty * line.rate * (1 - (line.discountPercent ?? 0) / 100);
    const taxable = gross / (line.taxInclusive ? 1 + line.profile.gstPercent! / 100 : 1);
    return { id: line.id, taxable, rate: line.profile.gstPercent! };
  });
  const taxableBeforeDiscount = raw.reduce((sum, line) => sum + line.taxable, 0);
  const discount = input.billDiscountTaxable ?? 0;
  if (discount > taxableBeforeDiscount + 0.00001)
    throw Error("Bill discount exceeds taxable goods value.");
  const discounts = proratedCents(discount, raw.map(l => l.taxable));
  // The ₹2,500 apparel bracket is assessed on the actual taxable sale value
  // *after* line-level and invoice-level discounts, never on an old list price.
  // A discount can move a piece into a different bracket; refuse the selected
  // rate instead of attempting to silently change an issued amount.
  raw.forEach((line, i) => {
    const original = input.lines[i];
    if (original.profile.supply !== "qualifying_apparel") return;
    const netPerPiece = money((line.taxable - discounts[i]) / original.qty);
    if (original.profile.saleValuePerPiece == null ||
      Math.abs(netPerPiece - original.profile.saleValuePerPiece) > 0.01)
      throw Error(line.id + ": reviewed apparel sale value must match the after-discount invoice value.");
    if (original.profile.gstPercent !== (netPerPiece <= 2500 ? 5 : 18))
      throw Error(line.id + ": discount changed the applicable apparel rate; re-review GST.");
  });
  const calculated: GstCalculatedLine[] = raw.map((line, i) => {
    const taxable = money(line.taxable - discounts[i]);
    const totalTax = money(taxable * line.rate / 100);
    const cgst = input.interstate ? 0 : money(totalTax / 2);
    const sgst = input.interstate ? 0 : money(totalTax - cgst);
    const igst = input.interstate ? totalTax : 0;
    return {
      id: line.id, taxable, gstPercent: line.rate, discountTaxable: discounts[i],
      cgst, sgst, igst, total: money(taxable + totalTax)
    };
  });
  for (const charge of input.charges || []) {
    if (!finiteNonNegative(charge.taxable)) throw Error("Invalid charge amount.");
    const errors = validateSaleTaxProfile(charge.profile, input.invoiceDate);
    if (errors.length) throw Error(charge.id + ": " + errors.join(" "));
    const taxable = money(charge.taxable);
    const rate = charge.profile.gstPercent!;
    const tax = money(taxable * rate / 100);
    const cgst = input.interstate ? 0 : money(tax / 2);
    calculated.push({
      id: charge.id, taxable, gstPercent: rate, discountTaxable: 0,
      cgst, sgst: input.interstate ? 0 : money(tax - cgst),
      igst: input.interstate ? tax : 0, total: money(taxable + tax)
    });
  }
  const sum = (key: keyof Pick<GstCalculatedLine, "taxable"|"cgst"|"sgst"|"igst"|"total">) =>
    money(calculated.reduce((s, line) => s + line[key], 0));
  return {
    lines: calculated,
    taxable: sum("taxable"), discountTaxable: money(discount),
    cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst"),
    grandTotal: sum("total")
  };
}

export type GovernmentDocumentContext = {
  document: "tax_invoice" | "credit_note" | "debit_note" | "bill_of_supply" | "delivery_challan";
  recipient: "registered_business" | "consumer" | "export" | "unknown";
  sellerGstRegistered: boolean | null;
  historicalAatoCrore: number | null; // maximum preceding-FY PAN-level turnover
  eInvoiceExemption: boolean | null; // null = exemption not reviewed
  invoiceDate: string;
  asOfDate: string;
  movement: "none" | "sale_goods" | "job_work" | "stock_transfer" | "return_goods" | "services_only";
  interstate: boolean | null;
  principalToInterstateJobWorker: boolean | null;
  consignmentValue: number | null;
  eWayExemption: boolean | null; // explicitly reviewed exemption
};
export type GovernmentDocumentAssessment = {
  irn: ComplianceFinding;
  eWayBill: ComplianceFinding;
  deliveryChallan: ComplianceFinding;
  irnReportingTimeWarning: string | null;
};

/** Decisions are conservative; uncertainty NEVER becomes "not required". */
export function assessGovernmentDocuments(x: GovernmentDocumentContext): GovernmentDocumentAssessment {
  const required = (reason: string): ComplianceFinding => ({decision:"required",reasons:[reason]});
  const notRequired = (reason: string): ComplianceFinding => ({decision:"not_required",reasons:[reason]});
  const review = (reason: string): ComplianceFinding => ({decision:"needs_review",reasons:[reason]});
  let irn: ComplianceFinding;
  const eInvoiceDocument = ["tax_invoice","credit_note","debit_note"].includes(x.document);
  if (x.document === "delivery_challan" || x.document === "bill_of_supply" ||
    x.recipient === "consumer" || !eInvoiceDocument) {
    irn = notRequired("IRN reporting is not applicable to this document/recipient category.");
  } else if (x.sellerGstRegistered === null || x.recipient === "unknown" ||
    x.eInvoiceExemption === null || x.historicalAatoCrore === null ||
    !validIsoDate(x.invoiceDate) || !finiteNonNegative(x.historicalAatoCrore) || !validIsoDate(x.asOfDate) || x.invoiceDate > x.asOfDate) {
    irn = review("Confirm seller GST registration, PAN-level turnover, recipient, exemption and invoice date.");
  } else if (!x.sellerGstRegistered || x.eInvoiceExemption) {
    irn = notRequired("Seller is outside the notified e-invoicing class.");
  } else if (x.invoiceDate < "2023-08-01") {
    irn = review("Earlier invoice: apply the historically effective IRP mandate.");
  } else if (x.historicalAatoCrore <= 5) {
    irn = notRequired("Verified historical turnover does not exceed ₹5 crore.");
  } else {
    irn = required("Notified seller issuing a covered B2B/export document; obtain IRN from authorised IRP.");
  }
  let irnReportingTimeWarning: string | null = null;
  if (irn.decision === "required" && x.historicalAatoCrore! >= 10 && x.asOfDate >= "2025-04-01" &&
    validIsoDate(x.asOfDate) && validIsoDate(x.invoiceDate)) {
    const elapsed = Math.round((Date.parse(x.asOfDate+"T00:00:00Z") -
      Date.parse(x.invoiceDate+"T00:00:00Z")) / 86400000);
    if (elapsed >= 30)
      irnReportingTimeWarning = "Review blocked/late IRP submission: 30-day reporting rule for AATO ₹10 crore+.";
  }
  let eWayBill: ComplianceFinding;
  if (x.movement === "none" || x.movement === "services_only") {
    eWayBill = notRequired("No goods are moving.");
  } else if (x.eWayExemption === true) {
    eWayBill = notRequired("An applicable e-way exemption was explicitly confirmed.");
  } else if (x.interstate === null || x.eWayExemption === null) {
    eWayBill = review("Confirm movement states and any applicable e-way exemptions.");
  } else if (x.movement === "job_work" && x.interstate && x.principalToInterstateJobWorker === true) {
    eWayBill = required("Principal-to-interstate-job-worker movement: e-way bill irrespective of value.");
  } else if (x.movement === "job_work" && x.interstate &&
    x.principalToInterstateJobWorker === null) {
    eWayBill = review("Confirm whether this is a principal-to-interstate-job-worker movement.");
  } else if (x.consignmentValue === null ||
    !finiteNonNegative(x.consignmentValue)) {
    eWayBill = review("Consignment value must be verified.");
  } else if (x.consignmentValue > 50000) {
    eWayBill = required("Goods consignment exceeds ₹50,000, subject to reviewed exemptions.");
  } else if (!x.interstate) {
    eWayBill = review("At or below ₹50,000: check applicable state-specific movement rules.");
  } else {
    eWayBill = notRequired("Interstate movement at or below ₹50,000; no known special obligation.");
  }
  const deliveryChallan = x.movement === "job_work"
    ? required("Qualifying non-sale job-work dispatch needs a delivery challan.")
    : x.movement === "stock_transfer"
      ? review("Determine whether the transfer is between distinct GST registrations or a non-sale movement.")
      : notRequired("No separate non-sale delivery challan indicated by this movement category.");
  return { irn, eWayBill, deliveryChallan, irnReportingTimeWarning };
}
