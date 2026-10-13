/** Shared, provider-independent vision contracts. No credentials or server imports. */
export const SCHEMA_VERSION = "purchase_invoice_v1";
export const PROMPT_VERSION = "vision_review_v4_purchase_details";
export const MAX_FILES = 8;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
export type InvoiceLine = {
  description: string | null; supplier_item_code: string | null; hsn_sac: string | null;
  quantity: number | null; unit: string | null; rate: number | null;
  discount_percent: number | null; discount_amount: number | null;
  gst_percent: number | null; cgst_percent: number | null; sgst_percent: number | null; igst_percent: number | null;
  tax_amount: number | null; line_amount: number | null; page_number: number | null; confidence: number;
};
export type Invoice = {
  document_type: "purchase_invoice";
  supplier: { name: string | null; gstin: string | null; phone: string | null; address: string | null; state: string | null; email?:string|null };
  buyer?: {gstin:string|null;state:string|null;name?:string|null;address?:string|null};
  tax_summary?: {cgst:number|null;sgst:number|null;igst:number|null};
  invoice: { invoice_number: string | null; invoice_date: string | null; due_date: string | null; currency: string | null; place_of_supply?:string|null; irn?:string|null; reverse_charge?:boolean|null };
  items: InvoiceLine[];
  transport?: { transporter:string|null; lr_no:string|null; lr_date:string|null; vehicle:string|null; eway:string|null; parcels:number|null; weight:number|null; freight_payer?:string|null };
  charges?: Array<{description:string|null;kind:'freight'|'packing'|'other';amount:number|null;gst_percent:number|null;tax_amount:number|null;page_number:number|null}>;
  totals: { subtotal: number | null; discount: number | null; tax: number | null; rounding: number | null; grand_total: number | null };
  payment_terms: string | null;
  remarks?:string|null;
  confidence: { overall: number; supplier: number; invoice_number: number; invoice_date: number; items: number; totals: number };
  quality_issues: string[];
};
export type ReviewIssue = { field: string; message: string };
export type Provenance = Record<string, { value: unknown; confidence: number; source_page: number | null; extraction_status: "confident" | "needs_review" | "missing" }>;
export type Schema = { description?: string; type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean; items?: Schema; enum?: unknown[]; minimum?: number; maximum?: number; maxLength?: number; maxItems?: number };
const string: Schema = { type: ["string", "null"], maxLength: 2000 };
const number: Schema = { type: ["number", "null"], minimum: 0, maximum: 1e12 };
const confidence: Schema = { type: "number", minimum: 0, maximum: 1 };
export const object = (properties: Record<string, Schema>): Schema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const fields = (names: string[], schema: Schema) => Object.fromEntries(names.map(name => [name, schema]));
export const invoiceSchema = object({
  document_type: { type: "string", enum: ["purchase_invoice"] },
  supplier: object(fields(["name", "gstin", "phone", "address", "state"], string)),
  invoice: object(fields(["invoice_number", "invoice_date", "due_date", "currency"], string)),
  items: { type: "array", maxItems: 150, items: object({
    ...fields(["description", "supplier_item_code", "hsn_sac", "unit"], string),
    ...fields(["quantity", "rate", "discount_amount", "tax_amount", "line_amount"], number),
    ...fields(["discount_percent", "gst_percent", "cgst_percent", "sgst_percent", "igst_percent"], { ...number, maximum: 100 }),
    page_number: { type: ["integer", "null"], minimum: 1, maximum: 100 }, confidence,
  }) },
  totals: object({ ...fields(["subtotal", "discount", "tax", "grand_total"], number), rounding: { type: ["number", "null"], minimum: -100, maximum: 100 } }),
  payment_terms: string,
  confidence: object(fields(["overall", "supplier", "invoice_number", "invoice_date", "items", "totals"], confidence)),
  quality_issues: { type: "array", maxItems: 10, items: { type: "string", enum: ["blur", "glare", "cropped", "handwritten", "multiple_invoices", "unreadable", "not_invoice"] } },
});
// Optional in historical records; required by the current extraction transport.
invoiceSchema.properties!.charges={type:'array',maxItems:20,items:object({description:string,kind:{type:'string',enum:['freight','packing','other']},amount:number,gst_percent:{...number,maximum:100},tax_amount:number,page_number:{type:['integer','null'],minimum:1,maximum:100}})};

export const emptyInvoiceTransport = {transporter:null,lr_no:null,lr_date:null,vehicle:null,eway:null,parcels:null,weight:null};
invoiceSchema.properties!.transport=object({...fields(['transporter','lr_no','lr_date','vehicle','eway'],string),parcels:{...number,type:['integer','null']},weight:number});
invoiceSchema.properties!.buyer=object(fields(['gstin','state'],string));
invoiceSchema.properties!.tax_summary=object(fields(['cgst','sgst','igst'],number));

