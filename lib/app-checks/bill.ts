/**
 * What to say on Review purchase when a scanned bill does not add up.
 *
 * Wraps the supplier bill checker. It keeps only the checks about sums: missing
 * tax details, unclear photos and duplicates already have their own messages on
 * the purchase screens. Nothing here changes the draft. Server only: the checker
 * uses node:crypto, so screens import only the types from this file.
 */
import type { Invoice, InvoiceLine } from "@/lib/vision/contracts";
import { checkSupplierBill, type BillFinding } from "@/lib/intelligence/supplier/bill-checker";
import { capturedPurchaseLine } from "@/lib/threadflo/purchase-invoice";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";

const SUMS = [
  "line_arithmetic",
  "line_discount_exceeds_value",
  "line_tax_mismatch",
  "subtotal_mismatch",
  "tax_total_mismatch",
  "tax_summary_mismatch",
  "grand_total_mismatch",
];

export type BillCheckView = {
  title: string;
  message: string;
  sections: { heading: string; rows: { label: string; value: string }[] }[];
};

/** ₹14280.00 becomes ₹14,280; paise stay when there are any. */
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", paise % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})}`;
const readable = (value: string) => value.replace(/₹(\d+(?:\.\d{1,2})?)/g, (_, amount: string) => rupees(Math.round(Number(amount) * 100)));

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
const entered = (value: unknown) =>
  value === "" || value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);

/** The bill as read, with any figure the person has since corrected on the draft. */
function correctedInvoice(doc: BillCheckDraft, invoice: Invoice): Invoice {
  const taken = new Map<number, number>();
  const pairs = doc.lines.flatMap((line) => {
    const read = capturedPurchaseLine(doc as VoucherDocument, line);
    if (!read) return [];
    const matches = invoice.items.flatMap((item, index) =>
      same(item.supplier_item_code || null, read.supplier_code || null) &&
      same(item.quantity, read.quantity) && same(item.rate, read.rate) ? [index] : []);
    // Two lines that read alike cannot be told apart, so neither is touched.
    if (matches.length !== 1) return [];
    taken.set(matches[0], (taken.get(matches[0]) || 0) + 1);
    return [{ index: matches[0], line, read }];
  });
  const items = invoice.items.map((item) => ({ ...item })) as InvoiceLine[];
  for (const { index, line, read } of pairs) {
    if (taken.get(index) !== 1) continue;
    const quantity = entered(line.qty), rate = entered(line.rate), gst = entered(line.gst), discount = entered(line.disc);
    const item = items[index];
    // A line split by colour holds only its share of the pieces.
    if (quantity !== null && !line.colourGroupId && !same(quantity, read.quantity)) item.quantity = quantity;
    if (rate !== null && !same(rate, read.rate)) item.rate = rate;
    if (gst !== null && read.gst_rate != null && gst !== read.gst_rate)
      Object.assign(item, { gst_percent: gst, cgst_percent: null, sgst_percent: null, igst_percent: null });
    if (discount !== null && read.discount_percent != null && discount !== read.discount_percent)
      Object.assign(item, { discount_percent: discount, discount_amount: null });
  }
  const printed = entered(doc.sourceTotal);
  return { ...invoice, items, totals: { ...invoice.totals, grand_total: printed ?? invoice.totals.grand_total } };
}

const heading = (finding: BillFinding, invoice: Invoice) => {
  const index = finding.field.match(/^items\.(\d+)/)?.[1];
  if (index === undefined) return "Whole bill";
  const item = invoice.items[Number(index)];
  const name = String(item?.supplier_item_code || item?.description || "").trim().slice(0, 60);
  return name || `Item ${Number(index) + 1}`;
};

const copy: Record<string, (name: string) => [string, string]> = {
  line_arithmetic: (name) => [`${name} does not add up`, "Pieces and rate give a different amount from the bill."],
  line_discount_exceeds_value: (name) => [`${name} has too much discount`, "The discount is more than the item’s price."],
  line_tax_mismatch: (name) => [`GST on ${name} does not add up`, "The tax printed is not the rate on the item."],
  subtotal_mismatch: () => ["The bill does not add up", "The items come to a different amount."],
  tax_total_mismatch: () => ["The GST does not add up", "The items give a different GST total."],
  tax_summary_mismatch: () => ["The GST does not add up", "CGST, SGST and IGST do not match the GST total."],
  grand_total_mismatch: () => ["The bill total does not add up", "The items, charges and GST give a different total."],
};

const gstOf = (item: InvoiceLine) => item.gst_percent ?? (item.cgst_percent ?? 0) + (item.sgst_percent ?? 0) + (item.igst_percent ?? 0);
const addsUpBeforeGst = (item: InvoiceLine) => {
  if (item.quantity === null || item.rate === null || item.line_amount === null || item.discount_amount || item.discount_percent) return false;
  const before = item.quantity * item.rate;
  return Math.abs(before - item.line_amount) <= 1 && before * gstOf(item) / 100 > 2;
};

