"use client";
import { tryParseInvoice } from "@/lib/intelligence/ocr-contract";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fillPurchase, fillSummary } from "@/lib/voice/live-fill";
import type { Heard } from "@/lib/voice/understand";
import { VoiceStrip } from "@/components/threadflo/voice/VoiceStrip";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Camera, FileText, Plus, ScanLine, Share2, Printer, Trash2, X, ChevronLeft } from "lucide-react";
import { ShareSheet } from "@/components/share/ShareSheet";
import { saleShareAdapter } from "@/lib/share/adapters/sale";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import { useOSAccess } from "@/components/os/useOSAccess";
import { getOperationalForm } from "@/lib/operational-form-registry";
import { normalizeIndianInvoicePayload } from "@/lib/invoice-ocr";
import { F, FD, LD, SRC, FORM_KEYS, FORM_ROUTES, calculate, validateVoucher, number, type VoucherDocument, type VoucherKey, type VoucherLine } from "@/lib/threadflo/voucher-config";
import { isInterstate, newVoucher, productLine, productPhoto, recordDocuments, seedOriginal } from "@/lib/threadflo/data";
import { submitVoucher } from "@/lib/threadflo/submit";
import { visualCacheKey } from "@/lib/threadflo/photo-review";
import { chooseDraft, heldGarmentFile, holdGarmentFile, legacyPhotoAction, masterPatch, parseDraft, stripTransientPhotos, type DurableMaster } from "@/lib/threadflo/durable-visual";
import { AnalysisScreen, AttributeReview, GarmentCapture, PurchaseVisionWatcher, rememberedVisual } from "./PurchasePhotoReview";
import { Alert, Badge, Button, Empty, Field, Photo, Row, Screen, SearchInput, Sheet, money } from "./ui";

import { ClothingEnrichment } from "@/components/vision/ClothingEnrichment";
import { SourceCapture, type CapturePage } from "@/components/vision/SourceCapture";
import {TRANSPORT_FIELDS,transportProposal,mergeTransport} from '@/lib/smart-capture/invoice-review';
import dynamic from 'next/dynamic';
const ItemCapture = dynamic(() => import('./ItemCapture').then(m => m.ItemCapture), {loading: () => <p role="status">Opening item…</p>});
import { OperationFlow } from "./OperationFlow";
import { PurchaseInvoiceScreen } from "./PurchaseInvoiceScreen";
import { PurchaseEntry } from './purchase-entry/PurchaseEntry';
import {DuplicatePurchase,type DuplicateInvoice} from './purchase-entry/DuplicatePurchase';
import { SentToCheck } from './purchase-entry/SentToCheck';
import { sentToCheck } from '@/lib/threadflo/purchase-to-check';
import { PURCHASE_RETURN_VISIBLE } from '@/lib/threadflo/purchase-entry';
import { purchaseDraftId } from '@/lib/threadflo/purchase-drafts';
import { storePurchaseSource, normalizeSupplierName } from '@/lib/threadflo/purchase-source';
import { serverPurchaseSourceEnabled, useServerPurchaseSource } from '@/lib/threadflo/purchase-source-server';
import { fieldLabel } from "@/lib/threadflo/steps";
import { locationName } from "@/lib/threadflo/branch";
import { matchPurchaseLine } from "@/lib/intelligence/match";
import { prepareUploadFile, readJsonResponse } from "@/lib/threadflo/upload-file";
import { draftSyncMessage, syncDraft, writeLocalDraft } from "@/lib/threadflo/draft-sync";
import { purchasePhotos } from '@/lib/threadflo/purchase-photo-outbox';
import { validPurchaseBranch } from '@/lib/threadflo/purchase-branch';
import { hasPurchaseContent } from '@/lib/threadflo/purchase-journey';
import { useRecordFallback } from '@/lib/threadflo/record-fallback';

