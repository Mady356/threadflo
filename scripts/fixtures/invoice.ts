import type { Invoice } from "../../lib/vision/contracts";
export const invoiceFixture: Invoice = {
  document_type: "purchase_invoice",
  charges: [],
  transport: {transporter:null,lr_no:null,lr_date:null,vehicle:null,eway:null,parcels:null,weight:null},
  supplier: { name: "Rajesh Textiles", gstin: "27ABCDE1234F1Z5", phone: "9876543210", address: null, state: "Maharashtra" },
  invoice: { invoice_number: "RT/9217", invoice_date: "2026-09-18", due_date: null, currency: "INR" },
  items: [{ description: "Blue saree", supplier_item_code: "RT-77", hsn_sac: "5007", quantity: 4, unit: "pcs", rate: 4500, discount_percent: 10, discount_amount: 1800, gst_percent: 5, cgst_percent: 2.5, sgst_percent: 2.5, igst_percent: null, tax_amount: 810, line_amount: 17010, page_number: 1, confidence: .96 }],
  totals: { subtotal: 18000, discount: 1800, tax: 810, rounding: 0, grand_total: 17010 },
  payment_terms: null, confidence: { overall: .95, supplier: .98, invoice_number: .96, invoice_date: .95, items: .96, totals: .95 }, quality_issues: [],
};
