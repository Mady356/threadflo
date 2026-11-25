"use client";
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useOSStore } from '@/lib/os-store';
import { recordDocuments } from '@/lib/threadflo/data';
import type { VoucherDocument } from '@/lib/threadflo/voucher-config';
import { PurchaseInvoiceDocument } from '@/components/threadflo/PurchaseInvoiceDocument';

export default function PrintPurchaseEntryPage(){
  const {id}=useParams<{id:string}>(),s=useOSStore();
  const [stored,setStored]=useState<VoucherDocument|null>(null);
  const documents=useMemo(()=>recordDocuments(s),[s]);
  useEffect(()=>{let cancelled=false;void fetch(`/api/purchase-invoices/lifecycle?id=${encodeURIComponent(id)}`).then(r=>r.ok?r.json():null).then(result=>{if(!cancelled)setStored(result?.document||null);}).catch(()=>undefined);return()=>{cancelled=true}},[id]);
  const doc=stored||documents.find(d=>d.form==='pe'&&(d.id===id||d.recordId===id));
  if(!doc)return <section className="p-8">{s.operationalHydrated?'Purchase invoice not found in this business.':'Loading invoice…'}</section>;
  const supplier=s.parties.find(p=>p.id===doc.h.party),buyer=s.companyEntities.find(e=>e.id===(doc.h.company_entity_id||s.activeEntityId));
  return <main className="pi-print-root"><div data-noprint className="mb-4 text-center print:hidden"><button className="tf-button" onClick={()=>window.print()}>Print / Save PDF</button></div><PurchaseInvoiceDocument preview doc={doc} supplier={supplier} buyer={{name:buyer?.legal_name||buyer?.name,address:String(doc.h.buyer_address||''),gstin:buyer?.gstin}} location={s.locations.find(l=>l.id===doc.h.godown)?.name}/></main>;
}