type SheetState = "products" | "scan" | "source" | "share" | "discard" | "newParty" | "editBlocked" | {line:number} | {setup:number} | {photo:number;step:"camera"|"analyzing"|"review"} | null;
function reconciledOverallDiscount(result:ReturnType<typeof normalizeIndianInvoicePayload>){
 const reported=number(result.discount_total);if(!reported||result.total==null)return reported;
 const goods=result.line_items.filter(line=>!line.is_freight).reduce((sum,line)=>sum+number(line.quantity)*number(line.rate)*(1-number(line.discount_percent)/100),0);
 const lineTax=result.line_items.filter(line=>!line.is_freight).reduce((sum,line)=>{const taxable=number(line.quantity)*number(line.rate)*(1-number(line.discount_percent)/100);return sum+taxable*number(line.gst_rate)/100;},0);
 const effectiveRate=goods>0?lineTax/goods:0,freight=number(result.freight_amount),source=Math.round(number(result.total));
 const withoutOverall=Math.round((goods+freight)*(1+effectiveRate));
 const withOverall=Math.round((goods+freight-reported)*(1+effectiveRate));
 return Math.abs(withOverall-source)+1<Math.abs(withoutOverall-source)?reported:0;
}
export function VoucherForm({formKey,recordId,voice=false}:{formKey?:VoucherKey;recordId?:string;voice?:boolean}) {
 const live=useOSStore(),auth=useAuth(),access=useOSAccess(),router=useRouter(),query=useSearchParams();
 // Records outside the device's working set are read from the server and laid over the store.
 const liveDocuments=useMemo(()=>recordDocuments(live),[live]);
 const record=useRecordFallback(live,recordId,!recordId||liveDocuments.some(d=>d.recordId===recordId||d.id===recordId));
 const s=record.store;
 // Purchase Entry reads business data only through this source. New and draft
 // purchases can use the bounded server source (per-device switch); records keep the store.
 const [serverSource]=useState(()=>formKey==='pe'&&!recordId&&serverPurchaseSourceEnabled());
 const storeSrc=useMemo(()=>storePurchaseSource(s),[s]),serverSrc=useServerPurchaseSource(serverSource);
 const src=serverSource?serverSrc:storeSrc;
 const documents=useMemo(()=>s===live?liveDocuments:recordDocuments(s),[s,live,liveDocuments]);
 const [doc,setDoc]=useState<VoucherDocument|null>(null),[saved,setSaved]=useState(false),[tab,setTab]=useState(0),[sheet,setSheet]=useState<SheetState>(null),[search,setSearch]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[toast,setToast]=useState(""),[newName,setNewName]=useState(""),[masters,setMasters]=useState<Record<string,DurableMaster>>({});
 const [pendingCapture,setPendingCapture]=useState<Record<string,unknown>|null>(null);
 const [duplicateInvoices,setDuplicateInvoices]=useState<DuplicateInvoice[]>([]);
 const [captureBusy,setCaptureBusy]=useState(false);
 const files=useRef<HTMLInputElement>(null),lineTarget=useRef<number|null>(null),mounted=useRef(false),saving=useRef(false),keepDraft=useRef(true),edited=useRef(false),localSavedAt=useRef(0);
 const close=useCallback(()=>{if(captureBusy){setToast('Finish or discard the unsaved capture before leaving.');return;}setSheet(null);setSearch("")},[captureBusy]);
 const [saveStatus,setSaveStatus]=useState("Not saved");
 const [draftReady,setDraftReady]=useState(false),[draftError,setDraftError]=useState(""),[localExit,setLocalExit]=useState(false),[syncAttempt,setSyncAttempt]=useState(0);
 const [restoreError,setRestoreError]=useState(''),[restoreAttempt,setRestoreAttempt]=useState(0);
 const latestDraftAt=useRef(0);
 const remoteDraftChecked=useRef(false);
 const saveQueue=useRef<Promise<unknown>>(Promise.resolve());
 const photoDraft=useRef(doc);photoDraft.current=doc;
 async function ensurePhotoDraftSaved(){
  const save=saveQueue.current.catch(()=>undefined).then(async()=>{
   const current=photoDraft.current;
   if(!current)throw Error('Purchase draft is unavailable. The photo is retained on this device.');
   if(current.confirmed)return;
   const payload={savedAt:Math.max(Date.now(),localSavedAt.current+1),doc:stripTransientPhotos(current,src.businessId)};
   localSavedAt.current=payload.savedAt;latestDraftAt.current=payload.savedAt;
   writeLocalDraft(localStorage,draftKey,payload);
   await syncDraft(draftKey,src.businessId,payload);
  });
  saveQueue.current=save;await save;
 }
 const purchaseId=formKey==='pe'&&!recordId?purchaseDraftId(query.get('draft')):null;
 // The owner or a manager checking a purchase works on its author's saved copy, never on a second one.
 const by=purchaseId?query.get('by'):null,author=by===(auth.user?.id||src.userId)?null:by;
 const draftKey=`threadflo:draft:v1:${src.businessId}:${author||auth.user?.id||src.userId}:${src.activeEntityId}:${recordId?`record:${recordId}`:purchaseId?`pe:${purchaseId}`:formKey}`;
 useLayoutEffect(()=>{
  if(mounted.current||recordId||!formKey||!src.ready)return;
  if(formKey==='pe'&&!src.isSyntheticDemo&&(!validPurchaseBranch(src.activeEntityId)||!src.entities.some(e=>e.id===src.activeEntityId)))return;
  mounted.current=true;
  let next=newVoucher({companyEntities:src.entities,locations:src.locations,activeEntityId:src.activeEntityId,activeUser:{id:src.userId}},formKey);
  if(purchaseId)next.id=purchaseId;
  if(!src.ready){next.h.godown="";next.h.from="";next.h.buyer_gstin="";}
  try{const chosen=chooseDraft(parseDraft(localStorage.getItem(draftKey)||sessionStorage.getItem(draftKey)),null);if(chosen&&(!purchaseId||chosen.doc.id===purchaseId)){next=chosen.doc;localSavedAt.current=chosen.savedAt||0;}}catch{/* A bad local draft must not block the blank form. */}
  const party=query.get("party");if(party)next.h.party=party;
  const source=query.get("source");if(source&&!next.sourceUrl){next.source=source;next.h.source_method=source==="photo"?"Take photo":"Add photo";if(formKey!=="pe")setSheet("source");}
  if(formKey==='pe'&&source==='manual'&&!localSavedAt.current){next.h.purchase_manual_entry=true;if(!next.h.party)next.h.purchase_supplier_state='new';}
  setDoc(next);
  const businessId=src.businessId;
  void (async()=>{
   let remote: { savedAt?: number; doc?: VoucherDocument } | null = null;
   try {
    void fetch("/api/visual-decomposition/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessId }) }).catch(()=>undefined);
    // Catalogue failure must not prevent restoring a cloud draft.
    void fetch("/api/visual-decomposition/catalog",{signal:AbortSignal.timeout(10000)}).then(async response=>{if(response.ok){const body=await response.json() as {masters?:DurableMaster[]};setMasters(Object.fromEntries((body.masters||[]).map(item=>[item.productId,item])));}}).catch(()=>undefined);
    // A cold route or slow connection must not turn a durable saved purchase
    // into a blank form. Keep restoration bounded, with explicit safe retry.
    const draftResponse = await fetch(`/api/visual-decomposition/draft?key=${encodeURIComponent(draftKey)}`,{signal:AbortSignal.timeout(30000)});
    if (draftResponse.ok) {const body=await draftResponse.json();if(body.discarded){keepDraft.current=false;localStorage.removeItem(draftKey);sessionStorage.removeItem(draftKey);router.replace('/purchase');return;}remote=body;remoteDraftChecked.current=true;}
    else if(author&&[403,404,409].includes(draftResponse.status)){const body=await draftResponse.json().catch(()=>null);localStorage.removeItem(draftKey);setRestoreError(body?.error||'This purchase is no longer waiting to be checked.');setDraftReady(true);return;}
   } catch { /* The form is already open. */ }
   if(formKey==='pe'&&purchaseId&&!source&&!localSavedAt.current&&!remote?.doc&&!edited.current){setRestoreError('Could not open this saved purchase. Retry without clearing browser data.');setDraftReady(true);return;}
   setRestoreError('');setDraftReady(true);
   if(edited.current||!keepDraft.current||!remote?.doc?.lines)return;
   if(purchaseId&&remote.doc.id!==purchaseId)return;
   const chosen=chooseDraft({savedAt:localSavedAt.current,doc:next},{savedAt:remote.savedAt||0,doc:remote.doc});
   if(chosen&&chosen.savedAt!==localSavedAt.current){localSavedAt.current=chosen.savedAt;setDoc(chosen.doc);}
  })();
 },[formKey,recordId,draftKey,query,src,restoreAttempt]);
 useEffect(()=>{
  if(!recordId||!s.operationalHydrated||mounted.current)return;
  const found=documents.find(d=>d.recordId===recordId||d.id===recordId);
  if(!found)return;
  let restored=found;
  if(!found.confirmed){try{const local=parseDraft(localStorage.getItem(draftKey));if(local?.doc?.recordId===recordId)restored=local.doc;}catch{/* Retain the durable receipt if local storage is unavailable. */}}
  setDoc(restored);mounted.current=true;
  if(!found.confirmed)void fetch(`/api/visual-decomposition/draft?key=${encodeURIComponent(draftKey)}`,{signal:AbortSignal.timeout(10000)}).then(r=>{if(r.ok){remoteDraftChecked.current=true;return r.json();}return null;}).then(remote=>{
   if(edited.current||!keepDraft.current||remote?.doc?.recordId!==recordId)return;
   const local=parseDraft(localStorage.getItem(draftKey));const chosen=chooseDraft(local,remote);
   if(chosen?.doc?.recordId===recordId){localSavedAt.current=chosen.savedAt;setDoc(chosen.doc);}
  }).catch(()=>undefined).finally(()=>setDraftReady(true));
  else setDraftReady(true);
 },[recordId,s,documents,draftKey]);
 useEffect(()=>{
  if(recordId||!src.ready)return;
  const entity=src.entities.find(e=>e.id===src.activeEntityId);
  const location=src.locations.find(l=>l.company_entity_id===src.activeEntityId&&l.id===entity?.default_godown_id)||src.locations.find(l=>l.company_entity_id===src.activeEntityId);
  if(!location&&!entity)return;
  setDoc(current=>{
   if(!current||current.confirmed||current.h.godown)return current;
   return {...current,h:{...current.h,godown:location?.id||"",from:current.h.from||location?.id||"",buyer_gstin:current.h.buyer_gstin||entity?.gstin||""}};
  });
 },[recordId,src.ready,src.activeEntityId,src.locations,src.entities]);
 useEffect(()=>{
  if(recordId||!s.operationalHydrated)return;
  const orig=query.get("against");if(!orig)return;
  const found=documents.find(d=>d.id===orig||d.recordId===orig);if(!found)return;
  setDoc(current=>{if(!current||current.confirmed||current.h.orig)return current;return seedOriginal(s,current,found);});
 },[recordId,s.operationalHydrated,query,s,documents]);
 const sent=Boolean(doc&&!author&&!doc.confirmed&&doc.h.purchase_stage!=='received'&&sentToCheck(doc));
 useEffect(()=>{
  if(!doc||restoreError||doc.confirmed||sent||!keepDraft.current||(!draftReady&&!edited.current))return;
  if(doc.form==='pe'&&!localSavedAt.current&&!hasPurchaseContent(doc)){setSaveStatus('Not saved');return;}
  if(!remoteDraftChecked.current&&!edited.current&&syncAttempt===0){setSaveStatus(localSavedAt.current?"On device":"Not saved");setDraftError("Could not check cloud drafts. Your existing local copy is unchanged. Retry cloud save when available.");return;}
  let cancelled=false;setSaveStatus("Saving…");
  const payload={savedAt:!edited.current&&localSavedAt.current>0?localSavedAt.current:Math.max(Date.now(),localSavedAt.current+1),doc:stripTransientPhotos(doc,src.businessId)};
  localSavedAt.current=payload.savedAt;latestDraftAt.current=payload.savedAt;
  let local=false;try{local=writeLocalDraft(localStorage,draftKey,payload);}catch{/* Browser storage can be disabled. */}
  if(!draftReady){setSaveStatus(local?"On device":"Saving…");return;}
  const timer=setTimeout(()=>{
   saveQueue.current=saveQueue.current.catch(()=>undefined).then(async()=>{
    if(cancelled||!keepDraft.current||latestDraftAt.current!==payload.savedAt||(doc.form==='pe'&&saving.current))return;
    try{await syncDraft(draftKey,src.businessId,payload);if(!cancelled){setSaveStatus("Saved");setDraftError("");}}
    catch(e){if(!cancelled){setSaveStatus(local?"On device":"Save failed");setDraftError(`${local?"Saved on this device only. ":"Not saved yet. "}${draftSyncMessage(e)}`);}}
   });
  },400);
  return()=>{cancelled=true;clearTimeout(timer)};
 },[doc,draftKey,src.businessId,draftReady,syncAttempt,restoreError,sent]);
 useEffect(()=>{
  const retry=()=>setSyncAttempt(value=>value+1);
  window.addEventListener("online",retry);
  return()=>window.removeEventListener("online",retry);
 },[]);
 useEffect(()=>{
  if(!doc||doc.form!=="pe"||!src.ready)return;
  let cancelled=false;
  void fetch(`/api/purchase-invoices/lifecycle?id=${encodeURIComponent(String(doc.h.purchase_draft_id||doc.id))}`).then(r=>r.ok?r.json():null).then(result=>{
    if(cancelled||!result?.document)return;
    setDoc(current=>{
      if(!current)return current;
      // Never overwrite edits to an already-restored receipt with the receive snapshot.
      if(current.h.purchase_stage===result.stage&&Number(result.document.h.receipt_revision||0)<=Number(current.h.receipt_revision||0))return current;
      return result.document;
    });
  }).catch(()=>undefined);
  return()=>{cancelled=true};
 },[doc?.id,src.ready]);
 useEffect(()=>{const discarded=(e:Event)=>{if((e as CustomEvent).detail?.key===draftKey)keepDraft.current=false;};window.addEventListener('purchase-draft-discarded',discarded);return()=>window.removeEventListener('purchase-draft-discarded',discarded);},[draftKey]);
 useEffect(()=>{if(!doc||doc.confirmed||!doc.lines.length)return;const guard=(e:BeforeUnloadEvent)=>{if(keepDraft.current)e.preventDefault();};window.addEventListener("beforeunload",guard);return()=>window.removeEventListener("beforeunload",guard)},[doc]);
 useEffect(()=>{if(!doc||doc.confirmed)return;const actions=doc.lines.flatMap((line,index)=>{const action=legacyPhotoAction(typeof line.photo==="string"?line.photo:undefined);return action?[{index,action,productId:line.pid||"",draftLineId:line.id}]:[];});if(!actions.length)return;let cancel=false;void(async()=>{for(const item of actions){const response=await fetch("/api/visual-decomposition/photos/reconcile",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...item.action,productId:item.productId,draftLineId:item.draftLineId})});const saved=await response.json().catch(()=>null);if(cancel||!response.ok||!saved?.url)continue;setDoc(current=>{if(!current?.lines[item.index])return current;const lines=current.lines.slice();const line=lines[item.index];lines[item.index]={...line,photo:saved.url,visualImageId:saved.imageId,visualSha:saved.sha256,visualUploadStatus:"stored",visualJobId:saved.jobId||line.visualJobId,visualReused:saved.jobId?true:line.visualReused};return {...current,lines};});}})();return()=>{cancel=true;};},[doc?.id]);
 useEffect(()=>{if(!toast)return;const id=setTimeout(()=>setToast(""),3500);return()=>clearTimeout(id)},[toast]);
 // Voice entry (docs/voice-entry.md): the listening strip on the purchase form. It shows when the purchase was opened from
 // the mic, or is a draft that was spoken before. After each pause, everything said so far is read and put into the draft.
 const speaking=voice&&formKey==='pe'&&!recordId&&Boolean(doc)&&draftReady&&!restoreError&&!doc?.confirmed&&doc?.h.purchase_stage!=='received'&&(query.get('voice')==='1'||doc?.h.purchase_voice_entry===true);
 const supplierHeard=useRef<{name:string;found:{id:string;name:string}[]}>({name:'',found:[]});
 async function fillFromVoice(words:string){
  const response=await fetch('/api/voice/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({form:'pe',words,draft:purchaseId||crypto.randomUUID()}),signal:AbortSignal.timeout(45000)});
  const body=await response.json().catch(()=>null) as {heard?:Heard;error?:string}|null;
  if(!response.ok||!body?.heard)throw new Error(body?.error||'Could not fill the form just now. Your words are kept; pause and speak again.');
  const heard=body.heard,name=normalizeSupplierName(String(heard.party_name||''));
  // Look the supplier up before the edit below, which must stay synchronous. The same name is not looked up twice.
  if(name!==supplierHeard.current.name)supplierHeard.current={name,found:name?(await src.suppliersByName(name)).map(row=>({id:row.id,name:row.name})):[]};
  let did={fields:0,added:0,changed:0,removed:0};
  update(d=>{
   did=fillPurchase(d,heard,{suppliers:supplierHeard.current.found,line:item=>({id:crypto.randomUUID(),pid:"",code:"",name:item.description,needsSetup:true,supplierCode:"",qty:item.quantity??0,unit:item.unit||"pcs",rate:item.rate??0,disc:0,hsn:"",ocrUnresolved:item.quantity===null||item.rate===null||item.unclear})});
   d.h.purchase_voice_entry=true;d.h.voice_words=words.slice(0,2000);
   if(did.added)src.mapItems(d);
  });
  return fillSummary(did);
 }
 const salesVisit=s.saleEntries.find(entry=>entry.id===recordId)?.sales_visit_id;
 if(salesVisit)return <Screen title="Sale" back="/sales" detail><p>This sale uses the saved Sales workspace.</p><Link className="tf-button tf-primary" href={`/sales/record-sale?visit=${salesVisit}`}>Open sale, payments and handover</Link></Screen>;
 // A cloud-only saved draft is not a new blank purchase. Do not mount matching,
 // capture, autosave children or editable empty fields before it is restored.
 // Local drafts and explicitly new capture/manual entries remain instant.
 if(restoreError)return <Screen title="Purchase unavailable" back="/purchase" detail><p role="alert">{restoreError}</p><Button variant="primary" onClick={()=>{mounted.current=false;setDraftReady(false);setRestoreError('');setRestoreAttempt(value=>value+1);}}>Retry opening purchase</Button></Screen>;
 if(formKey==='pe'&&!recordId&&purchaseId&&!query.get('source')&&!localSavedAt.current&&!draftReady&&!edited.current)return <Screen title="Purchase" back="/purchase" detail><p role="status">Opening saved purchase…</p></Screen>;
 if(!doc&&s.operationalLoadError)return <Screen title="Records unavailable" back="/" detail><Empty title="Could not load records">{s.operationalLoadError}</Empty><Button onClick={s.retryOperationalLoad}>Retry loading</Button></Screen>;
 if(!doc&&formKey==='pe'&&src.ready&&src.branchesLoaded&&!src.isSyntheticDemo&&(!validPurchaseBranch(src.activeEntityId)||!src.entities.some(e=>e.id===src.activeEntityId)))return <Screen title="Select purchase branch" back="/purchase" detail><p>Choose a branch before starting this purchase.</p><select aria-label="Purchase branch" value="" onChange={e=>src.setActiveEntityId(e.target.value)}><option value="">Choose branch</option>{src.entities.filter(e=>validPurchaseBranch(e.id)).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select><Button onClick={src.retry}>Reload branches</Button></Screen>;
 if(!doc)return <Screen title={recordId?"Record":"Loading…"} back="/" detail><Empty title={recordId?(!s.operationalHydrated||record.state==="loading"?"Finding record…":record.state==="error"?"Couldn’t load this record":"Record not found"):"Opening form…"}>{recordId&&s.operationalHydrated&&record.state==="error"?<>Check the connection and try again. <button type="button" className="tf-link" onClick={record.retry}>Try again</button></>:recordId&&s.operationalHydrated&&record.state!=="loading"?"This record is unavailable in the current branch. Check the link or switch branches.":null}</Empty></Screen>;
 const f=F[doc.form],ro=Boolean(doc.confirmed),tabName=f.tabs[tab],inter=isInterstate(s,doc),totals=calculate(doc,inter),party=s.parties.find(p=>p.id===doc.h.party);
 const allowed=getOperationalForm(FORM_KEYS[doc.form]).allowed_functions.some(k=>access.functionAccess.includes(k));
 if(!allowed)return <Screen title={f.name} back="/" detail><Alert title="This form is not available for your role" tone="watch">Your permissions control the forms and records you can open.</Alert></Screen>;
 if(sent)return <SentToCheck doc={doc} busy={busy} error={error} onTakeBack={()=>void takeBack()} onClose={()=>router.push('/purchase')}/>;
 const defaultBack=doc.form==="pe"||doc.form==="pr"?"/purchase":doc.form==="si"||doc.form==="sr"?"/sales":"/production";
 const returnContext=query.get('return')||'';
 const back=/^(?:\/more(?:\/[a-zA-Z0-9_/-]*)?|\/sales\/history)(?:\?[^#]*)?$/.test(returnContext)?returnContext:defaultBack;
 const update=(fn:(d:VoucherDocument)=>void)=>setDoc(current=>{if(!current||current.confirmed||saving.current)return current;edited.current=true;const copy=structuredClone(current);fn(copy);return copy});
 // Only an acknowledged, same-purchase receiving response may refresh a locked record.
 const receiveSaved=(received:VoucherDocument)=>setDoc(current=>{if(!current||!current.recordId||received.recordId!==current.recordId||(received.id!==current.id&&current.id!==current.recordId)||received.form!=='pe'||Number(received.h.receipt_revision||0)<Number(current.h.receipt_revision||0))return current;return received;});
 const setH=(key:string,value:string|boolean)=>update(d=>{if(d.conf[key]==="w"&&d.h[key]!==value)d.history.unshift({title:`${FD[key]?.[0]||key}: ${d.h[key]} → ${value}`,detail:`Corrected our read · ${s.activeUser.name}`});d.h[key]=value;if(d.conf[key])d.conf[key]="u";d.reviewHolds=(d.reviewHolds||[]).filter(hold=>hold.field!==key&&!hold.field.endsWith(`.${key}`));if(key==="party"){const p=s.parties.find(p=>p.id===value);d.h.mobile=p?.phone||"";d.h.supplier_gstin=p?.gstin||"";}});
 const setLine=(index:number,key:string,value:string|boolean)=>update(d=>{d.lines[index][key]=value;if(key==="qty"||key==="rate")delete d.lines[index].ocrUnresolved;d.reviewHolds=(d.reviewHolds||[]).filter(hold=>!hold.field.startsWith(`items.${index}`));});
 const blockers=validateVoucher(doc);
 if(["ji","gt","si"].includes(doc.form)){for(const line of doc.lines){const available=s.inventoryUnits.filter(unit=>unit.product_id===line.pid&&unit.location_id===(doc.form==="gt"?doc.h.from:doc.h.godown)&&unit.status==="in_stock").reduce((sum,unit)=>sum+unit.quantity,0);if(number(line.qty)>available)blockers.push(`${line.name}: only ${available} available at this location`);}}
 if(doc.lines.some(line=>line.ocrUnresolved))blockers.push("A quantity or rate was not read. Enter it before confirming.");
 const warnings=Array.from(new Set([
  ...(doc.sourceTotal!==undefined&&Math.abs(doc.sourceTotal-totals.net)>1?[`Totals are ${money(Math.abs(doc.sourceTotal-totals.net))} apart. Check the invoice and charges.`]:[]),
  ...(doc.reviewHolds||[]).map(hold=>hold.message),
 ]));
 const originals=f.from?documents.filter(d=>d.form===f.from):[];
 const options=(source?:string)=>{
  if(source==="party")return s.parties.filter(p=>f.pt==="supplier"?["supplier","manufacturer"].includes(p.party_type):f.pt==="customer"?p.party_type==="customer":["karigar","tailor","dyer","finisher","embroiderer","jobber","external_workshop"].includes(p.party_type)).map(p=>({value:p.id,label:p.name}));
  if(source==="orig")return originals.map(d=>({value:d.id,label:`${d.h.vchr} · ${s.parties.find(p=>p.id===d.h.party)?.name||""}`}));
  if(source==="godowns")return s.locations.filter(l=>l.company_entity_id===s.activeEntityId).map(l=>({value:l.id,label:locationName(s,l.id)}));
  if(source==="staff")return s.users.map(u=>({value:u.id,label:u.name}));
  return (SRC[source||""]||[]).map(v=>({value:v,label:v}));
 };
 const renderField=(key:string)=>{const def=FD[key];if(!def)return null;const [baseLabel,type,source]=def;const label=fieldLabel(doc.form,key,baseLabel);let value=doc.h[key];if(key==="party_ro")value=party?.name||"Choose original record";if(key==="pos")value=party?.location?`${party.location} · ${inter?"IGST":"CGST + SGST"}`:(inter?"IGST":"CGST + SGST");if(key==="balance")value=money(totals.balance);if(ro&&type==="select")value=options(source).find(o=>o.value===String(value))?.label||value;
 return <Field key={key} label={label} value={value} type={type==="num"?"number":type} readOnly={ro||type==="ro"} confidence={doc.conf[key]} options={!ro&&type==="select"?options(source):undefined} onChange={v=>{if(key==="orig"){const orig=originals.find(o=>o.id===v);if(orig)setDoc(seedOriginal(s,doc,orig));}else setH(key,v)}}/>;};
 const photoOf=(pid:string)=>masters[pid]?.url||productPhoto(s,pid);
 const withMaster=(line:VoucherLine,product?:{id:string;category?:string|null})=>{if(!product)return line;const master=masters[product.id];if(master)return Object.assign(line,masterPatch(master,product.category,src.itemMasterFabric(line.itemMasterId)));if(line.photo)Object.assign(line,rememberedVisual(product.id,String(line.photo))||{visualOrigin:"master"});return line;};
 const clearDraft=()=>{keepDraft.current=false;try{localStorage.removeItem(draftKey);sessionStorage.removeItem(draftKey);}catch{/* A completed transaction must not be reported as failed when storage is unavailable. */}
  // Retain the private source relationship until outstanding photo attachment
  // finishes. Never delete originals or pending device files on transaction post.
  const scope=`${src.businessId}:${auth.user?.id||src.userId}:${doc.h.company_entity_id}:${doc.id}`;
  void purchasePhotos(scope).then(rows=>{if(!rows.some(row=>row.status!=='stored'))return fetch(`/api/visual-decomposition/draft?key=${encodeURIComponent(draftKey)}`,{method:'DELETE'});}).catch(()=>undefined);
 };
 const saveDraftAndExit=(step:number)=>{const draft={...doc,h:{...doc.h,workflow_step:step}};const payload={savedAt:Date.now(),doc:stripTransientPhotos(draft,src.businessId)};try{localStorage.setItem(draftKey,JSON.stringify(payload));sessionStorage.removeItem(draftKey);}catch{setError("Could not save this draft on this device. Stay on this screen and try again.");return;}localSavedAt.current=payload.savedAt;void fetch("/api/visual-decomposition/draft",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:draftKey,businessId:src.businessId,...payload})}).catch(()=>undefined);router.push("/");};
 async function closeInvoice(){
  if(!doc||saving.current)return;
  if(doc.confirmed){router.push(back);return;}
  if(!localSavedAt.current&&(doc.form==='pe'?!hasPurchaseContent(doc):!edited.current&&!remoteDraftChecked.current)){keepDraft.current=false;router.push("/purchase");return;}
  const payload={savedAt:!edited.current&&localSavedAt.current>0?localSavedAt.current:Math.max(Date.now(),localSavedAt.current+1),doc:stripTransientPhotos(doc,src.businessId)};
  localSavedAt.current=payload.savedAt;latestDraftAt.current=payload.savedAt;
  let local=false;try{local=writeLocalDraft(localStorage,draftKey,payload);}catch{/* Still try the cloud when device storage is full. */}
  if(local){
   // The device draft and photo outbox are durable. Navigation must not wait
   // for cloud latency; failed sync leaves this local draft available to resume.
   keepDraft.current=false;
   void saveQueue.current.catch(()=>undefined).then(()=>syncDraft(draftKey,src.businessId,payload)).catch(()=>undefined);
   router.push("/purchase");return;
  }
  saving.current=true;setBusy(true);setLocalExit(false);keepDraft.current=false;
  try{await syncDraft(draftKey,src.businessId,payload);setDraftError("");router.push("/purchase");}
  catch(e){keepDraft.current=true;setSaveStatus(local?"On device":"Save failed");setDraftError(`${local?"Saved on this device only. ":"Neither device nor cloud save succeeded. Keep this screen open. "}${draftSyncMessage(e)}`);setLocalExit(local);}
  finally{saving.current=false;setBusy(false);}
 }
 function leaveWithLocalDraft(){
  // Re-save the current document; never exit based only on an earlier successful write.
  const payload={savedAt:Math.max(Date.now(),localSavedAt.current+1),doc:stripTransientPhotos(doc!,src.businessId)};
  let stored=false;try{stored=writeLocalDraft(localStorage,draftKey,payload);}catch{/* Do not discard unsaved changes. */}
  if(!stored){setLocalExit(false);setDraftError("Could not keep the current draft on this device. Stay here and retry cloud save.");return;}
  keepDraft.current=false;router.push("/purchase");
 }
 async function transitionInvoice(action:"receive"|"post"){
  if(!doc||saving.current)return;saving.current=true;setBusy(true);setError("");
  try{
    await saveQueue.current.catch(()=>undefined);
    const response=await fetch("/api/purchase-invoices/lifecycle",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,document:{...stripTransientPhotos(doc,src.businessId),h:{...doc.h,company_entity_id:doc.h.company_entity_id||src.activeEntityId,prepared_by:doc.h.prepared_by||src.userName}}})});
    const result=await response.json();if(!response.ok||!result.document)throw Error(result.error||"Could not save invoice");
    setDoc(result.document);if(result.stage==="posted"){keepDraft.current=false;await saveQueue.current.catch(()=>undefined);clearDraft();}
    src.afterCommit();setToast(result.stage==="posted"?"Posted to accounts":"Stock received · accounts pending");
  }catch(e){setError(e instanceof Error?e.message:"Could not save. Your draft is retained.");}
  finally{saving.current=false;setBusy(false);}
 }
 /** The posted purchase for this draft, null when nothing is posted, 'unknown' when it cannot be read. */
 async function postedPurchase(draftId:string):Promise<VoucherDocument|null|'unknown'>{
  try{
   await new Promise(resolve=>setTimeout(resolve,1200));
   const response=await fetch(`/api/purchase-invoices/lifecycle?id=${encodeURIComponent(draftId)}`,{cache:'no-store'});
   if(response.status===404)return null;
   if(!response.ok)return 'unknown';
   const body=await response.json() as {document?:VoucherDocument;stage?:string};
   return body.stage==='posted'&&body.document?body.document:null;
  }catch{return 'unknown';}
 }
 async function sharePostInvoice():Promise<VoucherDocument|null>{
  if(!doc||saving.current)return null;
  if(doc.confirmed)return doc;
  saving.current=true;setBusy(true);setError('');
  try{
   // Finish an in-flight draft save before posting updates its source snapshot.
   // Queued Purchase autosaves stay paused under the same posting lock.
   await saveQueue.current.catch(()=>undefined);
   // Item photos are matched to the author's saved copy, so save it as it was checked.
   if(author)await ensurePhotoDraftSaved();
   // Persist the same identity before any business write; unknown outcomes are
   // reconciled by lifecycle on reopen and by the transactional RPC on retry.
   const outgoing=stripTransientPhotos(doc,src.businessId);
   if(Number(outgoing.h.item_identity_version)===2)Object.assign(outgoing.h,{prepared_by:src.userName,received_at_name:src.locationName(String(outgoing.h.godown||''))});
   writeLocalDraft(localStorage,draftKey,{savedAt:Date.now(),doc:outgoing});
   let response:Response|null=null,result:Record<string,unknown>={};
   try{response=await fetch('/api/purchase-invoices/share-post',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({document:outgoing})});result=await readJsonResponse(response);}catch{response=null;}
   if(response&&!response.ok&&Array.isArray(result.duplicates)&&result.duplicates.length){setDuplicateInvoices(result.duplicates as DuplicateInvoice[]);return null;}
   // No usable answer: read the saved purchase before telling staff anything.
   let recovered=false;
   if(!response||response.status>=500||(response.ok&&!result.document)){
    const saved=await postedPurchase(String(outgoing.h.purchase_draft_id||outgoing.id));
    if(saved==='unknown'){setError('Connection lost. We could not check whether this purchase was recorded. Press Confirm purchase again: if it was already recorded, the same purchase opens and nothing is added.');return null;}
    if(!saved){setError('Not recorded. Nothing from this attempt was saved and your draft is kept. Press Confirm purchase to record it.');return null;}
    result={document:saved};recovered=true;
   }else if(!response.ok||!result.document)throw Error(typeof result.error==='string'?result.error:'Could not confirm posting. Your draft is retained.');
   const posted=result.document as VoucherDocument;
   if(recovered)setToast('Already recorded before the connection dropped. Nothing was added twice.');
   setDoc(posted);keepDraft.current=false;clearDraft();
   // Keep a local recovery pointer until the user leaves, including after a
   // share-sheet/browser restart. It is never treated as another new purchase.
   try{localStorage.setItem(draftKey,JSON.stringify({savedAt:Date.now(),doc:posted}));}catch{/* The server record is already posted; local cache failure must not imply it failed. */}
   src.afterCommit();return posted;
  }catch(e){setError(`${e instanceof Error?e.message:'Posting response unavailable.'} Retry with this same purchase; do not start another.`);return null;}
  finally{saving.current=false;setBusy(false);}
 }
 async function toCheck(send:boolean){
  const response=await fetch('/api/purchase-invoices/to-check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({draft:doc!.id,send}),signal:AbortSignal.timeout(20000)}).catch(()=>{throw Error('Connection lost. Your draft is kept. Try again.');});
  const result=await readJsonResponse(response);if(!response.ok)throw Error(typeof result.error==='string'?result.error:'Could not reach Threadflo. Your draft is kept. Try again.');
 }
 /** Purchase staff finish here: the owner or a manager checks the same draft and saves it. */
 async function sendToCheck(){
  if(!doc||saving.current)return;saving.current=true;setBusy(true);setError('');
  try{
   // The person checking sees the photos from the cloud, not from this phone.
   const photos=(await purchasePhotos(`${src.businessId}:${auth.user?.id||src.userId}:${doc.h.company_entity_id}:${doc.id}`)).filter(row=>row.target.mode==='product'&&!row.productPhoto?.attached&&doc.lines.some(line=>line.id===row.lineId));
   if(photos.length)throw Error(photos.some(row=>row.status==='failed')?'An item photo did not upload. Go back, take it again, then send.':'An item photo is still uploading. Wait a moment, then send.');
   try{await ensurePhotoDraftSaved();await toCheck(true);}
   catch(e){
    // The answer can be lost after the purchase was sent: ask before telling staff it was not.
    const saved=await fetch(`/api/visual-decomposition/draft?key=${encodeURIComponent(draftKey)}`,{cache:'no-store'}).then(response=>response.ok?response.json():null).catch(()=>null);
    if(!sentToCheck(saved?.doc))throw e;
   }
   // The author's copy is now in the cloud only, so this phone cannot save an older one over it.
   keepDraft.current=false;try{localStorage.removeItem(draftKey);sessionStorage.removeItem(draftKey);}catch{/* The mark on the saved copy is what counts. */}
   router.push('/purchase?sent=1');
  }catch(e){setError(e instanceof Error?e.message:'Could not send it. Your draft is kept.');}
  finally{saving.current=false;setBusy(false);}
 }
 async function takeBack(){
  if(saving.current)return;saving.current=true;setBusy(true);setError('');
  try{await toCheck(false);mounted.current=false;localSavedAt.current=0;setDoc(null);setDraftReady(false);setRestoreAttempt(value=>value+1);}
  catch(e){setError(e instanceof Error?e.message:'Could not take it back. Try again.');}
  finally{saving.current=false;setBusy(false);}
 }
 const addProduct=(pid:string)=>{const p=s.products.find(item=>item.id===pid);if(!p)return;update(d=>{const existing=d.lines.find(l=>l.pid===pid);if(existing)existing.qty=number(existing.qty)+1;else d.lines.push(withMaster(productLine(s,p,d.form),p));});setToast("Item added");};
 async function capture(file:File){
  setBusy(true);setError("");close();
  try{const prepared=await prepareUploadFile(file);const upload=new FormData();upload.append("file",prepared);const ocrTask=fetch("/api/ocr",{method:"POST",body:upload,signal:AbortSignal.timeout(95000)}).then(async response=>({response,raw:await readJsonResponse(response)})).catch(error=>({error}));const uploadResponse=await fetch("/api/uploads",{method:"POST",body:upload,signal:AbortSignal.timeout(60000)});const saved=await readJsonResponse(uploadResponse);if(!uploadResponse.ok||typeof saved.url!=="string")throw new Error(typeof saved.error==="string"?saved.error:"The invoice could not be uploaded. Try again.");
   const sourceUrl=saved.url;update(d=>{d.sourceUrl=sourceUrl;d.source=prepared.type==="application/pdf"?"pdf":"photo"});
   const ocr=await ocrTask;if("error"in ocr)throw ocr.error;const {response,raw}=ocr;if(!response.ok||raw.status!=="extracted")throw new Error(typeof raw.error==="string"?raw.error:typeof raw.notes==="string"?raw.notes:"We couldn't read this invoice. Enter the details manually or try another photo.");
   applyCapturedInvoice(raw);
  }catch(e){setError(e instanceof Error?e.message:"Invoice reading failed")}finally{setBusy(false)}
 }
 async function applyCapturedInvoice(raw:Record<string,any>){
  if(!doc||doc.confirmed||doc.h.purchase_stage==="received")return;
  if(raw.document_reference&&doc.h.capture_applied_run===raw.document_reference&&!raw.accept_replacement){setPendingCapture(null);setToast('This reading has already been applied. Your edits were kept.');return;}
  if(doc.h.capture_applied_run&&raw.reread_scope!=='transport'&&!raw.accept_replacement){setPendingCapture(raw);update(d=>{d.h.pending_invoice_reading=JSON.stringify(raw);d.h.capture_applied_run=String(d.h.capture_run||raw.document_reference||'');});setToast('New reading saved. Your current items and corrections have been kept.');return;}
  if(raw.reread_scope==='transport'){
   let baseline:Record<string,unknown>={};try{baseline=JSON.parse(String(doc.h.capture_transport_baseline||'{}'));}catch{/* Missing baseline protects existing edits. */}
   const merged=mergeTransport(doc.h,baseline,transportProposal(raw),TRANSPORT_FIELDS.filter(k=>doc.conf[k]==='u'));
   update(d=>{const current=mergeTransport(d.h,baseline,transportProposal(raw),TRANSPORT_FIELDS.filter(k=>d.conf[k]==='u'));Object.assign(d.h,current.patch);d.h.capture_applied_run=String(raw.document_reference||'');Object.keys(current.patch).forEach(k=>{d.conf[k]='w';});});
   setPendingCapture(null);setToast(merged.conflicts.length?`Transport suggestions applied; ${merged.conflicts.length} manually changed fields kept.`:'Transport suggestions applied for review.');return;
  }
   const extractedInvoice=tryParseInvoice(raw.invoice_review);const result=normalizeIndianInvoicePayload(raw);
   const missingAmount = extractedInvoice ? "" : 0;
   const supplierMatches=result.gstin_supplier?await src.suppliersByGstin(result.gstin_supplier):[];const matched=supplierMatches.length===1?supplierMatches[0]:undefined;
   // Load matching data before the edits below, which must stay synchronous.
   if(matched)await src.prepareSupplier(matched.id,String(doc.h.company_entity_id||src.activeEntityId));
   const supplierName=normalizeSupplierName(String(result.supplier_name||matched?.name||''));
   const nameCandidates=!matched&&supplierName?await src.suppliersByName(supplierName):[];const overallDiscount=extractedInvoice?Math.max(0,number(extractedInvoice.totals.discount)-extractedInvoice.items.reduce((sum,l)=>sum+(l.discount_amount??number(l.quantity)*number(l.rate)*number(l.discount_percent)/100),0)):reconciledOverallDiscount(result);
   const hasIgst=Number(result.igst_total||0)>0||result.line_items.some(line=>Number(line.igst_amount||0)>0)||Boolean(extractedInvoice?.items.some(line=>Number(line.igst_percent||0)>0));
   update(d=>{d.extractedInvoice=extractedInvoice||undefined;d.h.capture_applied_run=String(raw.document_reference||'');d.h.capture_evidence=JSON.stringify(raw.source_manifest||[]);Object.assign(d.h,{supplier_email:extractedInvoice?.supplier.email||"",supplier_state:extractedInvoice?.supplier.state||"",buyer_name:extractedInvoice?.buyer?.name||"",buyer_address:extractedInvoice?.buyer?.address||"",pos:extractedInvoice?.invoice.place_of_supply||"",irn:extractedInvoice?.invoice.irn||"",remarks:extractedInvoice?.remarks||"",freight_payer:extractedInvoice?.transport?.freight_payer||"",supplier_address:result.supplier_address||"",supplier_phone:result.supplier_phone||"",payment_terms:extractedInvoice?.payment_terms||"",due_date:extractedInvoice?.invoice.due_date||"",party:matched?.id||"",supplier_name:result.supplier_name||matched?.name||"",supplier_guess:matched?"":result.supplier_name||"",bill_no:result.invoice_number||"",date:result.invoice_date||(extractedInvoice?"":d.h.date),supplier_gstin:result.gstin_supplier||"",buyer_gstin:result.gstin_buyer||d.h.buyer_gstin,transporter:result.transport??d.h.transporter??"",...Object.fromEntries(["lr_no","lr_date","vehicle","eway","parcels","weight"].filter(key=>result[key as keyof typeof result]!=null).map(key=>[key,result[key as keyof typeof result]])),agent:result.agent||"",round_off:result.round_off??"",freight_gst:raw.freight_gst??"",packing_gst:raw.packing_gst??"",other_ch_gst:raw.other_ch_gst??"",freight:result.freight_amount??missingAmount,packing:extractedInvoice?(raw.packing_amount??""):(Number(raw.packing_amount)||0),other_ch:extractedInvoice?(raw.other_charge_amount??""):(Number(raw.other_charge_amount)||0),discount_ch:extractedInvoice&&extractedInvoice.totals.discount===null?"":overallDiscount,tax_treatment:hasIgst?"igst":Number(result.cgst_total||0)>0||Number(result.sgst_total||0)>0?"cgst_sgst":"",reverse:result.reverse_charge??(extractedInvoice?"":false)});d.sourceTotal=result.total??undefined;d.reviewHolds=Array.isArray(raw.review_holds)?raw.review_holds:[];["party","bill_no","date","supplier_gstin","freight","discount_ch","transporter","lr_no","lr_date","vehicle","eway","parcels","weight"].forEach(k=>{if(d.h[k])d.conf[k]=Number(raw.confidence)>=.85?"h":"w"});
    const capturedPurchaseLines: NonNullable<VoucherDocument["capturedPurchaseLines"]> = {};
    d.lines=result.line_items.filter(l=>!l.is_freight).map(l=>{const supplierProducts=matched?src.supplierProducts(matched.id,String(d.h.company_entity_id||src.activeEntityId)):[];const matchedLine=matchPurchaseLine({supplierCode:l.supplier_code,description:l.raw_description},supplierProducts);const p=matchedLine.status==="exact"?supplierProducts.find(item=>item.id===matchedLine.product?.id):undefined;const line={...(p?src.purchaseLine(p):{id:crypto.randomUUID(),pid:"",code:l.supplier_code||"",name:l.raw_description||l.supplier_code||"New item",needsSetup:true}),sourcePage:Number((raw.line_items||[])[result.line_items.indexOf(l)]?.page_number)||undefined,name:l.raw_description||l.supplier_code||"New item",supplierCode:l.supplier_code||"",qty:l.quantity??missingAmount,unit:l.unit??(extractedInvoice?"":"pcs"),rate:l.rate??missingAmount,disc:l.discount_percent??missingAmount,hsn:l.hsn_code||"",gst:l.gst_rate??undefined,ocrUnresolved:l.quantity==null||l.rate==null};if(matchedLine.status==="confirm"&&Number(d.h.item_identity_version)!==2)line.name=`Confirm: ${l.raw_description||matchedLine.candidates[0]?.title||"possible match"}`;
     const prepared = withMaster(line, p);
     capturedPurchaseLines[prepared.id] = l;
     return prepared;
    });
    d.capturedPurchaseLines = capturedPurchaseLines;
   });setToast("Invoice read. Check the flagged fields.");
  update(d=>{
   d.h.capture_applied_run=String(d.h.capture_run||raw.document_reference||'');
   if(result.round_off!=null)d.h.round_off=result.round_off;else delete d.h.round_off;
   const candidates=nameCandidates;
   d.h.purchase_supplier_state=matched?'matched':candidates.length?'uncertain':'new';
   d.h.purchase_supplier_candidate=candidates.length===1?candidates[0].id:'';
   d.h.purchase_supplier_candidate_name=candidates.length===1?candidates[0].name:'one of the saved suppliers';
   // Never reuse old catalogue photos as proof of this new inward line.
   d.lines.forEach(l=>{delete l.photo;});src.mapItems(d);
  });
  setPendingCapture(null);close();
 }
 async function confirm(){if(!doc||doc.confirmed||saving.current||blockers.length)return;saving.current=true;setBusy(true);setError("");
  try{const id=await submitVoucher(s,doc,(lineId,id)=>update(d=>{d.posted={...d.posted,[lineId]:id}}));if(!id)throw new Error("No saved record was returned. Your draft has been kept.");const saved={...doc,id,recordId:id,confirmed:true,h:{...doc.h,company_entity_id:doc.h.company_entity_id||s.activeEntityId,vchr:doc.h.vchr==="Auto on confirmation"?id:doc.h.vchr},history:[{title:"Confirmed",detail:`${s.activeUser.name} · ${new Date().toLocaleString("en-IN")}`},...doc.history]};void fetch("/api/intelligence/invoice",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({businessId:s.businessGroup.id,documentId:doc.sourceUrl||id,lines:doc.lines.filter(line=>line.pid).map(line=>({productId:line.pid,draftId:`draft:${line.id}`,code:line.code,quantity:line.qty,rate:line.rate,description:line.name}))})});setDoc(saved);clearDraft();setTab(f.tabs.length-1);setToast(`${f.name} saved`);setSaved(true)}catch(e){setError(e instanceof Error?e.message:"Could not save. Your draft has been kept.")}finally{saving.current=false;setBusy(false)}
 }
 async function startVisualJob(index:number,imageId:string,retry=false){const job=await fetch("/api/visual-decomposition/jobs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({imageId,businessId:s.businessGroup.id,retry})}).then(response=>response.ok?response.json():null).catch(()=>null);update(d=>{if(!d.lines[index])return;d.lines[index].visualJobId=job?.id||"";d.lines[index].visualStatus=job?.id?"processing":"failed";});return job?.id||null;}
 async function acceptGarmentPhoto(file:File){const index=lineTarget.current;if(index==null||!doc)return;const line=doc.lines[index];if(!line)return;setSheet({photo:index,step:"analyzing"});try{const prepared=await prepareUploadFile(file);holdGarmentFile(line.id,prepared);const preview=URL.createObjectURL(prepared);update(d=>{Object.assign(d.lines[index],{photo:preview,visualUploadStatus:"uploading",visualOrigin:"upload"});});const upload=new FormData();upload.append("file",prepared);upload.append("businessId",s.businessGroup.id);upload.append("draftLineId",line.id);if(line.pid&&!line.needsSetup)upload.append("productId",String(line.pid));const response=await fetch("/api/visual-decomposition/photos",{method:"POST",body:upload});const saved=await readJsonResponse(response);if(!response.ok||typeof saved.url!=="string"||typeof saved.imageId!=="string")throw new Error(typeof saved.error==="string"?saved.error:"The photograph could not be saved.");const imageId=saved.imageId;const photoUrl=saved.url;const sha=typeof saved.sha256==="string"?saved.sha256:"";const fabric=s.itemMasters.find(item=>item.id===line.itemMasterId)?.fabric||"";const pending=Boolean(line.needsSetup||!line.pid);update(d=>{const current=d.lines[index];if(!current||current.id!==line.id)return;Object.assign(current,{photo:photoUrl,visualImageId:imageId,visualSha:sha,visualUploadStatus:"stored",visualOrigin:"upload",photoPending:pending,visualSaved:!pending,visualFabric:current.visualFabric||fabric||"Not identified",visualFabricOriginal:current.visualFabricOriginal||fabric,visualStatus:pending?"waiting":current.visualStatus});});if(pending)return;s.addPhotoEvidence({purpose:"product_photo",product_id:String(line.pid),media_url:photoUrl,media_type:"image",notes:"Added from purchase",uploaded_by:s.activeUser.id});const jobId=await startVisualJob(index,imageId);setMasters(current=>({...current,[String(line.pid)]:{productId:String(line.pid),imageId,url:photoUrl,sha256:sha,jobId,jobStatus:jobId?"processing":"failed",inputs:null,corrections:[]}}));}catch(e){setError(e instanceof Error?e.message:"The photograph could not be saved.");update(d=>{if(d.lines[index])d.lines[index].visualUploadStatus="failed";});}}
 async function retryVisual(index:number){const line=doc?.lines[index];if(!line)return;if(line.visualUploadStatus==="failed"){const file=heldGarmentFile(line.id);if(!file)return;lineTarget.current=index;await acceptGarmentPhoto(file);return;}if(!line.visualImageId||line.photoPending)return;await startVisualJob(index,String(line.visualImageId),true);}
 async function linkMatchedProduct(index:number,pid:string){const p=s.products.find(item=>item.id===pid);if(!p||!doc)return;const original=doc.lines[index];const master=photoOf(p.id);update(d=>{d.lines[index]={...productLine(s,p,"pe"),id:original.id,disc:original.disc,supplierCode:original.supplierCode,qty:original.qty,rate:original.rate,hsn:original.hsn,gst:original.gst,needsSetup:false};if(master)Object.assign(d.lines[index],masters[p.id]?masterPatch(masters[p.id],p.category,s.itemMasters.find(item=>item.id===d.lines[index].itemMasterId)?.fabric):rememberedVisual(p.id,master)||{photo:master,visualOrigin:"master",photoPending:false,visualStatus:""});else if(original.photo)Object.assign(d.lines[index],{photo:String(original.photo),visualImageId:original.visualImageId,visualSha:original.visualSha,visualUploadStatus:original.visualUploadStatus,visualOrigin:"upload",photoPending:false});});close();if(master)return;if(!original.visualImageId)return;await fetch("/api/visual-decomposition/photos/associate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({imageId:original.visualImageId,productId:pid,businessId:s.businessGroup.id})}).catch(()=>null);setMasters(current=>({...current,[pid]:{productId:pid,imageId:String(original.visualImageId),url:String(original.photo||""),sha256:String(original.visualSha||""),jobId:String(original.visualJobId||"")||null,jobStatus:"queued",inputs:null,corrections:[]}}));if(original.visualJobId&&(original.visualStatus==="processing"||original.visualStatus==="ready"))return;await startVisualJob(index,String(original.visualImageId));}
 const lineMeta=(l:VoucherLine)=><>{l.code}<br/>{number(doc.form==="jr"?l.received:l.qty)} {l.unit||"pcs"} × {money(number(l.rate))}{number(l.disc)?` −${l.disc}%`:""}</>;
 const lineRows=doc.form==="pe"?<div className="tf-list">{totals.lines.map((l,i)=><div key={l.id} className={`tf-row ${l.needsSetup?"tf-watch":""}`}><button type="button" className="tf-row-main" onClick={()=>setSheet(l.needsSetup?{setup:i}:{line:i})}><Photo src={l.photo}/><span className="tf-grow"><span className="tf-name" style={{display:"block"}}>{l.name}</span><span className="tf-meta" style={{display:"block"}}>{lineMeta(l)}</span></span>{l.needsSetup?<Badge tone="watch">Set up</Badge>:<span className="tf-num">{money(l.amount)}</span>}</button>{!l.photo&&!ro?<button type="button" className="tf-back" aria-label={`Photograph ${l.name}`} onClick={()=>{lineTarget.current=i;setSheet({photo:i,step:"camera"})}}><Camera/></button>:null}</div>)}</div>:<div className="tf-list">{totals.lines.map((l,i)=><Row key={l.id} title={l.name} meta={<>{l.code} · HSN {l.hsn||"—"} · {number(l.gst)}%<br/>{lineMeta(l)}</>} photo={<Photo src={l.photo}/>} watch={Boolean(l.needsSetup)} end={l.needsSetup?<Badge tone="watch">Set up</Badge>:<span className="tf-num">{money(l.amount)}</span>} onClick={()=>setSheet(l.needsSetup?{setup:i}:{line:i})}/>)}</div>;
 const summary=<div className="tf-card tf-totals"><div><span>Total qty</span><b>{totals.qty}</b></div><div><span>Taxable value</span><span>{money(totals.taxable)}</span></div>{f.taxed?(inter?<div><span>IGST</span><span>{money(totals.igst)}</span></div>:<><div><span>CGST</span><span>{money(totals.cgst)}</span></div><div><span>SGST</span><span>{money(totals.sgst)}</span></div></>):null}{totals.charges!==0?<div><span>Charges / discount in taxable value</span><span>{money(totals.charges)}</span></div>:null}{totals.tcs?<div><span>TCS</span><span>{money(totals.tcs)}</span></div>:null}{totals.tds?<div><span>TDS</span><span>−{money(totals.tds)}</span></div>:null}<div><span>Round-off</span><span>{money(totals.round)}</span></div><div><span>Net amount</span><span>{money(totals.net)}</span></div></div>;
 const status=ro?(doc.form==="si"&&totals.balance>0?"Balance due":doc.form==="ji"?"Open":doc.form==="pr"&&doc.h.settlement==="Pending supplier confirmation"?"Pending":"Confirmed"):Object.values(doc.conf).includes("w")?"Check":"Draft";
 const nextReturn=doc.form==="pe"?(PURCHASE_RETURN_VISIBLE?"pr":null):doc.form==="si"?"sr":doc.form==="ji"?"jr":null;
 const recordUrl=typeof window!=="undefined"?`${window.location.origin}/r/${encodeURIComponent(doc.recordId||doc.id)}`:`/r/${encodeURIComponent(doc.recordId||doc.id)}`;
 const printRoute=({pe:"purchase-entry",pr:"purchase-return",ji:"job-issue",jr:"job-receive",gt:"godown-transfer",si:"sale-invoice",sr:"sales-return"} as const)[doc.form];
 const printUrl=`/print/${printRoute}/${encodeURIComponent(doc.recordId||doc.id)}`;
 // Sale invoices share the issued document through the universal Share sheet.
 const saleEntry=doc.form==="si"?s.saleEntries.find(x=>x.id===(doc.recordId||doc.id)&&!x.sales_visit_id):undefined;
 const saleEntity=saleEntry?s.companyEntities.find(e=>e.id===saleEntry.company_entity_id):undefined;
 const saleForShare=saleEntry?{sale:saleEntry,lines:s.saleLines.filter(l=>l.sale_entry_id===saleEntry.id),productTitle:(id:string)=>s.products.find(p=>p.id===id)?.title||"Item",shop:{name:saleEntity?.legal_name||s.businessGroup.name,gstin:saleEntity?.gstin||null}}:null;
return <>{speaking?<VoiceStrip label="Speak this purchase" autoStart={query.get('voice')==='1'} onPause={fillFromVoice}/>:null}{duplicateInvoices.length?<DuplicatePurchase invoices={duplicateInvoices} onClose={()=>setDuplicateInvoices([])} onChoose={(mode,ids)=>{update(d=>{d.h.duplicate_resolution=mode;d.h.duplicate_purchase_ids=JSON.stringify(ids);});setDuplicateInvoices([]);setError("");setToast("Recording separately creates an additional purchase with its own stock and accounting effects. Review and confirm again.");}}/>:null}{doc.form==="pe"?<PurchaseEntry key={recordId||doc.id} doc={doc} source={src} busy={busy} error={error} draftError={draftError} saveStatus={saveStatus} ensureDraftSaved={ensurePhotoDraftSaved} update={update} initialSource={query.get('source')} onRead={applyCapturedInvoice} onPost={sharePostInvoice} onSend={sendToCheck} preparedBy={author?String(doc.h.sent_to_check_by||'Purchase staff'):undefined} onReceiptSaved={receiveSaved} onPhotoAttached={row=>setDoc(current=>{if(!current)return current;const i=current.lines.findIndex(l=>l.id===row.lineId&&l.photoUploadId===row.id);if(i<0||!row.asset||!row.productPhoto?.attached)return current;const copy=structuredClone(current);Object.assign(copy.lines[i],{photo:row.asset.url,visualImageId:row.asset.id,clothingProfileId:row.productPhoto.profileId,visualUploadStatus:'stored'});return copy;})} onClose={()=>{if(doc.confirmed)clearDraft();void closeInvoice();}} onRetryDraft={()=>setSyncAttempt(value=>value+1)}/>:<OperationFlow doc={doc} s={s} totals={totals} busy={busy} error={error} blockers={blockers} warnings={warnings} originals={originals} renderField={renderField} update={update} saved={saved} initialSource={query.get("source")} onConfirm={()=>void confirm()} onSaveDraft={saveDraftAndExit} onClose={()=>ro?router.push(back):setSheet("discard")} onSource={()=>setSheet("source")} onAdd={()=>setSheet("products")} onEditLine={i=>setSheet(doc.lines[i].needsSetup?{setup:i}:{line:i})} onNewParty={()=>setSheet("newParty")} onOriginal={id=>{const o=originals.find(x=>x.id===id);if(o){edited.current=true;setDoc(seedOriginal(s,doc,o));}}} onPhoto={i=>{lineTarget.current=i;setSheet({photo:i,step:"camera"});}} onSetup={i=>setSheet({setup:i})} onShare={()=>setSheet("share")}/>}
 {localExit?<Sheet title="Draft saved on this device" onClose={()=>setLocalExit(false)}><p>{draftError}</p><p className="tf-sub">You can leave without receiving stock or posting accounts. Reopen this purchase using the same browser, account and branch. Do not clear site data until cloud sync succeeds.</p><Button variant="primary" onClick={leaveWithLocalDraft}>Leave with draft on this device</Button><Button disabled={busy} onClick={()=>void closeInvoice()}>Retry cloud save & leave</Button><Button onClick={()=>setLocalExit(false)}>Keep editing</Button></Sheet>:null}
 <input ref={files} className="tf-file" type="file" accept={doc.h.source_method==="Take photo"?"image/*":"image/*,application/pdf"} capture={doc.h.source_method==="Take photo"||doc.source==="photo"?"environment":undefined} onChange={e=>{const file=e.target.files?.[0];if(file)void capture(file);e.target.value=""}}/>
 {doc.form==='pe'&&doc.h.pending_invoice_reading?<Sheet title="Review the new invoice reading" onClose={()=>{setPendingCapture(null);update(d=>{delete d.h.pending_invoice_reading;});}}><p>Your current supplier, items, photos and corrections have not changed. Applying this reading replaces the editable invoice fields and item lines; the previous draft and photo references stay in history.</p><details><summary>Compare new extraction</summary><pre style={{whiteSpace:'pre-wrap',maxHeight:260,overflow:'auto'}}>{JSON.stringify((()=>{try{const raw=JSON.parse(String(doc.h.pending_invoice_reading));return {supplier:raw.supplier_name,invoice:raw.invoice_number,total:raw.total,items:raw.line_items};}catch{return {};}})(),null,2)}</pre></details><Button onClick={()=>update(d=>{delete d.h.pending_invoice_reading;})}>Keep current invoice</Button><Button variant="primary" onClick={()=>{let raw:Record<string,unknown>;try{raw=JSON.parse(String(doc.h.pending_invoice_reading));}catch{return;}update(d=>{let previous:unknown[]=[];try{previous=JSON.parse(String(d.h.invoice_review_history||'[]'));}catch{}d.h.invoice_review_history=JSON.stringify([...previous,{h:{...d.h,pending_invoice_reading:undefined,invoice_review_history:undefined},lines:d.lines,sourceTotal:d.sourceTotal,capturedPurchaseLines:d.capturedPurchaseLines,extractedInvoice:d.extractedInvoice,at:new Date().toISOString()}]);delete d.h.pending_invoice_reading;});setPendingCapture(null);applyCapturedInvoice({...raw,accept_replacement:true});}}>Apply new reading</Button></Sheet>:null}
 {doc.form==="pe"?<PurchaseVisionWatcher lines={doc.lines} onPatch={(index,patch)=>update(d=>Object.assign(d.lines[index],patch))}/>:null}
 {sheet&&typeof sheet==="object"&&"photo"in sheet&&doc.lines[sheet.photo]?<Sheet title="Item photos & optional details" onClose={close}><ClothingEnrichment beforeUpload={ensurePhotoDraftSaved} name={doc.lines[sheet.photo].name} target={{entity:String(doc.h.company_entity_id||s.activeEntityId),mode:"product",targetType:doc.lines[sheet.photo].pid&&!doc.lines[sheet.photo].needsSetup?"product":"draft",targetId:doc.lines[sheet.photo].pid&&!doc.lines[sheet.photo].needsSetup?String(doc.lines[sheet.photo].pid):doc.id,lineId:doc.lines[sheet.photo].pid&&!doc.lines[sheet.photo].needsSetup?"main":doc.lines[sheet.photo].id}} profileId={String(doc.lines[sheet.photo].clothingProfileId||"")} onProfile={id=>update(d=>{const target=d.lines.find(l=>l.id===doc.lines[sheet.photo].id);if(target)target.clothingProfileId=id;})} onPhoto={url=>update(d=>{const target=d.lines.find(l=>l.id===doc.lines[sheet.photo].id);if(target)Object.assign(target,{photo:url,visualJobId:"",visualStatus:"",visualUploadStatus:"stored"});})}/><Button onClick={close}>Return to purchase</Button></Sheet>:null}
 {sheet==="discard"?<Sheet title="Unsaved changes" onClose={close}><p className="tf-sub">Your draft is kept on this device so you can finish it later.</p><Button variant="primary" onClick={()=>router.push(back)}>Keep as draft</Button><Button variant="danger" onClick={()=>{clearDraft();router.push(back)}}>Discard</Button><button className="tf-link" onClick={close}>Keep editing</button></Sheet>:null}
 {sheet==="source"&&doc.form!=="pe"?<Sheet title="Source invoice" onClose={close}>{doc.sourceUrl?(doc.source==="pdf"?<a className="tf-button" href={doc.sourceUrl} target="_blank" rel="noreferrer">Open PDF</a>:<img className="tf-evidence" style={{maxHeight:"60vh"}} src={doc.sourceUrl} alt="Original invoice"/>):null}{!ro?<Button onClick={()=>files.current?.click()}>Choose invoice</Button>:null}<Button onClick={close}>Return to entry</Button></Sheet>:null}
 {sheet==="products"||sheet==="scan"?<Sheet title={sheet==="scan"?"Scan barcode":"Add item"} onClose={close}><SearchInput value={search} onChange={setSearch} placeholder={sheet==="scan"?"Scan or enter barcode":"Search or design no."} autoFocus/>{sheet==="scan"?<p className="tf-cap">Use a connected barcode scanner, or enter the code on the tag.</p>:null}<div className="tf-list">{s.products.filter(p=>[p.title,p.business_product_code,p.barcode,p.barcode_value,p.supplier_item_code].join(" ").toLowerCase().includes(search.toLowerCase())).slice(0,40).map(p=><Row key={p.id} title={p.title} meta={p.business_product_code||p.barcode||p.category} photo={<Photo src={photoOf(p.id)}/>} onClick={()=>addProduct(p.id)}/>)}</div>{doc.form==="pe"&&access.functionAccess.includes("item_master_create")?<Button onClick={()=>{const index=doc.lines.length;update(d=>d.lines.push({id:crypto.randomUUID(),pid:"",name:search.trim()||"New item",code:"",needsSetup:true,qty:1,rate:0,unit:"pcs",gst:0}));setSheet({setup:index});setSearch("");}}>Create new item</Button>:null}<Button variant="primary" onClick={close}>Done · {doc.lines.length} items</Button></Sheet>:null}
 {sheet&&typeof sheet==="object"&&"line"in sheet?(()=>{const i=sheet.line,l=doc.lines[i];return <Sheet title={l.name} onClose={close}><div className="tf-horizontal"><Photo src={l.photo}/><div className="tf-sub">{l.code} · {l.unit||"pcs"}</div></div>{doc.form==="pe"&&l.photo&&(l.visualStatus==="ready"||l.visualStatus==="processing"||l.visualStatus==="failed"||l.visualUploadStatus==="failed"||l.visualUploadStatus==="uploading")?<Button onClick={()=>setSheet({photo:i,step:l.visualStatus==="ready"?"review":"analyzing"})}>{l.visualUploadStatus==="failed"?"Try saving the photograph again":l.visualStatus==="ready"?"Suggested details":l.visualStatus==="failed"?"Try photo reading again":"Analyzing photo"}</Button>:null}<div className="tf-fields">{f.line.map(k=>{const [label,type,source]=LD[k];return <Field key={k} label={label} type={type==="num"?"number":type} value={l[k]} readOnly={ro||type==="ro"} options={type==="select"&&!ro?options(source):undefined} onChange={v=>setLine(i,k,v)}/>})}<Field label="Taxable" value={money(totals.lines[i].taxable)} readOnly/><Field label="Tax" value={money(totals.lines[i].tax)} readOnly/><Field label="Amount" value={money(totals.lines[i].amount)} readOnly/></div>{!ro&&!f.from?<Button variant="danger" onClick={()=>{update(d=>{d.lines.splice(i,1)});close()}}><Trash2/>Remove item</Button>:null}<Button variant="primary" onClick={close}>Done</Button></Sheet>})():null}
 {sheet&&typeof sheet==="object"&&"setup"in sheet&&doc.lines[sheet.setup]?<Sheet title="Add to Item Master" onClose={close}><p className="tf-cap">From invoice line {sheet.setup+1} · “{doc.lines[sheet.setup].name}”</p><ItemCapture key={doc.lines[sheet.setup].id} onPhotoSaved={(lineId,row)=>update(d=>{const target=d.lines.find(l=>l.id===lineId);if(target&&(!target.photoUploadId||target.photoUploadId===row.id))Object.assign(target,{photo:row.asset!.url,photoUploadId:row.id,visualUploadStatus:'stored',visualImageId:row.asset!.id,clothingProfileId:row.productPhoto!.profileId,visualJobId:row.productPhoto!.runId});})} beforeUpload={ensurePhotoDraftSaved} draftId={doc.id} line={doc.lines[sheet.setup]} supplierId={String(doc.h.party||"")} onSaved={line=>{const i=sheet.setup;const next=doc.lines.findIndex((candidate,index)=>index>i&&candidate.needsSetup);const wrapped=next<0?doc.lines.findIndex((candidate,index)=>index<i&&candidate.needsSetup):next;update(d=>{d.lines[i]={...d.lines[i],...line,qty:d.lines[i].qty,rate:d.lines[i].rate};});if(wrapped>=0)setSheet({setup:wrapped});else close();setToast(wrapped>=0?`Item saved · Set up line ${wrapped+1}`:"All new items added to Item Master");setTimeout(()=>update(d=>{if(d.lines[i])d.lines[i].highlight=false;}),2000);}}/></Sheet>:null}
 {sheet==="newParty"?<Sheet title={`New ${f.pt}`} onClose={close}><div className="tf-fields"><Field label="Name" value={newName} onChange={v=>setNewName(String(v))}/></div><Button variant="primary" disabled={!newName.trim()} onClick={()=>{const p=s.createExternalParty({name:newName.trim(),party_type:f.pt==="supplier"?"supplier":f.pt==="customer"?"customer":"karigar",notes:"Added from voucher"});if(p){setH("party",p.id);setNewName("");close()}}}>Save {f.pt}</Button></Sheet>:null}
 {sheet==="share"&&saleForShare?<ShareSheet adapter={saleShareAdapter(saleForShare)} onClose={close} onDone={setToast}/>:null}{sheet==="share"&&!saleForShare?<Sheet title={`Share ${doc.h.vchr}`} onClose={close}><div className="tf-chips"><a className="tf-chip" href={printUrl} target="_blank" rel="noreferrer">PDF</a><button className="tf-chip" onClick={()=>{navigator.clipboard.writeText(recordUrl).then(()=>setToast("Link copied")).catch(()=>setToast("Could not copy link"))}}>Live link</button></div><Button variant="primary" onClick={async()=>{if(navigator.share){try{await navigator.share({title:f.name,url:recordUrl})}catch{/* User cancelled sharing. */}}else{try{await navigator.clipboard.writeText(recordUrl);setToast("Link copied")}catch{setToast("Could not copy link. Copy the address from your browser.")}}}}><Share2/>Share record</Button><a className="tf-button" href={printUrl} target="_blank" rel="noreferrer"><Printer/>Print / Save PDF</a><p className="tf-cap">Live link opens in Threadflo, for your team only.</p></Sheet>:null}
 {sheet==="editBlocked"?<Sheet title="Edit confirmed record" onClose={close}><Alert title={access.functionAccess.includes("override_records")?"Changes need an accounting amendment":"You can't edit confirmed records"} tone="watch">{access.functionAccess.includes("override_records")?"This record has already affected stock and accounting. Accounting amendments are not available in the new app yet.":"Your role can create records but cannot change them after confirming."}</Alert>{access.functionAccess.includes("override_records")?<Link className="tf-button tf-primary" href="/more/unavailable?from=%2Fsettings%2Fintegrations">Accounting amendment availability</Link>:null}{nextReturn?<Link className="tf-button" href={`${FORM_ROUTES[nextReturn]}?against=${encodeURIComponent(doc.recordId||doc.id)}`}>Start a {nextReturn==="jr"?"receipt":"return"} instead</Link>:null}</Sheet>:null}
 {toast?<div className="tf-toast" role="status">{toast}</div>:null}
 </>;
}
