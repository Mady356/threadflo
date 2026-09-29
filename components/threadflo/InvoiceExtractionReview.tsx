"use client";
import type { Invoice } from '@/lib/vision/contracts';
import React, { useState } from 'react';
import { money, taxMoney } from './ui';

/**
 * Keep observed invoice values distinct from the editable, calculated voucher.
 * When the supplier was matched by OCR, only surface the fields that need a
 * human check (invoice number, date, totals). The full raw extraction is always
 * available but hidden by default to reduce clutter.
 */
export function InvoiceExtractionReview({invoice,onEditLine,supplierMatched}:{invoice:Invoice;onEditLine?:(index:number)=>void;supplierMatched?:boolean}) {
 const [expanded,setExpanded]=useState(true);
 const show=(value:unknown)=>value===null||value===undefined||value===''?'Not read':String(value);
 // Fields shown when supplier is known — only invoice identity matters.
 const focusedFields:[string,unknown][]=[['Invoice number',invoice.invoice.invoice_number],['Invoice date',invoice.invoice.invoice_date]];
 // Full field set for audit / unmatched supplier.
 const allFields:[string,unknown][]=[['Supplier',invoice.supplier.name],['GSTIN',invoice.supplier.gstin],['Phone',invoice.supplier.phone],['Address',invoice.supplier.address],['State',invoice.supplier.state],...focusedFields,['Due date',invoice.invoice.due_date],['Currency',invoice.invoice.currency],['Payment terms',invoice.payment_terms]];
 const fields=supplierMatched&&!expanded?focusedFields:allFields;
 return <details className="tf-disclosure" open>
 <summary>Invoice read · {invoice.items.length} line{invoice.items.length===1?'':'s'}{supplierMatched?' · supplier matched':' · check supplier'}</summary><div className="tf-disclosure-body">
 <p className="tf-cap">{supplierMatched?'Check the invoice number and date match the paper invoice.':'Check these against the document before saving.'}</p>
 <dl>{fields.map(([label,value])=><div className="tf-doc-kv" key={label}><dt>{label}</dt><dd>{show(value)}</dd></div>)}</dl>
 {supplierMatched&&<button type="button" className="tf-link" onClick={()=>setExpanded(v=>!v)}>{expanded?'Hide full extraction':'Show full extraction'}</button>}
 {invoice.items.map((line,index)=><article className="tf-card" key={index}><b>{index+1}. {show(line.description)}</b><p>Code: {show(line.supplier_item_code)} · HSN: {show(line.hsn_sac)}</p><p>Qty: {show(line.quantity)} {show(line.unit)} · Rate: {line.rate===null?'Not read':money(line.rate)}</p><p>Discount: {show(line.discount_percent)}% / {show(line.discount_amount)}</p>{(line.igst_percent??0)>0?<p>IGST: {show(line.igst_percent)}% · Tax: {line.tax_amount===null?'Not read':taxMoney(line.tax_amount)}</p>:(line.cgst_percent||line.sgst_percent)?<p>CGST: {show(line.cgst_percent)}% · SGST: {show(line.sgst_percent)}% · Tax: {line.tax_amount===null?'Not read':taxMoney(line.tax_amount)}</p>:<p>GST: {show(line.gst_percent)}% · Tax: {line.tax_amount===null?'Not read':taxMoney(line.tax_amount)}</p>}<p>Line total: {line.line_amount===null?'Not read':money(line.line_amount)}</p><p className="tf-cap">{line.confidence<.85?'Check this line carefully':'Review this line'}{line.page_number?` · Page ${line.page_number}`:''}</p>{onEditLine?<button type="button" className="tf-link" onClick={()=>onEditLine(index)}>Edit line {index+1}</button>:null}</article>)}
 {!invoice.items.length?<p role="status">No item rows were read. Add the missing items before saving.</p>:null}
 <dl>{Object.entries(invoice.totals).map(([key,value])=><div className="tf-doc-kv" key={key}><dt>{({subtotal:'Subtotal',discount:'Discount',tax:'Tax total',rounding:'Round-off',grand_total:'Invoice total'} as Record<string,string>)[key]}</dt><dd>{value===null?'Not read':key==='tax'||key==='rounding'?taxMoney(value):money(value)}</dd></div>)}</dl>
 {invoice.quality_issues.map(issue=><p className="tf-cap" key={issue}>{issue.replaceAll('_',' ')}</p>)}
 </div></details>;
}
