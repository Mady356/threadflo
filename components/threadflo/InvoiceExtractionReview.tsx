"use client";
import type { Invoice } from '@/lib/vision/contracts';
import { money } from './ui';

/** Keep observed invoice values distinct from the editable, calculated voucher. */
export function InvoiceExtractionReview({invoice,onEditLine}:{invoice:Invoice;onEditLine?:(index:number)=>void}) {
 const show=(value:unknown)=>value===null||value===undefined||value===''?'Not read':String(value);
 const fields:[string,unknown][]=[['Supplier',invoice.supplier.name],['GSTIN',invoice.supplier.gstin],['Phone',invoice.supplier.phone],['Address',invoice.supplier.address],['State',invoice.supplier.state],['Invoice number',invoice.invoice.invoice_number],['Invoice date',invoice.invoice.invoice_date],['Due date',invoice.invoice.due_date],['Currency',invoice.invoice.currency],['Payment terms',invoice.payment_terms]];
 return <details className="tf-disclosure" open><summary>Invoice extraction · {invoice.items.length} items · review required</summary><div className="tf-disclosure-body">
 <p className="tf-cap">Read from the original invoice. Check these against the document; edit the purchase fields before saving.</p>
 <dl>{fields.map(([label,value])=><div className="tf-doc-kv" key={label}><dt>{label}</dt><dd>{show(value)}</dd></div>)}</dl>
 {invoice.items.map((line,index)=><article className="tf-card" key={index}><b>{index+1}. {show(line.description)}</b><p>Code: {show(line.supplier_item_code)} · HSN: {show(line.hsn_sac)}</p><p>Quantity: {show(line.quantity)} {show(line.unit)} · Rate: {line.rate===null?'Not read':money(line.rate)}</p><p>Discount: {show(line.discount_percent)}% / {show(line.discount_amount)} · GST: {show(line.gst_percent)}% · CGST: {show(line.cgst_percent)}% · SGST: {show(line.sgst_percent)}% · IGST: {show(line.igst_percent)}%</p><p>Tax: {show(line.tax_amount)} · Line total: {show(line.line_amount)}</p><p className="tf-cap">{line.confidence<.85?'Check this item carefully':'Review this item'}{line.page_number?` · Page ${line.page_number}`:''}</p>{onEditLine?<button type="button" className="tf-link" onClick={()=>onEditLine(index)}>Edit item {index+1}</button>:null}</article>)}
 {!invoice.items.length?<p role="status">No item rows were read. Add the missing items before saving.</p>:null}
 <dl>{Object.entries(invoice.totals).map(([key,value])=><div className="tf-doc-kv" key={key}><dt>{({subtotal:'Subtotal',discount:'Discount',tax:'Tax total',rounding:'Round-off',grand_total:'Invoice total'} as Record<string,string>)[key]}</dt><dd>{value===null?'Not read':money(value)}</dd></div>)}</dl>
 {invoice.quality_issues.map(issue=><p className="tf-cap" key={issue}>{issue.replaceAll('_',' ')}</p>)}
 </div></details>;
}
