import { normalizeIndianInvoicePayload, normalizeInvoiceDate, extractEntryYearFromInvoiceNumber } from "../lib/invoice-ocr";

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
  subtotal: 1705.25,
  tax_total: 92.76,
  igst_total: 92.76,
  round_off: -0.01,
  total: 1948,
  hsn_summary: { "540752": { taxable_value: 1855.25, igst_rate: 5, igst_amount: 92.76 } },
};

const normalized = normalizeIndianInvoicePayload(samplePayload);
console.log(JSON.stringify({
  date: normalizeInvoiceDate("03/06/2026"),
  entryYear: extractEntryYearFromInvoiceNumber("MB/26-27/000711"),
  lineCount: normalized.line_items.length,
  freightLine: normalized.line_items.find((line) => line.is_freight),
  productLine: normalized.line_items.find((line) => !line.is_freight),
  total: normalized.total,
}, null, 2));