// These additions remain optional when reopening earlier extractions.
Object.assign(invoiceSchema.properties!.supplier.properties!,{email:string});
Object.assign(invoiceSchema.properties!.buyer.properties!,{name:string,address:string});
Object.assign(invoiceSchema.properties!.invoice.properties!,{place_of_supply:string,irn:string,reverse_charge:{type:['boolean','null']}});
Object.assign(invoiceSchema.properties!.transport.properties!,{freight_payer:string});
invoiceSchema.properties!.remarks=string;

/** Validate again server-side: strict model output is a protocol, not a trust boundary. */
export function validateSchema(value: unknown, schema: Schema, path = "result"): void {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (!types.includes(type) && !(type === "number" && types.includes("integer") && Number.isInteger(value))) throw new Error(`Invalid ${path}`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`Invalid ${path}`);
  if (typeof value === "number" && (!Number.isFinite(value) || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) throw new Error(`Invalid ${path}`);
  if (typeof value === "string" && value.length > (schema.maxLength ?? 10000)) throw new Error(`Invalid ${path}`);
  if (Array.isArray(value)) {
    if (value.length > (schema.maxItems ?? 200)) throw new Error(`Invalid ${path}`);
    value.forEach((entry, index) => validateSchema(entry, schema.items!, `${path}.${index}`));
  } else if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (Object.keys(record).some(key => !schema.properties?.[key])) throw new Error(`Unexpected ${path} field`);
    for (const key of Array.from(new Set([...(schema.required||[]),...Object.keys(record)]))) validateSchema(record[key], schema.properties![key], `${path}.${key}`);
  }
}
export function parseInvoice(value: unknown): Invoice { validateSchema(value, invoiceSchema); return value as Invoice; }
export const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export function lineAmounts(line: InvoiceLine) {
  const gross = money((line.quantity ?? 0) * (line.rate ?? 0));
  const discount = line.discount_amount ?? money(gross * (line.discount_percent ?? 0) / 100);
  const taxable = money(gross - discount);
  const gst = line.gst_percent ?? ((line.cgst_percent ?? 0) + (line.sgst_percent ?? 0) + (line.igst_percent ?? 0));
  const tax = line.tax_amount ?? money(taxable * gst / 100);
  return { gross, discount, taxable, gst, tax, total: money(taxable + tax) };
}
export function reviewInvoice(invoice: Invoice): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const add = (field: string, message: string) => issues.push({ field, message });
  const mismatch = (a: number, b: number) => Math.abs(money(a - b)) > 1;
  if (!invoice.supplier.name) add("supplier.name", "Choose a supplier");
  if (invoice.supplier.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(invoice.supplier.gstin)) add("supplier.gstin", "GSTIN needs review");
  if (!invoice.invoice.invoice_number) add("invoice.invoice_number", "Invoice number is missing");
  const date = invoice.invoice.invoice_date || "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) add("invoice.invoice_date", "Invoice date needs review");
  if (invoice.invoice.currency && invoice.invoice.currency !== "INR") add("invoice.currency", "This purchase workflow supports INR only");
  if (!invoice.items.length) add("items", "No invoice items detected");
  invoice.items.forEach((line, index) => {
    const key = `items.${index}`;
    if ((!line.description && !line.supplier_item_code) || !line.unit || line.quantity === null || line.quantity <= 0 || line.rate === null) add(key, "Item code, quantity, unit and rate are required");
    if (line.confidence < .85) add(key, "Quantity and rate need review");
    if (!line.hsn_sac) add(`${key}.hsn_sac`, "HSN needs review");
    if ([line.gst_percent, line.cgst_percent, line.sgst_percent, line.igst_percent].every(value => value === null)) add(`${key}.gst_percent`, "GST rate is missing; confirm the rate, including zero for exempt items");
    const calc = lineAmounts(line);
    if (calc.taxable < 0) add(key, "Discount exceeds the line value");
    if (line.discount_amount !== null && line.discount_percent !== null && mismatch(line.discount_amount, calc.gross * line.discount_percent / 100)) add(key, "Discount amounts disagree");
    if (line.line_amount === null || mismatch(calc.total, line.line_amount)) add(`${key}.line_amount`, "Line total does not reconcile");
    if (line.tax_amount !== null && mismatch(line.tax_amount, calc.taxable * calc.gst / 100)) add(`${key}.tax_amount`, "Tax amount does not reconcile");
    if ((line.igst_percent ?? 0) > 0 && ((line.cgst_percent ?? 0) > 0 || (line.sgst_percent ?? 0) > 0)) add(key, "IGST and CGST/SGST cannot both be applied without review");
    if ((line.cgst_percent ?? 0) !== (line.sgst_percent ?? 0)) add(key, "CGST and SGST differ");
    if (line.gst_percent !== null && [line.cgst_percent, line.sgst_percent, line.igst_percent].some(value => value !== null) && Math.abs(line.gst_percent - ((line.cgst_percent ?? 0) + (line.sgst_percent ?? 0) + (line.igst_percent ?? 0))) > .01) add(key, "GST components disagree");
  });
  const sum = invoice.items.map(lineAmounts);
  const subtotal = money(sum.reduce((n, l) => n + l.gross, 0));
  const lineDiscount = money(sum.reduce((n, l) => n + l.discount, 0));
  const discount = invoice.totals.discount ?? lineDiscount;
  const overallDiscount=Math.max(0,discount-lineDiscount),goodsBase=subtotal-lineDiscount;
  const charges=invoice.charges||[];
  let chargeBase=0,chargeTax=0;
  charges.forEach((charge,index)=>{if(charge.amount===null||charge.gst_percent===null)add(`charges.${index}`,'Charge amount or GST rate is unreadable; confirm manually');chargeBase+=charge.amount??0;const calculated=(charge.amount??0)*(charge.gst_percent??0)/100;chargeTax+=charge.tax_amount??calculated;if(charge.tax_amount!==null&&mismatch(calculated,charge.tax_amount))add(`charges.${index}.tax_amount`,'Charge tax does not reconcile');});
  // The document discount is total discount, including any line discounts.
  // Allocate only its invoice-level remainder before calculating goods GST.
  const goodsTax=sum.reduce((n,l)=>n+(l.taxable-(goodsBase>0?overallDiscount*l.taxable/goodsBase:0))*l.gst/100,0);
  const tax = money(goodsTax+chargeTax);
  if (invoice.totals.subtotal === null || mismatch(subtotal, invoice.totals.subtotal)) add("totals.subtotal", "Subtotal differs from the item values");
  if(discount<lineDiscount||discount>subtotal)add('totals.discount','Document discount is inconsistent with goods and line discounts');
  if (invoice.totals.tax === null || mismatch(tax, invoice.totals.tax)) add("totals.tax", "Tax total needs review");
  if(invoice.tax_summary){
    const {cgst,sgst,igst}=invoice.tax_summary;
    if((igst??0)>0&&((cgst??0)>0||(sgst??0)>0))add('tax_summary','IGST and CGST/SGST both present; confirm tax treatment');
    if(cgst!==null&&sgst!==null&&mismatch(cgst,sgst))add('tax_summary','CGST and SGST amounts differ');
    if([cgst,sgst,igst].some(v=>v!==null)&&invoice.totals.tax!==null&&mismatch((cgst??0)+(sgst??0)+(igst??0),invoice.totals.tax))add('tax_summary','Printed GST components do not reconcile to total tax');
  }
  const calculated = money(subtotal - discount + chargeBase + tax + (invoice.totals.rounding ?? 0));
  if (invoice.totals.grand_total === null || mismatch(calculated, invoice.totals.grand_total)) add("totals.grand_total", `Calculated total ₹${calculated.toFixed(2)} differs from invoice total`);
  if (invoice.confidence.overall < .85) add("confidence", "Review the extracted invoice before confirming");
  invoice.quality_issues.forEach(issue => add("quality", `Document quality: ${issue.replaceAll("_", " ")}`));
  return issues;
}
export function invoiceProvenance(invoice: Invoice): Provenance {
  const result: Provenance = {};
  const visit = (value: unknown, path: string, confidence: number, page: number | null) => {
    if (value && typeof value === "object") Object.entries(value).forEach(([key, child]) => visit(child, path ? `${path}.${key}` : key, confidence, page));
    else result[path] = { value, confidence, source_page: page, extraction_status: value === null || value === "" ? "missing" : confidence >= .85 ? "confident" : "needs_review" };
  };
  visit(invoice.supplier, "supplier", invoice.confidence.supplier, null);
  visit(invoice.invoice, "invoice", Math.min(invoice.confidence.invoice_date, invoice.confidence.invoice_number), null);
  visit(invoice.totals, "totals", invoice.confidence.totals, null);
  invoice.items.forEach((line, i) => visit(line, `items.${i}`, line.confidence, line.page_number));
  visit(invoice.payment_terms, "payment_terms", invoice.confidence.overall, null);
  return result;
}
