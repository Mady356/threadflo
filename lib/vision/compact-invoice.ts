import { invoiceSchema, emptyInvoiceTransport, object, parseInvoice, validateSchema, type Invoice, type Schema } from './contracts';

// Repeated line keys dominate long invoices. Descriptions preserve field meaning;
// the application and stored invoice keep the full, versioned contract.
const aliases: Record<string,string> = {description:'description',supplier_item_code:'code',hsn_sac:'hsn',quantity:'qty',unit:'unit',rate:'rate',discount_percent:'disc_pct',discount_amount:'disc',gst_percent:'gst',cgst_percent:'cgst',sgst_percent:'sgst',igst_percent:'igst',tax_amount:'tax',line_amount:'total',page_number:'page',confidence:'confidence'};
const originalLine=invoiceSchema.properties!.items.items!;
const compactLine=object(Object.fromEntries(Object.entries(originalLine.properties!).map(([key,schema])=>[aliases[key],{...schema,description:key==='line_amount'?'Tax-inclusive line amount':key.replaceAll('_',' ')}])));
export const compactInvoiceSchema:Schema={...invoiceSchema,required:[...invoiceSchema.required!,'charges','transport','buyer','tax_summary'],properties:{...invoiceSchema.properties,items:{...invoiceSchema.properties!.items,items:compactLine}}};
export function parseCompactInvoice(value:unknown):Invoice {
 validateSchema(value,compactInvoiceSchema);
 const wire=value as Omit<Invoice,'items'>&{items:Record<string,unknown>[]};
 return parseInvoice({...wire,items:wire.items.map(line=>Object.fromEntries(Object.entries(aliases).map(([key,alias])=>[key,line[alias]])))});
}
export function compactInvoice(invoice:Invoice) {
 return {...invoice,buyer:invoice.buyer||{gstin:null,state:null},tax_summary:invoice.tax_summary||{cgst:null,sgst:null,igst:null},charges:invoice.charges||[],transport:invoice.transport||emptyInvoiceTransport,items:invoice.items.map(line=>Object.fromEntries(Object.entries(aliases).map(([key,alias])=>[alias,line[key as keyof typeof line]])))};
}
