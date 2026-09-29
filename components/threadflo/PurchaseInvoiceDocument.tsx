"use client";
import type { ReactNode } from 'react';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';
import { calculate, number } from '@/lib/threadflo/voucher-config';
import { amountInWords, invoiceInterstate, invoiceMismatch, invoiceTaxSummary, purchaseStage } from '@/lib/threadflo/purchase-invoice';
import { taxMoney } from './ui';
import './purchase-invoice.css';

export type InvoiceParty = { name?: string | null; address?: string | null; phone?: string | null; gstin?: string | null; location?: string | null };
type Props = { doc: VoucherDocument; supplier?: InvoiceParty; buyer?: InvoiceParty; location?: string; selected?: string | null; flags?: string[]; onSelect?: (key: string) => void; editor?: (key: string) => ReactNode; onAdd?: () => void };

/** Shared screen/print document. Interactive controls are never included in print. */
export function PurchaseInvoiceDocument({ doc, supplier, buyer, location, selected, flags = [], onSelect, editor, onAdd }: Props) {
  const t = calculate(doc, invoiceInterstate(doc)), inter = invoiceInterstate(doc), h = doc.h, stage = purchaseStage(doc);
  const show = (key: string, fallback = '—') => String(h[key] || fallback);
  const region = (key: string, label: string, children: ReactNode) => <section key={key} data-invoice-region={key} className={`pi-region ${selected === key ? 'pi-selected' : ''} ${flags.includes(key) ? 'pi-flagged' : ''}`}
    tabIndex={onSelect ? 0 : undefined} role={onSelect ? 'group' : undefined} aria-label={onSelect ? `Edit ${label}` : label}
    onClick={() => { if (selected !== key) onSelect?.(key); }} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect?.(key); } }}>
    <div className={selected === key ? 'pi-read-view pi-editing-read' : 'pi-read-view'}>{children}</div>
    {selected === key && <div className="pi-editor" data-noprint>{editor?.(key)}</div>}
  </section>;
  const charge = (label: string, value: number) => <div className="pi-charge" key={label}><span>{label}</span><span>{taxMoney(value)}</span></div>;
  return <article className="pi-paper" aria-label="Purchase invoice document">
    {stage !== 'posted' && <div className="pi-watermark" data-noprint>{stage.toUpperCase()}</div>}
    <header className="pi-document-header"><div><div className="pi-wordmark">thread<span>flo</span></div><h1>Purchase invoice</h1><div className="pi-document-stage"><span>{show('vchr', 'Draft')}</span><small>{stage === 'draft' ? 'Draft · not yet received' : stage === 'received' ? 'Received · accounts pending' : 'Posted to accounts'}</small></div></div>
      <div className="pi-buyer"><label>Bill to · receiver</label><strong>{buyer?.name || 'Your business'}</strong><p>{buyer?.address || 'Address not recorded'}</p><p>{buyer?.location || ''} · GSTIN <b>{show('buyer_gstin', buyer?.gstin || '—')}</b></p></div></header>
    <div className="pi-two-columns">
      {region('supplier', 'supplier', <><label>Supplier</label><strong className="pi-supplier-name">{supplier?.name || 'Choose supplier'}</strong><p>{show('supplier_address', supplier?.address || supplier?.location || 'Address not recorded')}</p><p>Phone {show('supplier_phone', supplier?.phone || '—')}</p><p>GSTIN <b>{show('supplier_gstin', supplier?.gstin || '—')}</b></p></>)}
      {region('meta', 'invoice details', <><label>Invoice details</label><dl className="pi-meta">{[['Supplier invoice no.',show('bill_no')],['Invoice date',show('date')],['Place of supply',`${show('buyer_gstin').slice(0,2)} · ${inter ? 'IGST' : 'CGST + SGST'}`],['Reverse charge',h.reverse ? 'Yes' : 'No'],['Received at',location || 'Choose location'],['Agent',show('agent')],['Payment terms',show('payment_terms','Immediate')]].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></>)}
    </div>
    <div className="pi-items">
      <div className="pi-table-row pi-table-head">{['#','Item','HSN','Qty','Rate','Disc','Taxable','GST','Amount'].map(x => <span key={x}>{x}</span>)}</div>
      {t.lines.map((line,i) => region(`line:${line.id}`, `item ${i + 1}`, <div className="pi-table-row" key={line.id}>
        <span>{i+1}</span><div className="pi-item-name">{line.photo ? <img src={line.photo} alt=""/> : <span className="pi-photo-empty">Photo</span>}<div><strong>{line.name || 'Name this item'}</strong><small>{line.code || 'New item'} · {String(line.supplierCode || '—')}</small><small data-noprint>{[line.visualColorName,line.visualFabric,line.visualDecoration].filter(Boolean).join(' · ')}</small></div></div>
        <span>{line.hsn || '—'}</span><span>{number(line.qty)}<small>{line.unit || 'pcs'}</small></span><span>{number(line.rate).toLocaleString('en-IN')}</span><span>{number(line.disc)}%</span><span>{line.taxable.toFixed(2)}</span><span>{number(line.gst)}%</span><b>{line.amount.toFixed(2)}</b>
      </div>))}
      {!doc.lines.length && <p className="pi-no-items">Add items or read a supplier invoice to begin.</p>}
      {onAdd && <button className="pi-add" data-noprint onClick={onAdd}>+ Add item</button>}
      <div className="pi-table-row pi-table-total"><span/><b>Total</b><span/><b>{t.qty}</b><span/><span/><b>{t.goodsTaxable.toFixed(2)}</b><span/><b>{(t.goodsTaxable + t.lines.reduce((n,l)=>n+l.tax,0)).toFixed(2)}</b></div>
    </div>
    {region('transport', 'transport', <><label>Transport</label><div className="pi-transport">{[['transporter','Transporter'],['lr_no','LR no.'],['lr_date','LR date'],['vehicle','Vehicle'],['eway','E-way bill'],['parcels','Packages'],['weight','Weight (kg)']].map(([key,label]) => <div key={key}><small>{label}</small><b>{show(key)}</b></div>)}</div></>)}
    <div className="pi-lower"><div className="pi-lower-left">
      {region('tax', 'tax details', <><label>HSN-wise tax summary</label><table className="pi-tax-table"><thead><tr>{['HSN','Taxable','Rate','IGST','CGST','SGST','Total tax'].map(k => <th key={k}>{k}</th>)}</tr></thead><tbody>{invoiceTaxSummary(doc).map(row => <tr key={`${row.hsn}:${row.rate}`}><td>{row.hsn}</td><td>{row.taxable.toFixed(2)}</td><td>{row.rate}%</td><td>{(inter?row.tax:0).toFixed(2)}</td><td>{(inter?0:row.tax/2).toFixed(2)}</td><td>{(inter?0:row.tax/2).toFixed(2)}</td><td>{row.tax.toFixed(2)}</td></tr>)}<tr><th>Total</th><td>{t.taxable.toFixed(2)}</td><td/><td>{t.igst.toFixed(2)}</td><td>{t.cgst.toFixed(2)}</td><td>{t.sgst.toFixed(2)}</td><td>{(t.igst+t.cgst+t.sgst).toFixed(2)}</td></tr></tbody></table><small>{h.reverse ? 'Reverse charge · tax payable by recipient' : inter ? 'Inter-state supply · IGST applies' : 'Intra-state supply · CGST + SGST applies'}</small></>)}
      <section className="pi-region"><label>Amount in words</label><p>{amountInWords(t.net)}</p></section>
      {region('remarks','remarks', <><label>Remarks</label><p>{show('remarks','—')}</p></>)}
      <div data-noprint>{region('notes','team notes', <><label>Notes · team only</label><p>{show('team_notes','Add a note for your team')}</p></>)}</div>
      <p className="pi-attachments">Attachments · {doc.sourceUrl ? 'Original supplier invoice retained' : 'No invoice attached'}</p>
    </div><div>
      {region('charges','charges', <>{charge('Gross',t.gross)}{charge('Line discounts',-t.disc)}{charge('Delivery',number(h.freight))}{number(h.packing)>0&&charge('Packing',number(h.packing))}{number(h.other_ch)>0&&charge('Other charges',number(h.other_ch))}{charge('Overall discount',-number(h.discount_ch))}<hr/>{charge('Taxable value',t.taxable)}{inter?charge('IGST',t.igst):<>{charge('CGST',t.cgst)}{charge('SGST',t.sgst)}</>}{charge('Round off',t.round)}</>)}
      {region('total','supplier total', <><div className="pi-net"><span>Net amount</span><strong>{taxMoney(t.net)}</strong></div><div className="pi-difference" data-noprint><div>Supplier invoice total <b>{doc.sourceTotal === undefined ? 'Not entered' : taxMoney(doc.sourceTotal)}</b></div><div>Difference <b>{doc.sourceTotal === undefined ? '—' : taxMoney(t.net - doc.sourceTotal)}</b></div>{invoiceMismatch(doc)&&<p>{h.total_deferred ? 'Left for owner review. Posting still requires reconciliation.' : 'Check delivery, discounts, quantities and rates.'}</p>}</div></>)}
      <p className="pi-due">Payment due · {show('due_date',show('payment_terms','Immediate'))}</p>
    </div></div>
    <footer className="pi-document-footer"><div className="pi-signatures">{['Prepared by','Received by','Approved by'].map(label => <div key={label}>{label}<p>{String(h[label === 'Prepared by' ? 'prepared_by' : label === 'Received by' ? 'received_by' : 'approved_by'] || '—')}</p></div>)}</div><div className="pi-footer-line"><span>Generated by threadflo · Purchase record against supplier invoice</span><span>Page 1{doc.lines.length < 9 ? ' of 1' : ''}</span></div></footer>
  </article>;
}
