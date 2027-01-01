"use client";

import { beginRefreshActivity } from "@/lib/pwa-refresh";
import { hasPurchaseSource } from "@/lib/threadflo/purchase-invoice";
import { gstStates } from "@/lib/tax/states";
import {RetailPurchaseReview} from '../retail/PurchaseReview';
import { PurchaseCharges } from "../retail/PurchaseCharges";
import {PurchaseShareFiles} from '../retail/PurchaseShareFiles';
import {PurchaseSupplier,PurchaseItemChooser,PurchaseItemPreparation} from '../retail/PurchasePreparation';
import {receiptPartitions} from '@/lib/threadflo/receipt-partitions';
import {designKey,newDesignPhotoIndices,purchaseMatchingKey} from '@/lib/threadflo/retail-workflow';
import {SupplierPayments} from "./SupplierPayments";
import { AccountingStatus } from "../AccountingStatus";
import {ColourCount} from './ColourCount';
import {splitLineByColours} from '@/lib/threadflo/purchase-colours';
import {useConfirmationFocus} from './useConfirmationFocus';
import { invoiceReadMessage } from '@/lib/threadflo/invoice-read-message';
import { AskThreadfloLink } from '../intelligence/AskThreadfloLink';
import { canShareAny } from "@/lib/share/policy";
import { validPurchaseBranch, repairPurchasePhotoBranch } from '@/lib/threadflo/purchase-branch';
import { mayCheckPurchases } from '@/lib/threadflo/purchase-to-check';
import { VOICE_NEEDS_CHECK, voiceNeedsCheck } from '@/lib/voice/purchase-rule';
import { useEffect, useRef, useState } from "react";
import { Camera, Check, ChevronLeft, LoaderCircle,MoreVertical,Trash2 } from "lucide-react";
import {InvoiceSource} from './InvoiceSource';
import {ProductionFlow} from '../production/ProductionFlow';
import {PurchaseReview} from './PurchaseReview';
import {ReadingProgress} from './ReadingProgress';
import {InvoiceReading} from './InvoiceReading';
import {newPurchaseHref} from '@/lib/threadflo/purchase-drafts';
import {photoReturnIndex} from '@/lib/threadflo/purchase-journey';
import {DiscardDraft} from './DiscardDraft';
import {localSharePhotos} from '@/lib/threadflo/local-share-photos';
import {
  calculate,
  number,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import {
  purchaseEntryErrors,
  supplierItemKey,
} from "@/lib/threadflo/purchase-entry";
import { captureJSON } from "@/lib/smart-capture/client";
import {nextPurchasePhotoIndex} from '@/lib/threadflo/purchase-photo-sequence';
import {formatUploadDiagnostics} from '@/lib/smart-capture/upload-diagnostics';
import {uploadProductPhoto} from '@/lib/passport/photo-upload';
import {useCatalogueProfiles} from '@/lib/smart-capture/use-catalogue-profiles';
import type { PurchaseSource } from "@/lib/threadflo/purchase-source";
import {
  preparePurchaseShare,
  openPurchaseShare,
  downloadShareFile,
  prepareSinglePurchasePhoto,
  type PurchaseShareBundle,
} from "@/lib/threadflo/purchase-share";
import { money, Sheet,TaskHeader } from "../ui";
import { PurchaseCamera } from "./PurchaseCamera";
import {GuidedProductCamera} from '@/components/vision/GuidedProductCamera';
import {SareeCapture} from '@/components/vision/saree-capture/SareeCapture';
import {captureRole,isDesignDetail} from '@/lib/smart-capture/photo-purpose';
import type {CapturePurpose,PhotoQuality} from '@/lib/smart-capture/photo-quality';
import { InvoiceScanPreview } from "./InvoiceScanPreview";
import { useAuth } from "@/lib/auth";
import { invoiceFiles } from "@/lib/smart-capture/invoice-files";
import { uploadPurchaseInvoice } from "@/lib/threadflo/purchase-invoice-upload";
import { finalizeScanSession } from "@/lib/threadflo/purchase-invoice-scan";
import "./purchase-entry.css";
import "./purchase-journey.css";
import {
  isInvoiceScanDraft,
  purchasePhotos,
  storePurchasePhoto,
  storePurchasePhotos,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";

type Props = {
  doc: VoucherDocument;
  source: PurchaseSource;
  busy: boolean;
  error: string;
  saveStatus: string;
  draftError: string;
  onClose: () => void;
  onRetryDraft: () => void;
  ensureDraftSaved: () => Promise<void>;
  update: (fn: (doc: VoucherDocument) => void) => void;
  onRead: (result: Record<string, unknown>) => void;
  onPost: () => Promise<VoucherDocument | null>;
  /** Purchase staff send a finished purchase to the owner or a manager, who saves it. */
  onSend?: () => Promise<void>;
  /** Set while the owner or a manager checks a purchase this person prepared. */
  preparedBy?: string;
  onReceiptSaved?: (doc:VoucherDocument)=>void;
  onPhotoAttached: (row:PurchasePhoto) => void;
  initialSource?: string | null;
};
const transport = [
  ["transporter", "Transporter"],
  ["lr_no", "LR no."],
  ["lr_date", "LR date"],
  ["vehicle", "Vehicle"],
  ["eway", "E-way bill"],
  ["parcels", "Packages"],
  ["weight", "Weight (kg)"],
];
export function PurchaseEntry(p: Props) {
  const { doc, source: src } = p;
  const auth = useAuth();
  const colourFlow = Number(doc.h.item_identity_version) === 2;
  const retailFlow = Number(doc.h.item_identity_version) === 3;
  const [colourLineId,setColourLineId] = useState<string|null>(null);
  const [confirmPost,setConfirmPost] = useState(false);
  useConfirmationFocus(confirmPost?'post-title':'',()=>setConfirmPost(false),p.busy);
  function continueColourPhotos(after=-1) {
    const lines=latest.current.doc.lines;
    const index=lines.findIndex((line,i)=>i>after&&(!line.colourGroupId||!line.photoUploadId&&!line.photo));
    if(index<0){finishPhotos();return;}
    if(!lines[index].colourGroupId){setCamera(null);setColourLineId(lines[index].id);}
    else setCamera({index,guided:true});
  }
  const [repairBranch, setRepairBranch] = useState('');
  const [showSource,setShowSource]=useState(false),[showPostedDetails,setShowPostedDetails]=useState(false);
  const [photoFeedback,setPhotoFeedback]=useState('');
  const [reviewContext,setReviewContext]=useState('');
  const [receivingDraft, setReceivingDraft] = useState<string | null>(null);
  const [specialistOn,setSpecialistOn]=useState(false),[saree,setSaree]=useState(false);
  const [offline,setOffline]=useState(false);
  const uploads=useRef(new Set<string>());
  const activeInvoiceUpload=useRef(String(doc.h.purchase_invoice_upload||''));
  useEffect(()=>{if(!photoFeedback)return;const timer=setTimeout(()=>setPhotoFeedback(''),2500);return()=>clearTimeout(timer);},[photoFeedback]);
  const invalidBranch = !src.isSyntheticDemo && !validPurchaseBranch(doc.h.company_entity_id);
  const [actions,setActions]=useState(false),[discard,setDiscard]=useState(false),[removeLine,setRemoveLine]=useState<string|null>(null);
  const finishPhotos = () => {
    setCamera(null);
    p.update(d => {d.h.purchase_photo_review = true;});
  };
  const draftKey=`threadflo:draft:v1:${src.businessId}:${auth.user?.id||src.userId}:${src.activeEntityId}:${doc.recordId?`record:${doc.recordId}`:`pe:${doc.id}`}`;
  const catalogPhotos=useCatalogueProfiles(String(doc.h.company_entity_id||src.activeEntityId),doc.lines.map(l=>String(l.pid||'')).filter(Boolean));
  const photoFor=(line:VoucherDocument['lines'][number])=>line.photoUploadId?line.photo:catalogPhotos.find(p=>p.productId===line.pid)?.photoUrl||line.photo||(retailFlow?doc.lines.find(other=>other.id!==line.id&&designKey(other)===designKey(line)&&other.photo)?.photo:undefined);
  const [camera, setCamera] = useState<{
    index?: number;
    retake?: boolean;
    upload?: boolean;
    guided?: boolean;
    returnIndex?: number;
    partitionId?:string;
  } | null>(() =>
    !doc.lines.length &&
    Boolean(p.initialSource) &&
    p.initialSource !== "manual" &&
    !doc.h.purchase_manual_entry
      ? {
          upload: ["upload", "pdf", "document"].includes(p.initialSource || ""),
        }
      : null,
  );
  useEffect(()=>{if(camera?.index===undefined)return;let alive=true;void fetch('/api/vision/guided-capture',{cache:'no-store'}).then(response=>response.ok?response.json():null).then(body=>{if(alive)setSpecialistOn(Boolean(body?.enabled));}).catch(()=>{if(alive)setSpecialistOn(false);});return()=>{alive=false;};},[camera?.index]);
  const [manual, setManual] = useState(
    p.initialSource === "manual" || Boolean(doc.h.purchase_manual_entry),
  );
  const [working, setWorking] = useState(false),
    [notice, setNotice] = useState(""),
    [stage, setStage] = useState(""),
    [failed, setFailed] = useState(false);
  const [detailNeedsRetry,setDetailNeedsRetry]=useState(false);
  const [editor, setEditor] = useState<string | null>(null),
    [sharing, setSharing] = useState(false),
    [bundle, setBundle] = useState<PurchaseShareBundle | null>(null),
    [shareError, setShareError] = useState(""),
    [shareBusy, setShareBusy] = useState(false);
  const [opened, setOpened] = useState(false),
    [pollKey, setPollKey] = useState(0);
  const [invoiceUpload, setInvoiceUpload] = useState<PurchasePhoto | null>(
    null,
  );
  const originalTypes = invoiceUpload?.invoiceFiles?.length
    ? invoiceUpload.invoiceFiles.map(file => file.type)
    : (invoiceUpload?.invoicePages || []).map(file => file.mime);
  const photoPageCount = originalTypes.length && originalTypes.every(type => type?.startsWith("image/"))
    ? originalTypes.length : undefined;
  const [ingestionId,setIngestionId]=useState(String(doc.h.invoice_ingestion||''));
  useEffect(()=>{
    if(!ingestionId||doc.h.capture_run===ingestionId)return;
    let stopped=false;let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      try{
        const state=await captureJSON(`/api/vision/ingestions/${ingestionId}`);
        if(stopped)return;
        if(state.uploadStatus==='ready'&&state.extractionStatus!=='waiting_for_source'){
          const rows=await purchasePhotos(photoScope),row=rows.find(r=>r.id===ingestionId);
          if(stopped)return;
          if(row){const recovered:PurchasePhoto={...row,status:'stored',invoiceFiles:undefined,invoicePages:state.pages as PurchasePhoto['invoicePages'],invoiceRun:{id:ingestionId,stage:String(state.stage)}};await storePurchasePhoto(recovered);applyInvoiceUpload(recovered);}
          return;
        }
      }catch{/* Retained originals and the explicit retry control remain available. */}
      if(!stopped)timer=setTimeout(()=>void poll(),1800);
    };
    void poll();return()=>{stopped=true;clearTimeout(timer);};
    // The outbox identity is stable; do not restart polling on every field edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[ingestionId,doc.h.capture_run]);
  const [taxWarnings, setTaxWarnings] = useState<Record<string, string>>({});
  const printedSupply = String(doc.extractedInvoice?.invoice.place_of_supply || doc.h.pos || "").trim();
  const supplierSupplyState = printedSupply.match(/(?:^|\D)(\d{2})(?=\D|$)/)?.[1] ||
    Object.entries(gstStates).find(([, state]) => state.toLowerCase() === printedSupply.toLowerCase())?.[0];
  const taxReviewInput = retailFlow && !doc.confirmed && doc.lines.some(line => line.pid) && doc.h.date
    ? JSON.stringify({
      entity: doc.h.company_entity_id, date: doc.h.date, supplierGstin: doc.h.supplier_gstin,
      placeOfSupply: supplierSupplyState,
      reverse: doc.h.reverse, adjusted: Boolean(Number(doc.h.discount_ch) || Number(doc.h.freight) || Number(doc.h.packing) || Number(doc.h.other_ch)),
      lines: doc.lines.filter(line => line.pid).map(({ id, pid, hsn, gst, qty, unit, rate, disc }) => ({ id, pid, hsn, gst, qty, unit, rate, disc })),
    }) : "";
  useEffect(() => {
    setTaxWarnings({});
    if (!taxReviewInput) return;
    let active = true;
    const timer = setTimeout(() => {
      void captureJSON("/api/purchase-invoices/tax-review", JSON.parse(taxReviewInput)).then(result => {
        if (active) setTaxWarnings(result.warnings as Record<string, string>);
      }).catch(() => { if (active) setTaxWarnings({ unavailable: "Could not compare supplier tax with Item Master. The source invoice is available for review." }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [taxReviewInput]);
  const [photoRun,setPhotoRun]=useState('');
  const [diagnosticCopyStatus,setDiagnosticCopyStatus]=useState('');
  const [matchedKey, setMatchedKey] = useState(""),
    [matchError, setMatchError] = useState(""),
    [matchAttempt, setMatchAttempt] = useState(0);
  const lock = useRef(false),
    pending = useRef<File[] | null>(null),
    alive = useRef(true),
    latest = useRef(p);
  latest.current = p;
  const photoScope = `${src.businessId}:${auth.user?.id || src.userId}:${doc.h.company_entity_id}:${doc.id}`;
  const previewUrls = useRef(new Map<string, string>());
  const preview = (row: PurchasePhoto) => {
    if (row.asset) return row.asset.url;
    const file = row.file || row.invoiceFiles?.[0];
    if (!file || file.type === "application/pdf") return "";
    let url = previewUrls.current.get(row.id);
    if (!url) {
      url = URL.createObjectURL(file);
      previewUrls.current.set(row.id, url);
    }
    return url;
  };
  const applyPhoto = (row: PurchasePhoto, restoring = false) => {
    if (!alive.current) return;
    if(row.receiptPartitionId){latest.current.update(d=>{const line=d.lines.find(line=>line.id===row.lineId);if(!line)return;line.receiptPartitions=JSON.stringify(receiptPartitions(line).map(partition=>partition.id===row.receiptPartitionId&&(restoring||partition.photoUploadId===row.id)?{...partition,photoUploadId:row.id,photo:preview(row)}:partition));});return;}
    if(isDesignDetail(row))return;
    if(row.productPhoto?.attached&&row.asset)latest.current.onPhotoAttached(row);
    const url = preview(row);
    latest.current.update((d) => {
      const line = d.lines.find((l) => l.id === row.lineId);
      if (!line || (!restoring && line.photoUploadId !== row.id)) return;
      Object.assign(line, {
        ...(Number(d.h.item_identity_version)===2&&line.photoUploadId!==row.id?{colour:'',colourSource:undefined,pid:'',code:''}:{}),
        photoUploadId: row.id,
        photo: url,
        visualUploadStatus: row.productPhoto?.attached
          ? "stored"
          : row.status === "failed"
            ? "failed"
            : "uploading",
      });
      if (row.asset) line.visualImageId = row.asset.id;
      else delete line.visualImageId;
      if(row.productPhoto?.profileId)line.clothingProfileId=row.productPhoto.profileId;
    });
  };
  useEffect(() => {
    let cancelled = false;
    // Keep scoped originals/attachment references for sharing and reconnects.
    void purchasePhotos(photoScope)
      .then((rows) => {
        if (cancelled) return;
        setDetailNeedsRetry(rows.some(row=>isDesignDetail(row)&&row.status==='failed'));
        const newest = new Map<string, PurchasePhoto>();
        // Pages still being scanned belong to the camera until Done; reopen it for them.
        if(rows.some(row=>row.invoiceScan?.role==='session'&&!row.invoiceScan.finalized&&row.invoiceScan.order.length)&&!rows.some(row=>row.target.mode==='invoice'&&!isInvoiceScanDraft(row))&&!latest.current.doc.lines.length&&!latest.current.doc.h.purchase_manual_entry)setCamera(current=>current||{});
        rows
          .filter(row=>!isDesignDetail(row)&&!isInvoiceScanDraft(row))
          .sort((a, b) => a.createdAt - b.createdAt)
          .forEach((row) => newest.set(`${row.lineId}:${row.receiptPartitionId||'main'}`, row));
        newest.forEach((row) => {
          if (row.target.mode === "invoice") {
            activeInvoiceUpload.current=row.id;
            applyInvoiceUpload(row);
            if (!row.invoiceRun && row.status === "pending")
              void sendInvoice(row);
            return;
          }
          if (!latest.current.doc.lines.some((l) => l.id === row.lineId))
            return;
          applyPhoto(row, true);
        });
        // Every pending gallery addition must finish, not just the newest thumbnail.
        rows.filter(row => (src.isSyntheticDemo || validPurchaseBranch(row.target.entity)) && row.target.mode === "product" && !row.productPhoto?.attached && row.status === "pending" && latest.current.doc.lines.some(l => l.id === row.lineId))
          .forEach(row => void uploadItem(row));
      })
      .catch(() => {
        if (!cancelled)
          setNotice(
            "Device photos could not be restored. Do not clear browser data; retry opening this draft.",
          );
      });
    return () => {
      cancelled = true;
    };
    // Scope changes remount the purchase; do not restart uploads on each line edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoScope, doc.confirmed]);
  const enterManually = () => {
    if (pending.current) {
      setNotice(
        "This photo has not been saved. Retry saving or explicitly discard it before entering manually.",
      );
      return;
    }
    setManual(true);
    setCamera(null);
    setNotice("");
    p.update((d) => {
      d.h.purchase_manual_entry = true;
      if (!d.h.party) d.h.purchase_supplier_state = "new";
    });
  };
  const run = String(doc.h.capture_run || ""),
    applied = String(doc.h.capture_applied_run || ""),
    posted = Boolean(doc.confirmed);
  const locked = posted || doc.h.purchase_stage === 'received';
  useEffect(()=>{
    if(!photoRun||applied!==photoRun)return;
    if(retailFlow&&doc.h.retail_matching_key!==purchaseMatchingKey(doc))return;
    setPhotoRun('');
    if(locked||manual||doc.h.pending_invoice_reading)return;
    const index=retailFlow?(newDesignPhotoIndices(doc.lines)[0]??-1):nextPurchasePhotoIndex(doc.lines);
    if(colourFlow)continueColourPhotos();else if(index>=0)setCamera({index,guided:true});
  },[photoRun,applied,locked,manual,doc.lines,doc.h.pending_invoice_reading,retailFlow,doc.h.retail_matching_key]);
  const t = calculate(doc, invoiceInterstate(doc)),
    errors = posted ? [] : purchaseEntryErrors(doc);
  if(offline&&!posted)errors.push('Reconnect before posting. Your draft stays on this device.');
  if (
    !posted &&
    ((invoiceUpload && !invoiceUpload.invoiceRun && !(invoiceUpload.invoiceSourceOnly && invoiceUpload.status === "stored")) ||
      (doc.h.purchase_invoice_upload && !run && !(doc.h.manual_invoice_attachment === doc.h.purchase_invoice_upload && hasPurchaseSource(doc))))
  )
    errors.push(
      "Finish uploading the saved invoice before posting. You can save this draft and leave.",
    );
  const sending = retailFlow && !posted && Boolean(p.onSend) && !mayCheckPurchases(auth.user?.role);
  // Voice entry: staff can still send a spoken purchase to be checked; they cannot receive it without the bill photo.
  if (!posted && !sending && voiceNeedsCheck(doc, auth.user?.role)) errors.push(VOICE_NEEDS_CHECK);
  if (!posted && !sending && !mayCheckPurchases(auth.user?.role))
    errors.push(
      "An owner or manager must post this purchase. Save the draft for review.",
    );
  const supplier = src.supplier(String(doc.h.party || ""));
  const matchKey =
    !colourFlow && !retailFlow && (doc.h.party || doc.h.supplier_gstin) &&
    !posted &&
    doc.h.purchase_stage !== "received"
      ? JSON.stringify([
          doc.h.company_entity_id,
          doc.h.party,
          doc.lines.map((l) => supplierItemKey(l.supplierCode)),
          doc.h.supplier_gstin || "",
        ])
      : "";
  if (matchKey && matchedKey !== matchKey)
    errors.push(matchError || "Checking saved supplier item codes…");
  useEffect(() => {
    if (!matchKey) {
      setMatchError("");
      return;
    }
    let cancelled = false;
    const [entity, supplier, codes, gstin] = JSON.parse(matchKey);
    setMatchError("");
    void captureJSON("/api/purchase-invoices/match", {
      entity,
      supplier,
      codes,
      gstin,
    })
      .then((result) => {
        if (cancelled) return;
        const matches = result.matches as Array<{
          supplier_item_code: string;
          business_code: string;
          product_id: string;
        }>;
        latest.current.update((d) => {
          if (d.h.party !== supplier) return;
          const resolved = result.supplier as {
            id: string;
            name: string;
            gstin: string;
            location: string;
          } | null;
          if (resolved)
            Object.assign(d.h, {
              party: resolved.id,
              supplier_name: resolved.name,
              supplier_gstin: resolved.gstin,
              purchase_supplier_state: "matched",
            });
          for (const l of d.lines) {
            const match = matches.find(
              (m) => m.supplier_item_code === supplierItemKey(l.supplierCode),
            );
            if (match)
              Object.assign(l, {
                pid: match.product_id,
                code: match.business_code,
                purchaseNewItem: false,
                needsSetup: false,
              });
          }
        });
        setMatchedKey(matchKey);
      })
      .catch((e) => {
        if (!cancelled) setMatchError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [matchKey, matchAttempt]);
  const identityInput=retailFlow&&!locked?(doc.lines.length?purchaseMatchingKey(doc):''):colourFlow&&!locked?JSON.stringify([doc.h.company_entity_id,doc.h.party,doc.h.supplier_name,doc.h.supplier_gstin,
    doc.lines.map(l=>[l.id,l.supplierCode,l.category,l.name,l.photoUploadId,l.visualImageId])]):'';
  useEffect(()=>{
    if(!identityInput||offline)return;
    let cancelled=false,timer:ReturnType<typeof setTimeout>;
    const refresh=async()=>{
      try{
        const current=latest.current.doc;
        if(retailFlow&&!current.lines.length)return;
        const result=await captureJSON('/api/purchase-invoices/identity',{document:{...current,extractedInvoice:undefined,history:[]}});
        if(cancelled)return;
        const resolved=result.document as VoucherDocument;
        if(!resolved?.h||!Array.isArray(resolved.lines))throw Error('Item matching response unavailable. Your purchase is retained; retry when the service recovers.');
        setMatchError('');
        latest.current.update(d=>{
          if(d.confirmed||retailFlow&&purchaseMatchingKey(d)!==identityInput)return;
          if(retailFlow)d.h.retail_matching_key=identityInput;
          for(const key of ['party','supplier_name','purchase_supplier_state','item_naming_rule'])if(resolved.h[key]!==undefined)d.h[key]=resolved.h[key];
          for(const line of d.lines){const read=resolved.lines.find(l=>l.id===line.id);if(!read)continue;
            for(const key of (retailFlow?['pid','code','category','purchaseNewItem','needsSetup','purchaseMatch','matchCandidates']:['pid','code','category','colour','colourSource','clothingProfileId','purchaseNewItem','needsSetup']))line[key]=read[key];
            delete line.itemMasterId;
          }
        });
        if(!retailFlow&&resolved.lines.some(l=>l.visualImageId&&!l.colour))timer=setTimeout(()=>void refresh(),5000);
      }catch(e){if(!cancelled){setMatchError(e instanceof Error?e.message:'Item lookup unavailable.');timer=setTimeout(()=>void refresh(),10000);}}
    };
    timer=setTimeout(()=>void refresh(),250);
    return()=>{cancelled=true;clearTimeout(timer);};
  },[identityInput,offline,matchAttempt]);
  if((colourFlow||retailFlow)&&!posted&&!doc.h.item_naming_rule)errors.push(matchError || 'Loading the business naming rules…');
  const supplierIdentity =
    String(doc.h.party || "") +
    ":" +
    String(doc.h.purchase_supplier_state || "");
  const priorSupplier = useRef(supplierIdentity);
  useEffect(() => {
    if (
      priorSupplier.current === supplierIdentity ||
      posted ||
      doc.h.purchase_stage === "received"
    )
      return;
    priorSupplier.current = supplierIdentity;
    // Load this supplier's catalogue, then map lines by exact supplier code,
    // unless the supplier changed again or the screen closed meanwhile.
    const identity = supplierIdentity;
    void src.prepareSupplier(String(doc.h.party || ""), String(doc.h.company_entity_id || src.activeEntityId))
      .then(() => {
        if (!retailFlow && alive.current && priorSupplier.current === identity)
          latest.current.update((d) => latest.current.source.mapItems(d));
      })
      .catch(() => undefined);
  }, [supplierIdentity, posted, doc.h.purchase_stage, doc.h.party, doc.h.company_entity_id, src]);
  // Load the saved supplier's catalogue when a draft opens, so edits map at once.
  useEffect(() => {
    if (!doc.h.party || posted) return;
    void src.prepareSupplier(String(doc.h.party), String(doc.h.company_entity_id || src.activeEntityId)).catch(() => undefined);
  }, [doc.h.party, doc.h.company_entity_id, posted, src]);
  const capturingInvoice=Boolean(camera&&camera.index===undefined);
  useEffect(() => {
    alive.current = true;
    const urls = previewUrls.current;
    return () => {
      alive.current = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);
  useEffect(()=>{
    const lost=()=>setOffline(true);
    const resume=()=>{
      setOffline(false);setPollKey(value=>value+1);
      void purchasePhotos(photoScope).then(rows=>{
        const newest=new Map<string,PurchasePhoto>();
        rows.filter(row=>!isInvoiceScanDraft(row)).sort((a,b)=>a.createdAt-b.createdAt).forEach(row=>newest.set(`${row.lineId}:${row.receiptPartitionId||'main'}`,row));
        newest.forEach(row=>{
          if(row.target.mode==='invoice'&&!row.invoiceRun&&!(row.invoiceSourceOnly&&row.status==='stored'))void sendInvoice(row);
          else if(row.target.mode==='product'&&!row.productPhoto?.attached&&latest.current.doc.lines.some(line=>line.id===row.lineId&&(row.receiptPartitionId?receiptPartitions(line).some(partition=>partition.id===row.receiptPartitionId&&partition.photoUploadId===row.id):line.photoUploadId===row.id)))void uploadItem(row);
        });
      }).catch(()=>setNotice('Could not reopen device photos. Keep browser data and retry.'));
    };
    setOffline(!navigator.onLine);
    window.addEventListener('offline',lost);window.addEventListener('online',resume);
    return()=>{window.removeEventListener('offline',lost);window.removeEventListener('online',resume);};
    // Reconnect only retries uploads/reading, never posting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[photoScope]);
  useEffect(() => {
    if (!working) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [working]);
  useEffect(() => {
    if (!run || run === applied || posted || manual || capturingInvoice) return;
    let cancelled = false,
      timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    let lastResume = 0;
    let reportedProviderStart=false;
    const reportTiming=(event:string)=>{void purchasePhotos(photoScope).then(rows=>{const source=rows.find(r=>r.invoiceRun?.id===run||r.invoiceIngestion===run);if(source)console.info('[invoice-ingestion-client]',{id:run,event,elapsedMs:Date.now()-source.createdAt});}).catch(()=>{});};
    setCamera(null);
    const poll = async () => {
      try {
        const row = await captureJSON(
          `/api/capture/runs/${run}`,
          undefined,
          15_000,
        );
        if (cancelled) return;
        setStage(String(row.stage));
        if(!reportedProviderStart&&row.stage==='extracting'){reportedProviderStart=true;reportTiming('extraction_start_observed');}
        if (row.status === "completed") {
          reportTiming('review_ready');
          setFailed(false);
          if(!applied)setPhotoRun(run);
          latest.current.onRead(row.result as Record<string, unknown>);
          setCamera(null);
          setStage("");
          return;
        }
        if (["failed", "stale", "cancelled"].includes(String(row.status))) {
          setFailed(true);
          // The job records a short code for why it stopped; staff get plain words.
          setNotice(invoiceReadMessage(row.error));
          return;
        }
        if (Date.now() - started > 210_000) {
          setFailed(true);
          setNotice(
            "Reading is taking too long. Your original is saved. Retry the saved invoice, enter manually, or save and leave.",
          );
          return;
        }
        // Explicit resume POST starts/reclaims this invoice only; GET stays read-only.
        // The SQL lease rejects duplicate dispatches and still-active owners.
        if (
          ["queued", "processing"].includes(String(row.status)) &&
          Date.now() - lastResume > 30_000
        ) {
          lastResume = Date.now();
          await captureJSON(
            `/api/capture/runs/${run}`,
            { action: "resume" },
            15_000,
          );
          if (cancelled) return;
        }
        timer = setTimeout(() => void poll(), 1800);
      } catch (e) {
        if (!cancelled) {
          setFailed(true);
          setNotice(
            e instanceof Error
              ? e.message
              : "Could not check invoice progress.",
          );
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [run, applied, posted, pollKey, manual, photoScope, capturingInvoice]);
  // File sharing must start in a user gesture; prepare files in advance.
  const bundleKey = JSON.stringify(doc);
  useEffect(() => {
    setBundle(null);
    setOpened(false);
    setShareError("");
    if (
      !posted ||
      !doc.lines.length
    )
      return;
    let cancelled = false;
      void prepareShare(doc)
        .then((b) => {
          if (!cancelled) setBundle(b);
        })
        .catch((e) => {
          if (!cancelled) setShareError(e.message);
        });
    return () => {
      cancelled = true;
    };
    // The signature includes every field appearing in the exported invoice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundleKey]);

  async function prepareShare(document:VoucherDocument,originals=true){
    const photos=localSharePhotos(document,await purchasePhotos(photoScope));
    return preparePurchaseShare(document,originals,photos,originals);
  }
  async function saveInvoice(files: File[], sourceOnly = false) {
    if (lock.current) return;
    try {
      files = invoiceFiles(files);
    } catch (e) {
      setNotice(
        e instanceof Error ? e.message : "Choose a supported invoice document.",
      );
      return;
    }
    lock.current = true;
    setWorking(true);
    setNotice("");
    pending.current = files;
    try {
      const target = {
        entity: String(doc.h.company_entity_id || src.activeEntityId),
        mode: "invoice" as const,
        targetType: "draft" as const,
        targetId: doc.id,
      };
      const row: PurchasePhoto = {
        id: crypto.randomUUID(),
        scope: photoScope,
        lineId: "__invoice__",
        createdAt: Date.now(),
        target,
        invoiceFiles: files,
        ...(sourceOnly ? {invoiceSourceOnly: true} : {}),
        status: "pending",
      };
      await storePurchasePhoto(row);
      pending.current = null;
      if (sourceOnly) {
        activeInvoiceUpload.current = row.id;
        p.update(d => { d.h.purchase_invoice_upload = row.id; d.h.manual_invoice_attachment = row.id; });
        await sendInvoice(row);
      } else startInvoice(row);
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : "Upload failed. Keep this screen open and retry.",
      );
    } finally {
      lock.current = false;
      if (alive.current) setWorking(false);
    }
  }
  /** Make a retained invoice row current and start the one existing upload/reading path. */
  function startInvoice(row: PurchasePhoto) {
    activeInvoiceUpload.current=row.id;
    if(row.invoiceRun){setCamera(null);applyInvoiceUpload(row);return;}
    p.update((d) => {
      d.h.purchase_invoice_upload = row.id;
      d.h.purchase_manual_entry = false;
      delete d.h.capture_run;
      delete d.h.invoice_ingestion;
    });
    setIngestionId('');
    setManual(false);
    setCamera(null);
    setFailed(false);
    setInvoiceUpload(row);
    void sendInvoice(row);
  }
  /** Done in the scanner: the retained session becomes the invoice row exactly once. */
  async function finishScan(sessionId: string) {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    setNotice("");
    try {
      const row = await finalizeScanSession(photoScope, sessionId);
      console.info('[invoice-scan]',{event:'finalized',id:row.id,pages:row.invoiceFiles?.length??row.invoicePages?.length??0});
      startInvoice(row);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Pages are saved on this device. Retry Done.");
    } finally {
      lock.current = false;
      if (alive.current) setWorking(false);
    }
  }
  function applyInvoiceUpload(row: PurchasePhoto) {
    if (!alive.current) return;
    if(activeInvoiceUpload.current&&activeInvoiceUpload.current!==row.id)return;
    setInvoiceUpload(row);
    if(row.invoiceIngestion)setIngestionId(row.invoiceIngestion);
    if (!latest.current.doc.lines.length) setCamera(null);
    if (row.invoiceRun || (row.invoiceSourceOnly && row.status === "stored" && row.invoicePages?.length)) {
      latest.current.update((d) => {
        const pages = row.invoicePages || [];
        if(d.h.capture_pages&&d.h.capture_pages!==JSON.stringify(pages)){
          let history:unknown[]=[];try{history=JSON.parse(String(d.h.invoice_source_history||'[]'));}catch{}
          d.h.invoice_source_history=JSON.stringify([...history,{pages:d.h.capture_pages,run:d.h.capture_run,at:new Date().toISOString()}]);
        }
        d.h.capture_pages = JSON.stringify(pages);
        if (row.invoiceRun) { d.h.capture_run = row.invoiceRun.id; d.h.purchase_capture_flow = true; }
        if (pages[0]) {
          d.sourceUrl = pages[0].url;
          d.source = pages[0].mime === "application/pdf" ? "pdf" : "photo";
        }
      });
      if (row.invoiceRun) setStage(row.invoiceRun.stage);
    }
  }
  async function sendInvoice(row: PurchasePhoto) {
    if (!src.isSyntheticDemo && !validPurchaseBranch(row.target.entity)) return;
    if(uploads.current.has(row.id))return;
    uploads.current.add(row.id);
    const endActivity = beginRefreshActivity();
    if (alive.current && (!activeInvoiceUpload.current||activeInvoiceUpload.current===row.id))
      setInvoiceUpload({ ...row, status: "pending", error: undefined });
    try {
      applyInvoiceUpload(
        await uploadPurchaseInvoice(row, undefined, undefined,id=>{if(alive.current&&activeInvoiceUpload.current===row.id){setIngestionId(id);latest.current.update(d=>{d.h.invoice_ingestion=id;});}}),
      );
    } catch {
      const saved = (await purchasePhotos(row.scope).catch(() => [])).find(
        (x) => x.id === row.id,
      );
      if (alive.current && activeInvoiceUpload.current===row.id)
        setInvoiceUpload(
          saved || {
            ...row,
            status: "failed",
            error: "Upload paused. The original is saved on this device.",
          },
        );
    } finally {
      uploads.current.delete(row.id);
      endActivity();
    }
  }
  function advancePhoto(index:number){
    if(camera?.returnIndex!==undefined){setCamera({index:camera.returnIndex,guided:true});return;}
    if(colourFlow&&camera?.guided){continueColourPhotos(index);return;}
    if(camera?.guided){const next=retailFlow?(newDesignPhotoIndices(latest.current.doc.lines).find(i=>i>index)??-1):nextPurchasePhotoIndex(latest.current.doc.lines,index);if(next<0)finishPhotos();else setCamera({index:next,guided:true});}
    else if(camera?.retake||index===doc.lines.length-1)finishPhotos();else setCamera({index:index+1});
  }
  async function saveItem(files: File[], index: number, purpose:CapturePurpose='overview', quality?:PhotoQuality, guided=false) {
    if (lock.current || !files[0]) return;
    lock.current = true;
    setWorking(true);
    setNotice("");
    pending.current = files;
    const item = doc.lines[index];
    try {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(files[0].type) ||
        files[0].size > 25 * 1024 * 1024
      )
        throw Error("Choose a JPEG, PNG or WebP photo up to 25 MB.");
      const target = {
        entity: String(doc.h.company_entity_id || src.activeEntityId),
        mode: "product" as const,
        targetType: "draft" as const,
        targetId: doc.id,
        lineId: item.id,
      };
      const row: PurchasePhoto = {
        id: crypto.randomUUID(),
        scope: photoScope,
        lineId: item.id,
        createdAt: Date.now(),
        receiptPartitionId:camera?.partitionId,
        target,
        file: files[0],
        status: "pending",
        productPhoto:{category:'unknown',role:captureRole(purpose),makeMain:false,capturePurpose:purpose,captureQuality:quality,replaceId:purpose==='overview'&&camera?.retake&&!camera?.partitionId?String(item.visualImageId||'')||undefined:undefined},
      };
      await storePurchasePhoto(row);
      applyPhoto(row, true);
      setPhotoFeedback(`Photo ${index+1} ${camera?.retake?'replaced':'added'}`);
      pending.current = null;
      if(!guided)advancePhoto(index);
      void uploadItem(row);
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : "Photo not saved. Keep this screen open and retry.",
      );
      if(guided)throw e;
    } finally {
      lock.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function uploadItem(row: PurchasePhoto) {
    if (row.productPhoto?.attached) return;
    if(uploads.current.has(row.id))return;
    uploads.current.add(row.id);
    const endActivity = beginRefreshActivity();
    try {
      await latest.current.ensureDraftSaved();
      if (alive.current)
        latest.current.update((d) => {
          const l = d.lines.find((x) => x.id === row.lineId);
          if (l?.photoUploadId === row.id) l.visualUploadStatus = "uploading";
        });
      await uploadProductPhoto({...row,productPhoto:row.productPhoto||{category:'unknown',role:'overview',makeMain:false}});
      const saved = (await purchasePhotos(row.scope)).find(
        (x) => x.id === row.id,
      );
      if (saved) applyPhoto(saved);
    } catch (e) {
      if(isDesignDetail(row)&&alive.current)setDetailNeedsRetry(true);
      if(alive.current)setNotice(e instanceof Error?e.message:'Photo attachment not confirmed. Retry the saved photo.');
      if (alive.current)
        latest.current.update((d) => {
          const l = d.lines.find((x) => x.id === row.lineId);
          if (l?.photoUploadId === row.id) l.visualUploadStatus = "failed";
        });
    } finally {
      uploads.current.delete(row.id);
      endActivity();
    }
  }
  async function share(kind: "all" | "invoice" | "photos") {
    if (!bundle || shareBusy) return;
    setShareBusy(true);
    setShareError("");
    try {
      await openPurchaseShare(bundle, kind);
      setOpened(true);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError")
        setShareError(
          "Sharing cancelled. The purchase is posted; you can share again.",
        );
      else
        setShareError(
          e instanceof Error
            ? e.message
            : "Sharing unavailable. Download the files instead.",
        );
    } finally {
      setShareBusy(false);
    }
  }
  async function postPurchase() {
    if (lock.current || p.busy || errors.length) return;
    lock.current = true;
    const endActivity = beginRefreshActivity();
    setNotice("");
    try {
      if (sending) return await p.onSend!();
      const result = posted ? doc : await p.onPost();
      if (!result) return;
      setShowPostedDetails(false);
    } finally {
      lock.current = false;
      endActivity();
    }
  }
  const setH = (key: string, value: string) =>
    p.update((d) => {
      d.h[key] = value;
      d.h.purchase_user_edited = true;
      d.conf[key] = "u";
    });
  const field = (key: string, label: string, type = "text") => (
    <label key={key}>
      {label}
      <input
        readOnly={
          Boolean(doc.h.party) &&
          ["supplier_name", "supplier_gstin"].includes(key)
        }
        value={String(doc.h[key] ?? "")}
        type={type}
        step={type === "number" ? "any" : undefined}
        onChange={(e) => setH(key, e.target.value)}
      />
    </label>
  );
  if (invalidBranch && !posted) return <section className="pe-screen pe-design">
    <h1>Select this purchase’s branch</h1>
    <p>This draft was saved without a valid branch. Your invoice and photos remain on this device.</p>
    <label>Purchase branch<select value={repairBranch} onChange={e=>setRepairBranch(e.target.value)}>
      <option value="">Choose branch</option>
      {src.entities.filter(e=>validPurchaseBranch(e.id)).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}
    </select></label>
    {notice?<p role="alert">{notice}</p>:null}
    <button disabled={working||!repairBranch} onClick={()=>void (async()=>{
      setWorking(true);setNotice('');
      try {
        if(!src.entities.some(e=>e.id===repairBranch))throw Error('Choose an available branch.');
        const rows=await purchasePhotos(photoScope);
        const scope=`${src.businessId}:${auth.user?.id||src.userId}:${repairBranch}:${doc.id}`;
        const repaired=rows.map(row=>repairPurchasePhotoBranch(row,repairBranch,scope));
        await storePurchasePhotos(repaired);
        p.update(d=>{d.h.company_entity_id=repairBranch;d.h.godown='';d.h.from='';});
      } catch(e){setNotice(e instanceof Error?e.message:'Could not restore the branch. Your originals are retained.');}
      finally{setWorking(false);}
    })()}>{working?'Restoring…':'Use branch & resume upload'}</button>
    <button onClick={p.onClose}>Save & leave</button>
  </section>;
  if(retailFlow&&invoiceUpload&&!invoiceUpload.invoiceRun&&!manual&&!posted&&!camera)return <InvoiceReading scope={photoScope} file={invoiceUpload.invoiceFiles?.[0]} url={invoiceUpload.invoicePages?.[0]?.url} pdf={(invoiceUpload.invoiceFiles?.[0]?.type||invoiceUpload.invoicePages?.[0]?.mime)==='application/pdf'} paused={invoiceUpload.status==='failed'} offline={offline} error={invoiceUpload.error} onClose={p.onClose} onReplace={()=>setCamera({retake:true})} onManual={enterManually} onRetry={()=>void sendInvoice(invoiceUpload)} diagnostics={invoiceUpload.status==='failed'?<details><summary>Upload diagnostics</summary><p>No invoice contents, filenames or credentials are included.</p><button type="button" className="pe-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(formatUploadDiagnostics(invoiceUpload));setDiagnosticCopyStatus('Diagnostics copied. Paste them into our chat.');}catch{setDiagnosticCopyStatus('Copy is blocked. Select and copy the report below.');}}}>Copy diagnostics</button><p role="status">{diagnosticCopyStatus}</p><textarea aria-label="Upload diagnostic report" readOnly value={formatUploadDiagnostics(invoiceUpload)} rows={8} onFocus={event=>event.currentTarget.select()}/></details>:undefined}/>;
  if (invoiceUpload && !invoiceUpload.invoiceRun && !manual && !posted && !camera)
    return (
      <section className="pe-screen pe-design">
        <header className="pe-top">
          <button onClick={p.onClose}>
            <ChevronLeft />
            Save & leave
          </button>
        </header>
        <div className="pe-reading">
          <h1>{offline?'Invoice saved on device':invoiceUpload.status==='failed'?'Reading paused':'Reading invoice…'}</h1>
          {offline?<p className="pe-offline" role="status">Offline. Upload will retry when you reconnect. Keep browser data.</p>:null}
          <InvoiceScanPreview
            file={invoiceUpload.invoiceFiles?.[0]}
            url={invoiceUpload.invoicePages?.[0]?.url}
            pdf={(invoiceUpload.invoiceFiles?.[0]?.type || invoiceUpload.invoicePages?.[0]?.mime) === "application/pdf"}
            paused={invoiceUpload.status === "failed"}
          />
          <p role="status" className="pe-reading-status">
            {invoiceUpload.status !== "failed" ? <LoaderCircle className="pe-spin" size={18} /> : null}
            {invoiceUpload.status === "failed"
              ? "Upload paused"
              : 'Checking supplier, items and totals.'}
          </p>
          <ReadingProgress paused={offline||invoiceUpload.status==='failed'}/>
          <button className="pe-link" onClick={()=>setCamera({retake:true})}>Replace invoice</button>
          {invoiceUpload.status === "failed" ? <p>Your original is safe on this device. Retry to continue.</p> : null}
          {invoiceUpload.error ? (
            <p role="alert">{invoiceUpload.error}</p>
          ) : null}
          {invoiceUpload.status === "failed" ? (
            <details>
              <summary>Upload diagnostics</summary>
              <p>No invoice contents, filenames or credentials are included.</p>
              <button type="button" className="pe-secondary" onClick={async()=>{
                try{await navigator.clipboard.writeText(formatUploadDiagnostics(invoiceUpload));setDiagnosticCopyStatus('Diagnostics copied. Paste them into our chat.');}
                catch{setDiagnosticCopyStatus('Copy is blocked by this browser. Select and copy the text below.');}
              }}>Copy diagnostics</button>
              <p role="status">{diagnosticCopyStatus}</p>
              <textarea aria-label="Upload diagnostic report" readOnly value={formatUploadDiagnostics(invoiceUpload)} rows={9} style={{width:'100%',boxSizing:'border-box',fontSize:16}} onFocus={event=>event.currentTarget.select()} />
            </details>
          ) : null}
          {invoiceUpload.status === "failed" ? (
            <button
              className="pe-primary"
              onClick={() => void sendInvoice(invoiceUpload)}
            >
              Retry upload
            </button>
          ) : null}
          <button className="pe-link" onClick={enterManually}>
            Enter manually
          </button>
        </div>
      </section>
    );
  const colourLine=doc.lines.find(l=>l.id===colourLineId);
  const cameraLine=camera?.index!==undefined?doc.lines[camera.index]:undefined;
  const cameraPartition=cameraLine&&camera?.partitionId?receiptPartitions(cameraLine).find(part=>part.id===camera.partitionId):undefined;
  if(colourLine&&!locked)return <ColourCount key={colourLine.id} line={colourLine}
    index={Array.from(new Set(doc.lines.map(l=>String(l.colourGroupId||l.id)))).indexOf(colourLine.id)}
    total={new Set(doc.lines.map(l=>l.colourGroupId||l.id)).size} remaining={151-doc.lines.length}
    onBack={p.onClose} onChoose={count=>{
      const index=doc.lines.findIndex(l=>l.id===colourLine.id),children=splitLineByColours(colourLine,count);
      p.update(d=>{d.lines.splice(index,1,...children);src.mapItems(d);});
      setColourLineId(null);setCamera({index,guided:true});
    }}/>;
  if (camera && saree && camera.index!==undefined) {
    const line=doc.lines[camera.index];
    return <SareeCapture draftId={doc.id} lineId={line.id} entityId={String(doc.h.company_entity_id||src.activeEntityId)} label={line.name||'Saree'} primaryAssetId={typeof line.visualImageId==='string'?line.visualImageId:null} onOverviewReady={assetId=>{
      const current=latest.current.doc.lines.find(item=>item.id===line.id);
      if(!current||current.visualImageId||current.photo)return;
      const target={entity:String(latest.current.doc.h.company_entity_id||src.activeEntityId),mode:'product' as const,targetType:'draft' as const,targetId:latest.current.doc.id,lineId:line.id};
      const row:PurchasePhoto={id:crypto.randomUUID(),scope:photoScope,lineId:line.id,createdAt:Date.now(),target,status:'pending',asset:{id:assetId,pageId:assetId,version:1,url:`/api/capture/assets/${assetId}`},productPhoto:{category:'unknown',role:'overview',makeMain:false,capturePurpose:'overview'}};
      void storePurchasePhoto(row).then(()=>uploadProductPhoto(row)).then(saved=>{if(saved)applyPhoto(saved,true);}).catch(cause=>setNotice(cause instanceof Error?cause.message:'The overview stays in specialist capture. The purchase photo can be retried.'));
    }} onClose={()=>setSaree(false)} />;
  }
  if (camera)
    return (
      <>
        {camera.index!==undefined&&!retailFlow?<GuidedProductCamera purchase specialist={specialistOn?<button type="button" onClick={()=>setSaree(true)}>Specialist saree capture</button>:null} reviewBeforeRetain={retailFlow} key={doc.lines[camera.index].id} context={retailFlow?`New design · ${doc.lines[camera.index].supplierCode||doc.lines[camera.index].name}`:colourFlow?`${doc.lines[camera.index].supplierCode||'Item'} · colour ${doc.lines[camera.index].colourIndex} of ${doc.lines[camera.index].colourCount}`:`Item ${camera.index+1} of ${doc.lines.length} · ${doc.lines[camera.index].name||'Product'}`} offerDetail={retailFlow} feedback={photoFeedback}
          photoRail={colourFlow?<div className="pe-colour-progress" aria-label="Colour photos">{doc.lines.filter(l=>l.colourGroupId===doc.lines[camera.index!].colourGroupId).map(l=><span key={l.id} aria-current={l.id===doc.lines[camera.index!].id?'step':undefined} className={l.photoUploadId?'done':''}>{String(l.colourIndex)}</span>)}</div>:<div className="pe-photo-rail" aria-label="Invoice item photos">{doc.lines.map((line,index)=><button key={line.id} type="button" aria-current={index===camera.index?'step':undefined} aria-label={`Item ${index+1}: ${line.name}. ${index===camera.index?'Now':photoFor(line)?'Photo added':'No photo'}`} onClick={()=>{if(index===camera.index)return;setCamera({index,retake:true,guided:camera.guided,returnIndex:camera.guided?photoReturnIndex(camera.index!,camera.returnIndex):undefined});}}>{photoFor(line)?<img src={photoFor(line)} alt=""/>:<Camera size={20}/>}<strong>{index+1}</strong><small>{index===camera.index?'Now':photoFor(line)?'Photo added':'No photo'}</small></button>)}</div>}
          onClose={()=>{pending.current=null;if(camera.returnIndex!==undefined)setCamera({index:camera.returnIndex,guided:true});else finishPhotos();}}
          onSkip={!colourFlow&&camera.guided?()=>advancePhoto(camera.index!):undefined}
          onDone={()=>advancePhoto(camera.index!)}
          onRetain={(file,purpose,quality)=>saveItem([file],camera.index!,purpose,quality,true)}/>:<PurchaseCamera
          key={`${camera.index ?? "invoice"}:${camera.upload}`}
          line={
            cameraLine?{...cameraLine,...(cameraPartition?{photo:cameraPartition.photo,colour:cameraPartition.colour,size:cameraPartition.size}:undefined)}:undefined
          }
          index={camera.index}
          total={doc.lines.length}
          allowDetail={!camera.partitionId}
          onKeep={retailFlow&&camera.index!==undefined?(file,purpose)=>saveItem([file],camera.index!,purpose,undefined,true):undefined}
          onDone={camera.index!==undefined?()=>advancePhoto(camera.index!):undefined}
          busy={working}
          error={notice}
          retake={camera.retake}
          initialUpload={camera.upload}
          onSkip={camera.guided?()=>{
            if(pending.current){setNotice('Save or discard the current photo before skipping.');return;}
            if(camera.index!==undefined)advancePhoto(camera.index);
          }:undefined}
          onManual={enterManually}
          specialist={camera.index!==undefined&&specialistOn?<button type="button" className="pe-link" onClick={()=>setSaree(true)}>Specialist saree capture</button>:null}
          scan={camera.index===undefined?{scope:photoScope,target:{entity:String(doc.h.company_entity_id||src.activeEntityId),mode:'invoice',targetType:'draft',targetId:doc.id},onDone:finishScan}:undefined}
          onClose={() => {
            if (pending.current) {
              setNotice(
                "This photo has not been saved. Retry or choose another photo before leaving.",
              );
              return;
            }
            if(camera.retake)setCamera(null);
            else if (!doc.lines.length) p.onClose();
            else if (!camera.guided && !camera.retake && (camera.index ?? 0) > 0)
              setCamera({ index: camera.index! - 1 });
            else setCamera(null);
          }}
          onFiles={(files) =>
            void (camera.index === undefined
              ? saveInvoice(files)
              : saveItem(files, camera.index))
          }
        />}
        {camera.index===undefined&&pending.current && !working ? (
          <div className="pe-design pe-footer">
            <button
              className="pe-primary"
              onClick={() =>
                void (camera.index === undefined
                  ? saveInvoice(pending.current!)
                  : saveItem(pending.current!, camera.index))
              }
            >
              Retry saving photo
            </button>
            <button
              className="pe-link"
              onClick={() => {
                pending.current = null;
                setNotice(
                  "Unsaved photo discarded. Previously saved photos are kept.",
                );
              }}
            >
              Discard unsaved photo
            </button>
          </div>
        ) : null}
      </>
    );
  if(retailFlow&&run&&run!==applied&&!posted&&!manual)return <InvoiceReading scope={photoScope} file={invoiceUpload?.invoiceFiles?.[0]} url={doc.sourceUrl} pdf={doc.source==='pdf'} paused={failed} offline={offline} uploaded stage={stage} error={notice} onClose={p.onClose} onReplace={()=>setCamera({retake:true})} onManual={enterManually} onRetry={()=>{setFailed(false);setPollKey(value=>value+1);void captureJSON(`/api/capture/runs/${run}`,{}).catch(error=>{setNotice(error.message);setFailed(true);});}}/>;
  if (run && run !== applied && !posted && !manual)
    return (
      <section className="pe-screen pe-design">
        <header className="pe-top">
          <button onClick={p.onClose}>
            <ChevronLeft />
            Save & leave
          </button>
        </header>
        <div className="pe-reading">
          <h1>{failed?'Reading paused':'Reading invoice…'}</h1>
          {offline?<p className="pe-offline" role="status">Offline. Checking will resume when you reconnect.</p>:null}
          <InvoiceScanPreview
            file={invoiceUpload?.invoiceFiles?.[0]}
            url={doc.sourceUrl}
            pdf={doc.source === "pdf"}
            paused={failed}
          />
          <p className="pe-reading-status" role="status">
            {failed ? null : <LoaderCircle className="pe-spin" size={18} />}{" "}
            {failed
              ? "Reading paused"
              : stage === "waiting_for_worker"
                ? "Getting ready to read"
                : "Reading supplier, items, totals and transport"}
          </p>
          <ReadingProgress uploaded stage={stage} paused={failed||offline}/>
          <p>You can leave and reopen this purchase to continue.</p>
          <button className="pe-link" onClick={()=>setCamera({retake:true})}>Replace invoice</button>
          {notice ? <p role="alert">{notice}</p> : null}
          {failed ? (
            <button
              className="pe-primary"
              onClick={() => {
                setFailed(false);
                setPollKey((x) => x + 1);
                void captureJSON(`/api/capture/runs/${run}`, {}).catch((e) => {
                  setNotice(e.message);
                  setFailed(true);
                });
              }}
            >
              Retry saved invoice
            </button>
          ) : null}
          <button className="pe-link" onClick={enterManually}>
            Enter manually
          </button>
        </div>
      </section>
    );
  return (
    <section className={`pe-screen pe-design ${retailFlow?'wf-purchase-task':''}`}>
      {offline?<p className="pe-offline" role="status">Offline. Edits and photos stay on this device. Uploads retry on reconnect; posting needs a connection.</p>:null}
      {retailFlow ? <TaskHeader
        title={locked ? 'Purchase recorded' : doc.h.purchase_manual_entry && !doc.lines.length ? 'Purchase details' : 'Review purchase'}
        context={locked ? [doc.h.vchr || doc.h.bill_no, doc.h.supplier_name || 'Supplier'].filter(Boolean).join(' · ')
          : doc.lines.length ? reviewContext || undefined
          : undefined}
        onBack={p.onClose} backLabel="Save draft and leave" backDisabled={p.busy}
      />:<header className="pe-top">
        <button
          aria-label="Save draft and leave"
          disabled={p.busy}
          onClick={p.onClose}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <strong>{retailFlow&&locked?'Recorded purchase':retailFlow?'Review purchase':posted?'Purchase':'Review invoice'}</strong>
          <small>
            {retailFlow&&!locked?'Invoice read · check the details':`${String(doc.h.supplier_name||'Supplier not identified')} · ${String(doc.h.bill_no||'Invoice number not read')}`}
          </small>
        </div>
        <small role="status" className={retailFlow&&!locked?'sr-only':undefined}>{retailFlow&&locked?null:posted ? "Recorded" : doc.h.purchase_stage==='received'?"Accounting pending":p.saveStatus}</small>
        {doc.sourceUrl?<button className="pe-link" onClick={()=>setShowSource(true)}>Invoice</button>:null}
        <button aria-label="Invoice actions" onClick={()=>setActions(true)}><MoreVertical size={20}/></button>
      </header>}
      {!retailFlow&&doc.recordId && (posted || doc.h.purchase_stage === 'received') ? <AskThreadfloLink id={doc.recordId} kind="purchase"/> : null}
      {doc.lines.length > 0 && invoiceUpload?.invoiceSourceOnly && invoiceUpload.status === "failed" && <div role="alert">
        {invoiceUpload.error || "The invoice attachment is saved on this device."}
        <button type="button" className="pe-link" onClick={() => void sendInvoice(invoiceUpload)}>Retry saving supplier invoice</button>
      </div>}
      {p.error || notice ? (
        <div className="pe-notice" role="alert">
          {p.error || notice}
        </div>
      ) : null}
      {detailNeedsRetry?<button type="button" className="pe-link" onClick={()=>void purchasePhotos(photoScope).then(async rows=>{await Promise.all(rows.filter(row=>isDesignDetail(row)&&row.status!=='stored'&&doc.lines.some(l=>l.id===row.lineId)).map(uploadItem));const remaining=await purchasePhotos(photoScope);setDetailNeedsRetry(remaining.some(row=>isDesignDetail(row)&&row.status!=='stored'));}).catch(()=>setNotice('Retained details unavailable. Keep browser data and retry.'))}>Retry retained design details · overview kept</button>:null}
      {p.preparedBy && !locked ? <p className="purchase-to-check-note" role="status">Prepared by {p.preparedBy}. Check it, change what is wrong, then confirm it.</p> : null}
      {matchError ? (
        <div className="pe-notice" role="alert">
          {matchError}
          <button
            className="pe-link"
            onClick={() => setMatchAttempt((n) => n + 1)}
          >
            Retry item lookup
          </button>
        </div>
      ) : null}
      {p.draftError && !posted ? (
        <div className="pe-notice">
          {p.draftError}
          <button className="pe-link" onClick={p.onRetryDraft}>
            Retry cloud save
          </button>
        </div>
      ) : null}
      {posted&&!retailFlow ? <section className="pe-posted">
        <span className="pe-success-icon"><Check size={32}/></span><h1>Purchase posted</h1>
        <p>{String(doc.h.supplier_name || supplier?.name || 'Supplier')} · {String(doc.h.bill_no || '')}</p>
        <strong>{money(t.net)}</strong><p>Saved in Threadflo. Sharing is optional.</p>
        <button className="pe-primary" onClick={p.onClose}>Done</button>
        {doc.recordId && ["owner","admin"].includes(auth.user?.role||"")?<><AccountingStatus purchaseId={doc.recordId}/><SupplierPayments purchaseId={doc.recordId}/></>:null}
        {canShareAny((auth.user?.role ?? null) as never, 'purchase')?<><button className="pe-secondary" disabled={shareBusy} onClick={()=>{if(bundle)void share('all');else setSharing(true);}}>{shareBusy?'Opening share…':'Share invoice & photos'}</button>
        <button className="pe-link" onClick={()=>setSharing(true)}>Share options</button></>:null}
        <a className="pe-secondary" href={`/purchase/inventory-master?purchase=${encodeURIComponent(doc.recordId||doc.id)}`}>View in Inventory</a>
        <a className="pe-link" href={newPurchaseHref('photo')}>Scan another invoice</a>
        <button className="pe-link" onClick={()=>setShowPostedDetails(value=>!value)}>{showPostedDetails?'Hide details':'View purchase details'}</button>
        {shareError ? <p role="alert">{shareError}</p> : null}
        {opened ? <p role="status">Sharing opened. Delivery is not confirmed.</p> : null}
      </section> : null}
      {colourFlow&&!locked&&doc.lines.some(l=>!l.colourGroupId||!l.photo&&!l.photoUploadId)?<button className="pe-secondary" onClick={()=>continueColourPhotos()}>Continue colour photos</button>:null}
      {retailFlow?<RetailPurchaseReview invoice={bundle?.invoice} receiving={receivingDraft === doc.id} setReceiving={open => setReceivingDraft(open ? doc.id : null)} manualAttachment={{attach: files => void saveInvoice(files, true), pending: working || Boolean(invoiceUpload?.invoiceSourceOnly && invoiceUpload.status === "pending"), retry: invoiceUpload?.invoiceSourceOnly && invoiceUpload.status === "failed" ? () => void sendInvoice(invoiceUpload) : pending.current && notice ? () => void saveInvoice(pending.current!, true) : undefined}} onContextChange={setReviewContext} onLocationCreated={src.retry} sourcePages={photoPageCount} hasOriginal={Boolean(invoiceUpload?.invoiceFiles?.length||invoiceUpload?.invoicePages?.length)} onReceiptSaved={p.onReceiptSaved} manage={()=>setActions(true)} taxWarnings={taxWarnings} original={()=>setShowSource(true)} locations={src.locations} doc={doc} errors={errors} busy={p.busy} sending={sending} photoFor={photoFor} update={p.update} edit={setEditor} photo={(index,partitionId)=>setCamera({index,partitionId,retake:true})} post={()=>void postPurchase()} postNotice={p.error} leave={p.onClose} share={()=>setSharing(true)}/>:!posted || showPostedDetails ? <PurchaseReview doc={doc} source={src} errors={errors} busy={p.busy}
        photoFor={photoFor} update={p.update} onEdit={setEditor}
        onPhoto={index=>{if(colourFlow&&!doc.lines[index].colourGroupId)setColourLineId(doc.lines[index].id);else setCamera({index,retake:true});}} onRemove={setRemoveLine}
        onRetryPhoto={index=>void purchasePhotos(photoScope).then(rows=>{
          const row=rows.find(row=>row.id===doc.lines[index].photoUploadId);
          if(row)void uploadItem(row);else setNotice('Photo unavailable on this device. Please retake it.');
        }).catch(()=>setNotice('Device photos unavailable. Retry without clearing browser data.'))}
        onPost={()=>setConfirmPost(true)} onClose={p.onClose}/> : null}
      {confirmPost?<div className="pe-modal-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="post-title" className="pe-confirm"><h2 id="post-title">Are you sure you want to post?</h2><p>{String(doc.h.supplier_name||'Supplier')} · {String(doc.h.bill_no||'')}</p><strong>{money(t.net)}</strong><p>{doc.lines.length} item lines will be recorded with the quantities shown in review.</p><div className="pe-actions"><button autoFocus className="pe-secondary" onClick={()=>setConfirmPost(false)}>Go back</button><button className="pe-primary" disabled={p.busy||errors.length>0} onClick={()=>{setConfirmPost(false);void postPurchase();}}>Yes, post purchase</button></div></section></div>:null}
      {showSource ? <ProductionFlow label="Original supplier invoice" onClose={()=>setShowSource(false)}><header className="wf-task-header"><button aria-label="Back to purchase" onClick={()=>setShowSource(false)}><img src="/approved/icons/back.svg" width="20" height="20" alt=""/></button><div><h1>Original invoice</h1><small>{String(doc.h.bill_no||'')} · {String(doc.h.supplier_name||'')}</small></div></header><div className="wf-original-viewer"><InvoiceSource doc={doc} localFiles={invoiceUpload?.invoiceFiles} readOnly/></div><footer className="wf-action-bar"><button className="tf-button tf-primary" onClick={()=>setShowSource(false)}>Back to purchase</button></footer></ProductionFlow> : null}
      {retailFlow&&editor==='supplier'?<PurchaseSupplier doc={doc} update={p.update} onClose={()=>setEditor(null)} onCreated={src.retry}/>:null}
      {retailFlow&&(editor==='add-item'||editor?.startsWith('match-item:'))?<PurchaseItemChooser invoiceLineId={editor==='add-item'?undefined:editor.slice('match-item:'.length)} doc={doc} source={src} update={p.update} onClose={()=>setEditor(null)} onNew={id=>setEditor(`new-item:${id}`)}/>:null}
      {retailFlow&&editor?.startsWith('new-item:')?<PurchaseItemPreparation doc={doc} id={editor.slice(9)} update={p.update} onClose={()=>setEditor(null)} photoFor={photoFor} photo={()=>{const index=doc.lines.findIndex(line=>line.id===editor.slice(9));if(index>=0)setCamera({index,retake:true});}}/>:null}
      {retailFlow && editor === "totals" && <PurchaseCharges doc={doc} update={p.update} onClose={() => setEditor(null)} />}
      {editor && !(retailFlow&&(['supplier','add-item','totals'].includes(editor)||editor.startsWith('new-item:'))) ? (
        <Sheet
          title={
            editor.startsWith("line:")
              ? "Item details"
              : editor === "totals"
                ? "Invoice amounts"
                : editor === "invoice"
                  ? "Invoice details"
                  : editor === "supplier"
                    ? "Supplier"
                    : "Transport and delivery"
          }
          onClose={() => setEditor(null)}
        >
          <div className="pe-design pe-editor">
            {editor === "supplier" ? (
              <>
                {field("supplier_name", "Supplier name")}
                {field("supplier_gstin", "GSTIN")}
                {field("supplier_address", "Address")}
                {field("supplier_phone", "Phone")}
                <label>
                  Saved supplier
                  <select
                    value={String(doc.h.party || "")}
                    onChange={(e) =>
                      p.update((d) => {
                        const chosen = src.supplier(e.target.value);
                        d.h.party = chosen?.id || "";
                        d.h.purchase_supplier_state = chosen
                          ? "matched"
                          : "new";
                        if (chosen)
                          Object.assign(d.h, {
                            supplier_name: chosen.name,
                            supplier_gstin: chosen.gstin || "",
                            supplier_address: chosen.location || "",
                          });
                      })
                    }
                  >
                    <option value="">New supplier</option>
                    {src.supplierOptions()
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            ) : null}
            {editor === "invoice" ? (
              <>
                {field("bill_no", "Invoice no.")}
                {field("date", "Date", "date")}
                {field("payment_terms", "Terms")}
                {field("buyer_gstin", "Buyer GSTIN")}
                <label>
                  Receive at
                  <select
                    aria-label="Receive at"
                    value={String(doc.h.godown || "")}
                    onChange={(e) => setH("godown", e.target.value)}
                  >
                    {src.locations
                      .filter(
                        (x) => x.company_entity_id === doc.h.company_entity_id,
                      )
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            ) : null}
            {editor === "transport"
              ? transport.map(([key, label]) =>
                  field(key, label, key === "lr_date" ? "date" : "text"),
                )
              : null}
            {editor === "totals" ? (
              <>
                {[
                  ["freight", "Freight"],
                  ["freight_gst", "Freight GST % (blank uses goods rate)"],
                  ["packing", "Packing"],
                  ["packing_gst", "Packing GST % (blank uses goods rate)"],
                  ["other_ch", "Other charges"],
                  ["other_ch_gst", "Other charges GST % (blank uses goods rate)"],
                  ["discount_ch", "Overall discount"],
                  ["round_off", "Round off (optional, -1 to 1)"],
                ].map(([key, label]) => field(key, label, "number"))}
                <label>GST treatment<select value={String(doc.h.tax_treatment||'')} onChange={e=>p.update(d=>{d.h.tax_treatment=e.target.value;})}><option value="">Use invoice evidence / GSTINs</option><option value="igst">IGST</option><option value="cgst_sgst">CGST + SGST</option></select></label>
                {field('buyer_gstin','Buyer GSTIN')}
                <label>
                  Supplier invoice total
                  <input
                    type="number"
                    step="any"
                    value={doc.sourceTotal ?? ""}
                    onChange={(e) =>
                      p.update((d) => {
                        d.sourceTotal =
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value);
                      })
                    }
                  />
                </label>
                <p>
                  Calculated total: {money(t.net)}. Tax and rounding use the
                  existing purchase rules.
                </p>
              </>
            ) : null}
            {editor.startsWith("line:")
              ? (() => {
                  const lineKey = editor.slice('line:'.length);
                  const l = doc.lines.find(line => line.id === lineKey)
                    || (/^\d+$/.test(lineKey) ? doc.lines[Number(lineKey)] : undefined);
                  return l ? (
                    <>
                      {photoFor(l)?<img className="pe-detail-photo" src={photoFor(l)} alt={l.name}/>:null}
                      {[

                        ["name", "Invoice description"],
                        ["supplierCode", "Supplier code"],
                        ["category", "Product"],
                        ["code", "Business code"],
                        ["qty", "Quantity"],
                        ["rate", "Rate"],
                        ["unit", "Unit"],
                        ["hsn", "HSN"],
                        ["gst", "GST %"],
                      ].map(([key, label]) => (
                        <label key={key}>
                          {label}
                          <input
                            readOnly={key === "code" && (retailFlow || colourFlow || Boolean(l.pid))}
                            value={String(l[key] ?? "")}
                            type={
                              ["qty", "rate", "gst"].includes(key)
                                ? "number"
                                : "text"
                            }
                            step="any"
                            onChange={(e) =>
                              p.update((d) => {
                                const target = d.lines.find(line => line.id === l.id);
                                if (!target) return;
                                target[key] = e.target.value;
                                if (key === "supplierCode" || key === "category") {
                                  delete target.selectedProductId;
                                  const one = { ...d, lines: [target] };
                                  src.mapItems(one);
                                  // Re-map once the supplier's catalogue is loaded (no-op if it was).
                                  const lineId = target.id;
                                  void src.prepareSupplier(String(d.h.party || ""), String(d.h.company_entity_id || src.activeEntityId))
                                    .then(() => latest.current.update((next) => {
                                      const line = next.lines.find((l) => l.id === lineId);
                                      if (line) latest.current.source.mapItems({ ...next, lines: [line] });
                                    }))
                                    .catch(() => undefined);
                                }
                                if (["qty", "rate"].includes(key))
                                  delete target.ocrUnresolved;
                              })
                            }
                          />
                        </label>
                      ))}
                    </>
                  ) : null;
                })()
              : null}
            <button className="pe-primary" onClick={() => setEditor(null)}>
              Done
            </button>
          </div>
        </Sheet>
      ) : null}
      {actions?<Sheet title="Invoice actions" onClose={()=>setActions(false)}><div className="pe-action-menu pe-design">{retailFlow&&doc.recordId&&['owner','admin'].includes(auth.user?.role||'')?<><AccountingStatus purchaseId={doc.recordId}/><SupplierPayments purchaseId={doc.recordId}/></>:null}{retailFlow&&doc.recordId&&(posted||doc.h.purchase_stage==='received')?<AskThreadfloLink id={doc.recordId} kind="purchase"/>:null}{!posted&&doc.h.purchase_stage!=='received'?<><button onClick={()=>{setActions(false);setEditor('invoice');}}>Edit invoice details</button><button onClick={()=>{setActions(false);setCamera({upload:true,retake:true});}}>Replace uploaded invoice</button><button onClick={()=>{setActions(false);void (async()=>{try{const pages=JSON.parse(String(doc.h.capture_pages||'[]'));if(!pages.length)throw Error('No saved invoice source to read.');const requestId=String(doc.h.invoice_reread_request||crypto.randomUUID());p.update(d=>{d.h.invoice_reread_request=requestId;});const run=await captureJSON('/api/capture/invoices/start',{target:{entity:String(doc.h.company_entity_id||src.activeEntityId),mode:'invoice',targetType:'draft',targetId:doc.id},assetIds:pages.map((x:{id:string})=>x.id),requestId});p.update(d=>{d.h.capture_run=String(run.id);delete d.h.invoice_reread_request;});setManual(false);}catch(e){setNotice(e instanceof Error?e.message:'Could not read invoice.');}})();}}>Read invoice again</button></>:<><p>This purchase has received or posted effects. A reversal retains the original invoice and records a supplier credit; payments require reconciliation.</p><a href={`/purchase/reverse?against=${encodeURIComponent(String(doc.recordId||doc.h.purchase_id||doc.id))}`}>Return / reverse purchase</a></>}{doc.sourceUrl?<a href={doc.sourceUrl} target="_blank" rel="noreferrer" download>Download invoice</a>:null}{!posted&&!p.preparedBy&&doc.h.purchase_stage!=='received'?<button className="pe-destructive" onClick={()=>{setActions(false);void p.ensureDraftSaved().then(()=>setDiscard(true)).catch(e=>setNotice(e.message));}}>Delete draft</button>:null}</div></Sheet>:null}
      {discard?<DiscardDraft draftKey={draftKey} id={doc.id} label={String(doc.h.bill_no||'Unnumbered invoice')} onClose={()=>setDiscard(false)} onDone={()=>{window.location.assign('/purchase');}}/>:null}
      {removeLine?<div className="pe-modal-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="remove-line-title" className="pe-confirm"><span className="pe-danger-icon"><Trash2/></span><h2 id="remove-line-title">Delete this item?</h2><strong>{doc.lines.find(l=>l.id===removeLine)?.name}</strong><p>This removes the line from this purchase draft, not from Item Master. The invoice total and original evidence are retained.</p><div className="pe-actions"><button autoFocus className="pe-secondary" onClick={()=>setRemoveLine(null)}>Cancel</button><button className="pe-danger" onClick={()=>{p.update(d=>{d.lines=d.lines.filter(l=>l.id!==removeLine);d.history.unshift({title:'Draft item removed',detail:'Source invoice and expected total retained.'});});setRemoveLine(null);setEditor(null);}}>Delete item</button></div></section></div>:null}
      {sharing && retailFlow ? <PurchaseShareFiles doc={doc} bundle={bundle} prepare={()=>prepareShare(doc)} sourceFiles={invoiceUpload?.invoiceFiles} onClose={()=>setSharing(false)} /> : sharing ? (
        <Sheet
          title="Posted · share purchase"
          onClose={() => setSharing(false)}
        >
          <div className="pe-design pe-editor">
            <p>
              <Check size={16} /> Saved in Threadflo. Sharing again will not
              post another purchase.
            </p>
            <p>
              Choose WhatsApp and your recipient, then tap Send. Some phones
              require the PDF and photos to be shared separately.
            </p>
            {shareError ? <p role="alert">{shareError}</p> : null}
            {!bundle && shareError ? (
              <details>
                <summary>Download separately</summary>
                <button
                  className="pe-link"
                  onClick={() =>
                    void prepareShare(doc, false)
                      .then((b) => downloadShareFile(b.invoice))
                      .catch((e) => setShareError(e.message))
                  }
                >
                  Prepare invoice PDF only
                </button>
                {doc.lines.map((l, i) => (
                  <button
                    className="pe-link"
                    key={l.id}
                    onClick={()=>void purchasePhotos(photoScope).then(rows=>prepareSinglePurchasePhoto(doc,l.id,localSharePhotos(doc,rows))).then(downloadShareFile).catch(e=>setShareError(e.message))}
                  >
                    Download photo {i + 1} · {l.code}
                  </button>
                ))}
              </details>
            ) : null}
            {!bundle ? (
              <button
                className="pe-secondary"
                onClick={() => {
                  setShareError("");
                  void prepareShare(doc)
                    .then(setBundle)
                    .catch((e) => setShareError(e.message));
                }}
              >
                Prepare attachments / retry
              </button>
            ) : (
              <>
                <button
                  className="pe-primary"
                  disabled={shareBusy}
                  onClick={() => void share("all")}
                >
                  Share invoice & photos
                </button>
                <div className="pe-actions">
                  <button
                    className="pe-secondary"
                    disabled={shareBusy}
                    onClick={() => void share("invoice")}
                  >
                    Share invoice
                  </button>
                  <button
                    className="pe-secondary"
                    disabled={shareBusy}
                    onClick={() => void share("photos")}
                  >
                    Share photos
                  </button>
                </div>
                <details>
                  <summary>Download files instead</summary>
                  <button
                    className="pe-link"
                    onClick={() => downloadShareFile(bundle.invoice)}
                  >
                    Download invoice PDF
                  </button>
                  {bundle.photos.map((f, i) => (
                    <button
                      className="pe-link"
                      key={i}
                      onClick={() => downloadShareFile(f)}
                    >
                      Download {f.name}
                    </button>
                  ))}
                </details>
              </>
            )}
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}
