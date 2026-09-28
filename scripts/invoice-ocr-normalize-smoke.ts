import { classifyInvoiceLine, parseStructuredInvoice, reconcileInvoiceTotals } from "../lib/invoice-classification";
import { normalizeIndianInvoicePayload } from "../lib/invoice-ocr";

const samplePayload = {
  document_type: "packing_slip",
  supplier_name: "M. B. SAREES PVT. LTD.",
  gstin_supplier: "09AABCM5305N1ZA",
  buyer_name: "ADVYAM GARMENTS PVT LTD - KOLKATA",
  gstin_buyer: "19ABCCA4052G1ZV",
  invoice_number: "MB/26-27/000711",
  invoice_date: "03/06/2026",
  transport: "SPIDERMAN COUREIR",
  agent: "DIRECT",
  line_items: [{
    item_code: "S S125/97",
    raw_description: "S S125/97",
    note: "M-471",
    hsn_code: "540752",
    quantity: 1,
    unit: "PCS",
    rate: 1795,
    discount_percent: 5,
    taxable_amount: 1705.25,
    gst_rate: 5,
    line_total: 1705.25,
  }],
  freight_amount: 150,
  freight_label: "FREIGHT ON SALE",
  discount_total: 75,
  subtotal: 1705.25,
  tax_total: 92.76,
  igst_total: 92.76,
  round_off: -0.01,
  total: 1948,
  hsn_summary: { "540752": { taxable_value: 1855.25, igst_rate: 5, igst_amount: 92.76 } },
};

const normalized = normalizeIndianInvoicePayload(samplePayload);
const structured = parseStructuredInvoice(samplePayload);

const cases = [
  { description: "FREIGHT ON SALE", expect: "charge" },
  { description: "OUTPUT IGST", expect: "tax" },
  { description: "Round Off", expect: "roundoff" },
  { description: "Grand Total", expect: "total" },
  { description: "S S125/97", row: { description: "S S125/97", quantity: 1, unit: "pcs", rate: 1795, hsn_code: "540752" }, expect: "product" },
];

const classifierResults = cases.map((item) => {
  const row = item.row || { description: item.description, line_total: 100 };
  const result = classifyInvoiceLine(row, { rowIndex: 0, totalRows: 5 });
  return { description: item.description, expected: item.expect, got: result.line_type, ok: result.line_type === item.expect };
});

console.log(JSON.stringify({
  productLineCount: normalized.line_items.length,
  allLineTypes: normalized.all_lines?.map((line) => ({ type: line.line_type, description: line.description })),
  freightIsCharge: normalized.all_lines?.some((line) => line.line_type === "charge" && /freight/i.test(line.description || "")),
  freightNotProduct: !normalized.line_items.some((line) => /freight/i.test(line.raw_description || "")),
  reconciliation: reconcileInvoiceTotals(structured),
  classifierResults,
}, null, 2));

const failed = classifierResults.filter((row) => !row.ok);
if (normalized.freight_amount !== 150 || normalized.discount_total !== 75 || normalized.igst_total !== 92.76) {
  console.error("Invoice charge/tax normalization failed:", {
    freight: normalized.freight_amount,
    discount: normalized.discount_total,
    igst: normalized.igst_total,
  });
  process.exit(1);
}
if (failed.length) {
  console.error("Classifier smoke failed:", failed);
  process.exit(1);
}