/** The two clearest cases say the amounts; the rest say only what is wrong. */
function withAmounts(finding: BillFinding, invoice: Invoice, name: string): [string, string] | null {
  const evidence = (label: string) => finding.evidence.find((row) => row.label === label)?.value;
  if (finding.code === "grand_total_mismatch") {
    const should = evidence("Worked out"), printed = evidence("Printed grand total");
    return should && printed ? [copy.grand_total_mismatch("")[0], readable(`It comes to ${should}. The bill says ${printed}.`)] : null;
  }
  if (finding.code !== "line_arithmetic") return null;
  const item = invoice.items[Number(finding.field.match(/^items\.(\d+)/)?.[1])];
  if (!item || item.quantity === null || item.rate === null || item.line_amount === null) return null;
  // With a discount, a single difference could mislead.
  if (item.discount_amount || item.discount_percent) return null;
  const should = Math.round(item.quantity * item.rate * 100), printed = Math.round(item.line_amount * 100);
  // Bills print line amounts with or without GST. The other lines show which; if they do not, no amount is claimed.
  if (!invoice.items.some((other) => other !== item && addsUpBeforeGst(other))) return null;
  const unit = item.unit || "pcs";
  return [
    `${name} is ${rupees(Math.abs(printed - should))} too ${printed > should ? "high" : "low"}`,
    `${item.quantity} ${unit} at ${rupees(Math.round(item.rate * 100))} is ${rupees(should)}. The bill says ${rupees(printed)}.`,
  ];
}

/** The part of a purchase draft the check needs. */
export type BillCheckDraft = Pick<VoucherDocument, "form" | "h" | "lines" | "extractedInvoice" | "capturedPurchaseLines" | "sourceTotal" | "confirmed">;

const LABELS: Record<string, string> = {
  "Quantity × rate": "Pieces and rate",
  "Discount on the line": "Discount",
  "Worked out before tax": "Should be, before GST",
  "Worked out with tax": "Should be, with GST",
  "Printed line amount": "Printed on the bill",
  "Lines added (quantity × rate)": "Items come to",
  "Lines added after line discounts": "Items after discount",
  "Printed subtotal": "Printed on the bill",
  "Tax worked out from the lines and charges": "GST should be",
  "Printed tax total": "Printed on the bill",
  "Lines after discounts": "Items after discount",
  "Printed tax": "Printed GST",
  "Printed round-off": "Round off",
  "Worked out": "Should be",
  "Printed grand total": "Printed on the bill",
};
const plainRows = (finding: BillFinding) =>
  finding.evidence.map(({ label, value }) => ({ label: LABELS[label] || label, value: readable(value) }));

function itemRows(finding: BillFinding, invoice: Invoice) {
  const item = invoice.items[Number(finding.field.match(/^items\.(\d+)/)?.[1])];
  // One clear figure when the bill's own lines show it is printed before GST. Otherwise both readings.
  if (finding.code === "line_arithmetic" && item?.quantity && item.rate !== null && item.line_amount !== null && withAmounts(finding, invoice, ""))
    return [
      { label: "Pieces and rate", value: `${item.quantity} × ${rupees(Math.round(item.rate * 100))}` },
      { label: "Should be", value: rupees(Math.round(item.quantity * item.rate * 100)) },
      { label: "Printed on the bill", value: rupees(Math.round(item.line_amount * 100)) },
    ];
  return plainRows(finding);
}

/** The bill total worked out from its items, only when nothing else on the bill could change it. */
function totalRows(invoice: Invoice) {
  const { grand_total: printed, discount, rounding } = invoice.totals;
  if (printed === null || discount || invoice.charges?.length || invoice.invoice.reverse_charge) return null;
  let before = 0, gst = 0;
  const rates = new Set<number>();
  for (const item of invoice.items) {
    if (item.quantity === null || item.rate === null || item.discount_amount || item.discount_percent) return null;
    if ([item.gst_percent, item.cgst_percent, item.sgst_percent, item.igst_percent].every((rate) => rate === null)) return null;
    before += item.quantity * item.rate;
    gst += item.quantity * item.rate * gstOf(item) / 100;
    rates.add(gstOf(item));
  }
  const should = before + gst + (rounding ?? 0);
  if (Math.abs(should - printed) <= 1) return null;
  const rate = rates.size === 1 ? ` ${[...rates][0]}%` : "";
  return [
    { label: `Printed total with${rate} GST`, value: rupees(Math.round(printed * 100)) },
    { label: "Should be", value: rupees(Math.round(should * 100)) },
  ];
}

export function billCheck(doc: BillCheckDraft): BillCheckView | null {
  if (doc.form !== "pe" || doc.confirmed || doc.h.purchase_stage === "received" || !doc.extractedInvoice) return null;
  let invoice: Invoice, findings: BillFinding[];
  try {
    invoice = correctedInvoice(doc, doc.extractedInvoice);
    findings = checkSupplierBill({ invoice }).findings.filter((finding) => SUMS.includes(finding.code));
  } catch {
    return null; // An older draft may not hold a complete reading. Say nothing.
  }
  if (!findings.length) return null;
  // A wrong item explains the totals below it, so the item is said first.
  findings.sort((a, b) => SUMS.indexOf(a.code) - SUMS.indexOf(b.code));
  const names = findings.map((finding) => heading(finding, invoice));
  const [title, message] = withAmounts(findings[0], invoice, names[0]) || copy[findings[0].code](names[0]);
  // Only what a person needs to compare with the paper: the wrong item, then the whole bill.
  const sections: BillCheckView["sections"] = [];
  for (const [index, finding] of findings.entries()) {
    if (!finding.field.startsWith("items.") || sections.some((section) => section.heading === names[index])) continue;
    sections.push({ heading: names[index], rows: itemRows(finding, invoice) });
  }
  const whole = findings.filter((finding) => !finding.field.startsWith("items."));
  const total = totalRows(invoice);
  if (total) sections.push({ heading: "Whole bill", rows: total });
  else if (whole.length) sections.push({ heading: "Whole bill", rows: plainRows(whole[0]) });
  return { title, message, sections };
}
