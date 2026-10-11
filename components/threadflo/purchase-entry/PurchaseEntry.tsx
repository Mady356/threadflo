"use client";
import { ShareButton } from "@/components/share/ShareSheet";
import { AskThreadfloLink } from '../intelligence/AskThreadfloLink';
import { purchaseShareAdapter } from "@/lib/share/adapters/purchase";
import { canShareAny } from "@/lib/share/policy";
import { PassportButton } from '@/components/passport/PassportButton';
import { validPurchaseBranch, repairPurchasePhotoBranch } from '@/lib/threadflo/purchase-branch';
import { useEffect, useRef, useState } from "react";
import { Camera, Check, ChevronLeft, LoaderCircle,MoreVertical,Trash2 } from "lucide-react";
import {InvoiceSource} from './InvoiceSource';
import {DiscardDraft} from './DiscardDraft';
import {ClothingEnrichment} from '@/components/vision/ClothingEnrichment';
import {PhotoAnalysisState} from './PhotoAnalysisState';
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
  type PurchaseShareBundle,
} from "@/lib/threadflo/purchase-share";
import { money, Sheet } from "../ui";
import { PurchaseCamera } from "./PurchaseCamera";
import {GuidedProductCamera} from '@/components/vision/GuidedProductCamera';
import {captureRole,isDesignDetail} from '@/lib/smart-capture/photo-purpose';
import type {CapturePurpose,PhotoQuality} from '@/lib/smart-capture/photo-quality';
import { InvoiceScanPreview } from "./InvoiceScanPreview";
import { useAuth } from "@/lib/auth";
import { invoiceFiles } from "@/lib/smart-capture/invoice-files";
import { uploadPurchaseInvoice } from "@/lib/threadflo/purchase-invoice-upload";
import "./purchase-entry.css";
import {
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
const reviewAmount = new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2});
function transportDate(value: unknown) {
  const text=String(value||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return text;
  const date=new Date(`${text}T12:00:00`);
  return Number.isNaN(date.getTime())?text:date.toLocaleDateString('en-GB',{day:'numeric',month:'short'});
}
export function PurchaseEntry(p: Props) {
  const { doc, source: src } = p;
  const auth = useAuth();
  const [repairBranch, setRepairBranch] = useState('');
  const invalidBranch = !src.isSyntheticDemo && !validPurchaseBranch(doc.h.company_entity_id);
  const [view,setView]=useState<'items'|'invoice'|'review'>(doc.h.purchase_photo_review?'review':doc.sourceUrl?'invoice':'items'),[actions,setActions]=useState(false),[discard,setDiscard]=useState(false),[removeLine,setRemoveLine]=useState<string|null>(null);
  const finishPhotos = () => {
    setCamera(null);
    setView('review');
    p.update(d => {d.h.purchase_photo_review = true;});
  };
  const draftKey=`threadflo:draft:v1:${src.businessId}:${auth.user?.id||src.userId}:${src.activeEntityId}:${doc.recordId?`record:${doc.recordId}`:`pe:${doc.id}`}`;
  const catalogPhotos=useCatalogueProfiles(String(doc.h.company_entity_id||src.activeEntityId),doc.lines.map(l=>String(l.pid||'')).filter(Boolean));
  const photoFor=(line:VoucherDocument['lines'][number])=>line.photoUploadId?line.photo:catalogPhotos.find(p=>p.productId===line.pid)?.photoUrl||line.photo;
  const [camera, setCamera] = useState<{
    index?: number;
    retake?: boolean;
    upload?: boolean;
    guided?: boolean;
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
  const [manual, setManual] = useState(
    p.initialSource === "manual" || Boolean(doc.h.purchase_manual_entry),
  );
  useEffect(() => {if(doc.h.purchase_photo_review)setView('review');}, [doc.h.purchase_photo_review]);
  const [working, setWorking] = useState(false),
    [notice, setNotice] = useState(""),
    [stage, setStage] = useState(""),
    [failed, setFailed] = useState(false);
  const [detailLines,setDetailLines]=useState<string[]>([]);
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
  const [uploadProgress, setUploadProgress] = useState("Preparing upload");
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
    if(isDesignDetail(row))return;
    if(row.productPhoto?.attached&&row.asset)latest.current.onPhotoAttached(row);
    const url = preview(row);
    latest.current.update((d) => {
      const line = d.lines.find((l) => l.id === row.lineId);
      if (!line || (!restoring && line.photoUploadId !== row.id)) return;
      Object.assign(line, {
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
        setDetailLines(rows.filter(isDesignDetail).map(row=>row.lineId));
        setDetailNeedsRetry(rows.some(row=>isDesignDetail(row)&&row.status==='failed'));
        const newest = new Map<string, PurchasePhoto>();
        rows
          .filter(row=>!isDesignDetail(row))
          .sort((a, b) => a.createdAt - b.createdAt)
          .forEach((row) => newest.set(row.lineId, row));
        newest.forEach((row) => {
          if (row.target.mode === "invoice") {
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
  useEffect(() => {
    if (manual)
      latest.current.update((d) => {
        d.h.purchase_manual_entry = true;
        if (!d.h.party) d.h.purchase_supplier_state = "new";
      });
  }, [manual]);
  const run = String(doc.h.capture_run || ""),
    applied = String(doc.h.capture_applied_run || ""),
    posted = Boolean(doc.confirmed);
  const locked = posted || doc.h.purchase_stage === 'received';
  useEffect(()=>{
    if(!photoRun||applied!==photoRun)return;
    setPhotoRun('');
    if(locked||manual||doc.h.pending_invoice_reading)return;
    const index=nextPurchasePhotoIndex(doc.lines);
    setView(index>=0?'items':'review');
    if(index>=0)setCamera({index,guided:true});
  },[photoRun,applied,locked,manual,doc.lines,doc.h.pending_invoice_reading]);
  const t = calculate(doc, invoiceInterstate(doc)),
    errors = posted ? [] : purchaseEntryErrors(doc);
  const amount = (value:number) => view==='review'?reviewAmount.format(value):money(value);
  if (
    !posted &&
    ((invoiceUpload && !invoiceUpload.invoiceRun) ||
      (doc.h.purchase_invoice_upload && !run))
  )
    errors.push(
      "Finish uploading the saved invoice before posting. You can save this draft and leave.",
    );
  if (!posted && !["owner", "admin", "manager"].includes(auth.user?.role || ""))
    errors.push(
      "An owner or manager must post this purchase. Save the draft for review.",
    );
  const supplier = src.supplier(String(doc.h.party || ""));
  const matchKey =
    (doc.h.party || doc.h.supplier_gstin) &&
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
        if (alive.current && priorSupplier.current === identity)
          latest.current.update((d) => latest.current.source.mapItems(d));
      })
      .catch(() => undefined);
  }, [supplierIdentity, posted, doc.h.purchase_stage, doc.h.party, doc.h.company_entity_id, src]);
  // Load the saved supplier's catalogue when a draft opens, so edits map at once.
  useEffect(() => {
    if (!doc.h.party || posted) return;
    void src.prepareSupplier(String(doc.h.party), String(doc.h.company_entity_id || src.activeEntityId)).catch(() => undefined);
  }, [doc.h.party, doc.h.company_entity_id, posted, src]);
  const uncertain = doc.h.purchase_supplier_state === "uncertain";
  useEffect(() => {
    alive.current = true;
    const urls = previewUrls.current;
    return () => {
      alive.current = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);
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
    if (!run || run === applied || posted || manual) return;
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
          setCamera(null);setView('invoice');
          setStage("");
          return;
        }
        if (["failed", "stale", "cancelled"].includes(String(row.status))) {
          setFailed(true);
          setNotice(
            String(
              row.error ||
                "Invoice reading needs another try. Saved pages are retained.",
            ),
          );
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
  }, [run, applied, posted, pollKey, manual, photoScope]);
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
    return preparePurchaseShare(document,originals,photos);
  }
  async function saveInvoice(files: File[]) {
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
        status: "pending",
      };
      await storePurchasePhoto(row);
      p.update((d) => {
        d.h.purchase_invoice_upload = row.id;
        d.h.purchase_manual_entry = false;
      });
      setManual(false);
      pending.current = null;
      setCamera(null);
      setFailed(false);
      setInvoiceUpload(row);
      void sendInvoice(row);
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
  function applyInvoiceUpload(row: PurchasePhoto) {
    if (!alive.current) return;
    setInvoiceUpload(row);
    if(row.invoiceIngestion)setIngestionId(row.invoiceIngestion);
    if (!latest.current.doc.lines.length) setCamera(null);
    if (row.invoiceRun) {
      latest.current.update((d) => {
        const pages = row.invoicePages || [];
        if(d.h.capture_pages&&d.h.capture_pages!==JSON.stringify(pages)){
          let history:unknown[]=[];try{history=JSON.parse(String(d.h.invoice_source_history||'[]'));}catch{}
          d.h.invoice_source_history=JSON.stringify([...history,{pages:d.h.capture_pages,run:d.h.capture_run,at:new Date().toISOString()}]);
        }
        d.h.capture_pages = JSON.stringify(pages);
        d.h.capture_run = row.invoiceRun!.id;
        d.h.purchase_capture_flow = true;
        if (pages[0]) {
          d.sourceUrl = pages[0].url;
          d.source = pages[0].mime === "application/pdf" ? "pdf" : "photo";
        }
      });
      setStage(row.invoiceRun.stage);
    }
  }
  async function sendInvoice(row: PurchasePhoto) {
    if (!src.isSyntheticDemo && !validPurchaseBranch(row.target.entity)) return;
    if (alive.current)
      setInvoiceUpload({ ...row, status: "pending", error: undefined });
    try {
      applyInvoiceUpload(
        await uploadPurchaseInvoice(row, undefined, (message) => {
          if (alive.current) setUploadProgress(message);
        },id=>{if(alive.current){setIngestionId(id);latest.current.update(d=>{d.h.invoice_ingestion=id;});}}),
      );
    } catch {
      const saved = (await purchasePhotos(row.scope).catch(() => [])).find(
        (x) => x.id === row.id,
      );
      if (alive.current)
        setInvoiceUpload(
          saved || {
            ...row,
            status: "failed",
            error: "Upload paused. The original is saved on this device.",
          },
        );
    }
  }
  function advancePhoto(index:number){
    if(camera?.guided){const next=nextPurchasePhotoIndex(latest.current.doc.lines,index);if(next<0)finishPhotos();else setCamera({index:next,guided:true});}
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
        target,
        file: files[0],
        status: "pending",
        productPhoto:{category:'unknown',role:captureRole(purpose),makeMain:false,capturePurpose:purpose,captureQuality:quality,replaceId:purpose==='overview'&&camera?.retake?String(item.visualImageId||'')||undefined:undefined},
      };
      await storePurchasePhoto(row);
      applyPhoto(row, true);
      if(purpose==='design_detail')setDetailLines(ids=>ids.includes(item.id)?ids:[...ids,item.id]);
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
  async function postAndShare() {
    if (lock.current || p.busy || errors.length) return;
    lock.current = true;
    setNotice("");
    try {
      const result = posted ? doc : await p.onPost();
      if (!result) return;
      setSharing(
        true,
      ); /* Explicit second tap when posting has consumed browser user activation. */
    } finally {
      lock.current = false;
    }
  }
  const setH = (key: string, value: string) =>
    p.update((d) => {
      d.h[key] = value;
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
  if (invoiceUpload && !invoiceUpload.invoiceRun && !manual && !posted)
    return (
      <section className="pe-screen pe-design">
        <header className="pe-top">
          <button onClick={p.onClose}>
            <ChevronLeft />
            Save & leave
          </button>
        </header>
        <div className="pe-reading">
          <h1>Reading invoice…</h1>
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
          {invoiceUpload.status!=='failed'?<small>Saving securely… {uploadProgress}</small>:null}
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
  if (camera)
    return (
      <>
        {camera.index!==undefined?<GuidedProductCamera key={doc.lines[camera.index].id} context={`Item ${camera.index+1} of ${doc.lines.length} · ${doc.lines[camera.index].name||'Product'}`} offerDetail={(!camera.retake||!doc.lines[camera.index].photo)&&!detailLines.includes(doc.lines[camera.index].id)}
          onClose={()=>{pending.current=null;if(!camera.guided&&!camera.retake&&camera.index!>0)setCamera({index:camera.index!-1});else setCamera(null);}}
          onSkip={camera.guided?()=>advancePhoto(camera.index!):undefined}
          onDone={()=>advancePhoto(camera.index!)}
          onRetain={(file,purpose,quality)=>saveItem([file],camera.index!,purpose,quality,true)}/>:<PurchaseCamera
          key={`${camera.index ?? "invoice"}:${camera.upload}`}
          line={
            camera.index === undefined ? undefined : doc.lines[camera.index]
          }
          index={camera.index}
          total={doc.lines.length}
          busy={working}
          error={notice}
          retake={camera.retake}
          initialUpload={camera.upload}
          onSkip={camera.guided?()=>{
            if(pending.current){setNotice('Save or discard the current photo before skipping.');return;}
            const next=nextPurchasePhotoIndex(doc.lines,camera.index);
            if(next<0)finishPhotos();else setCamera({index:next,guided:true});
          }:undefined}
          onManual={enterManually}
          onClose={() => {
            if (pending.current) {
              setNotice(
                "This photo has not been saved. Retry or choose another photo before leaving.",
              );
              return;
            }
            if (!doc.lines.length) p.onClose();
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
          <h1>Reading invoice…</h1>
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
                ? "Queued for reading"
                : "Reading supplier, items, totals and transport"}
          </p>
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
    <section className="pe-screen pe-design">
      <header className="pe-top">
        <button
          aria-label="Save draft and leave"
          disabled={p.busy}
          onClick={p.onClose}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <strong>Purchase</strong>
          <small>
            {String(doc.h.supplier_name||'Supplier not identified')} · {String(doc.h.bill_no||'Invoice number not read')}
          </small>
        </div>
        <small role="status">{posted ? "Posted" : p.saveStatus}</small>
        {(posted || doc.recordId) && canShareAny((auth.user?.role ?? null) as never, "purchase") ? (
          <ShareButton className="sh-icon" label="Share purchase" adapter={() => purchaseShareAdapter(doc, String(doc.h.supplier_name || supplier?.name || ""))} />
        ) : null}
        <button aria-label="Invoice actions" onClick={()=>setActions(true)}><MoreVertical size={20}/></button>
      </header>
      {view==='review'?<div className="pe-check-heading"><strong>Check invoice</strong><span>Tap a photo to retake</span><button className="pe-link" onClick={()=>setView('items')}>Items</button></div>:<div className="pe-tabs" role="tablist" aria-label="Purchase view"><button role="tab" aria-selected={view==='items'} onClick={()=>setView('items')}>Items ({doc.lines.length})</button><button role="tab" aria-selected={view==='invoice'} onClick={()=>setView('invoice')}>Invoice</button><button role="tab" aria-selected={false} onClick={()=>setView('review')}>Check invoice</button></div>}
      {doc.recordId && (posted || doc.h.purchase_stage === 'received') ? <AskThreadfloLink id={doc.recordId} kind="purchase"/> : null}
      {p.error || notice ? (
        <div className="pe-notice" role="alert">
          {p.error || notice}
        </div>
      ) : null}
      {detailNeedsRetry?<button type="button" className="pe-link" onClick={()=>void purchasePhotos(photoScope).then(async rows=>{await Promise.all(rows.filter(row=>isDesignDetail(row)&&row.status!=='stored'&&doc.lines.some(l=>l.id===row.lineId)).map(uploadItem));const remaining=await purchasePhotos(photoScope);setDetailNeedsRetry(remaining.some(row=>isDesignDetail(row)&&row.status!=='stored'));}).catch(()=>setNotice('Retained details unavailable. Keep browser data and retry.'))}>Retry retained design details · overview kept</button>:null}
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
      <div className={`pe-review pe-workflow-${view}`}>
        {view==='invoice'?<div className="pe-invoice-preview"><InvoiceSource doc={doc}/><div className="pe-analysis-note">{applied?'OCR completed · review extracted details below':'Invoice details · review before posting'}</div></div>:null}
        <article className="pe-paper">
          <div className="pe-paper-head">
            <div className="pe-wordmark">
              thread<span>flo</span>
            </div>
            <h2>{view==='review'?'Purchase invoice':'Extracted information'}</h2>
          </div>
          <div className="pe-invoice-meta">
            <div>
              <span className="pe-sublabel">SUPPLIER</span>
              <button
                className="pe-edit"
                disabled={locked}
                onClick={() => setEditor("supplier")}
              >
                <strong>
                  {String(doc.h.supplier_name || supplier?.name || "Supplier")}
                </strong>
                <p>{String(doc.h.supplier_address || "")}</p>
                <small>GSTIN {String(doc.h.supplier_gstin || "—")}</small>
              </button>
              {!uncertain ? (
                <span
                  className={`pe-tag ${doc.h.party && doc.h.purchase_supplier_state !== "new" ? "matched" : ""}`}
                >
                  {doc.h.party && doc.h.purchase_supplier_state !== "new"
                    ? "Matched"
                    : "New supplier"}
                </span>
              ) : null}
            </div>
            <button
              className="pe-edit pe-invoice-fields"
              disabled={locked}
              onClick={() => setEditor("invoice")}
            >
              <small>Invoice</small>
              <strong>{String(doc.h.bill_no || "Enter invoice no.")}</strong>
              <small>Date</small>
              <span>
                {doc.h.date
                  ? new Date(`${doc.h.date}T12:00:00`).toLocaleDateString(
                      "en-GB",
                      { day: "numeric", month: "short", year: "numeric" },
                    )
                  : "—"}
              </span>
              <small>Terms</small>
              <span>{String(doc.h.payment_terms || "—")}</span>
            </button>
            {uncertain ? (
              <div className="pe-uncertain">
                Is this{" "}
                {String(
                  doc.h.purchase_supplier_candidate_name ||
                    "the existing supplier",
                )}
                ?
                <div>
                  <button
                    onClick={() => {
                      if (!doc.h.purchase_supplier_candidate) {
                        setEditor("supplier");
                        return;
                      }
                      p.update((d) => {
                        d.h.party = String(
                          d.h.purchase_supplier_candidate || "",
                        );
                        d.h.purchase_supplier_state = "matched";
                        const chosen = src.supplier(String(d.h.party || ""));
                        if (chosen) {
                          d.h.supplier_name = chosen.name;
                          d.h.supplier_gstin =
                            chosen.gstin || d.h.supplier_gstin;
                        }
                      });
                    }}
                  >
                    Yes
                  </button>
                  <button
                    onClick={() =>
                      p.update((d) => {
                        d.h.party = "";
                        d.h.purchase_supplier_state = "new";
                      })
                    }
                  >
                    New
                  </button>
                </div>
              </div>
            ) : null}
          </div>
          <div className="pe-table-head">
            <span>Item</span>
            <span>Amount</span>
          </div>
          {t.lines.map((item, index) => (
            <div className="pe-item" key={item.id}>
              <button
                className="pe-item-photo"
                aria-label={`${item.photo ? "Retake" : "Add"} photo for ${item.name}`}
                disabled={locked}
                onClick={() => setCamera({ index, retake: true })}
              >
                {photoFor(item) ? (
                  <img
                    src={
                      previewUrls.current.get(String(item.photoUploadId)) ||
                      `${photoFor(item)}${String(photoFor(item)).startsWith("/api/capture/assets/") ? "?view=thumbnail" : ""}`
                    }
                    alt={item.name}
                    loading="lazy"
                  />
                ) : null}
                <Camera size={16} />
              </button>
              <button
                className="pe-edit pe-item-info"
                disabled={locked}
                onClick={() => setEditor(`line:${index}`)}
              >
                <strong className="pe-item-code">
                  {posted ? String(item.supplierCode || "Supplier code not provided") : (item.name || String(item.supplierCode || "Item name not read"))}
                </strong>

                <small>
                  {number(item.qty)}{" "}
                  {String(item.unit || "pcs")} × {money(number(item.rate))}
                </small>
              </button>
              <div className="pe-item-right">
                {view==='review'?<><span className="pe-item-amount">{money(item.taxable)}</span><span className={`pe-tag ${item.pid&&!item.purchaseNewItem?'matched':''}`}>{item.pid&&!item.purchaseNewItem?'Existing':'New item'}</span></>:<>
                {item.pid ? <PassportButton productId={String(item.pid)} returnLabel="Back to invoice">View item</PassportButton> : null}
                <span className="pe-item-amount">{money(item.taxable)}</span>
                <PhotoAnalysisState compact profileId={String(item.clothingProfileId||catalogPhotos.find(p=>p.productId===item.pid)?.profileId||'')} photo={photoFor(item)} upload={String(item.visualUploadStatus||'')}/>
                {item.visualUploadStatus === "uploading" ? (
                  <small>Saved on device · uploading</small>
                ) : null}
                {item.visualUploadStatus === "failed" ? (
                  <button
                    className="pe-link"
                    onClick={() => {
                      void purchasePhotos(photoScope)
                        .then((rows) => {
                          const row = rows.find(
                            (x) => x.id === item.photoUploadId,
                          );
                          if (row) void uploadItem(row);
                          else
                            setNotice(
                              "This photo is unavailable on this device. Please retake it.",
                            );
                        })
                        .catch(() =>
                          setNotice(
                            "Device photos unavailable. Retry without clearing browser data.",
                          ),
                        );
                    }}
                  >
                    Retry photo upload
                  </button>
                ) : null}
                {!posted&&doc.h.purchase_stage!=='received'?<button className="pe-link pe-destructive" aria-label={`Remove ${item.name} from draft`} onClick={()=>setRemoveLine(item.id)}><Trash2 size={16}/></button>:null}
                </>}
              </div>
            </div>
          ))}
          {!locked && view!=='review' ? (
            <button
              className="pe-link"
              onClick={() =>
                p.update((d) => {
                  d.lines.push({
                    id: crypto.randomUUID(),
                    pid: "",
                    name: "New item",
                    code: "",
                    supplierCode: "",
                    qty: 1,
                    rate: 0,
                    unit: "pcs",
                    gst: 5,
                    purchaseNewItem: true,
                  });
                })
              }
            >
              + Add item
            </button>
          ) : null}
          <button
            className="pe-edit pe-transport"
            disabled={locked}
            onClick={() => setEditor("transport")}
          >
            <strong>Transport and delivery</strong>
            <dl>
              {view==='review'?<>
                <div><dt>Transporter</dt><dd>{[doc.h.transporter,doc.h.lr_no&&`LR ${doc.h.lr_no}`,transportDate(doc.h.lr_date)].filter(Boolean).join(' · ')||'—'}</dd></div>
                <div><dt>Vehicle</dt><dd>{[doc.h.vehicle,doc.h.parcels&&`${doc.h.parcels} packages`,doc.h.weight&&`${doc.h.weight} kg`].filter(Boolean).join(' · ')||'—'}</dd></div>
                {doc.h.eway?<div><dt>E-way bill</dt><dd>{String(doc.h.eway)}</dd></div>:null}
              </>:transport.map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{String(doc.h[key] || "—")}</dd>
                </div>
              ))}
            </dl>
          </button>
          <button
            className="pe-edit"
            disabled={locked}
            onClick={() => setEditor("totals")}
          >
            <div className="pe-totals">
              <div className="pe-total-row">
                <span>Items amount</span>
                <span>{amount(t.goodsTaxable)}</span>
              </div>
              {[
                ["Freight", number(doc.h.freight)],
                ["Packing", number(doc.h.packing)],
                ["Other charges", number(doc.h.other_ch)],
                ["Overall discount", -number(doc.h.discount_ch)],
              ].map(([label, value]) =>
                value || label === "Freight" ? (
                  <div className="pe-total-row" key={label}>
                    <span>{label}</span>
                    <span>{amount(Number(value))}</span>
                  </div>
                ) : null,
              )}
              <div className="pe-total-row taxable">
                <span>Taxable value</span>
                <span>{amount(t.taxable)}</span>
              </div>
              {(invoiceInterstate(doc)
                ? [["IGST", t.igst]]
                : [
                    ["CGST", t.cgst],
                    ["SGST", t.sgst],
                  ]
              ).map(([label, value]) => (
                <div className="pe-total-row" key={label}>
                  <span>{label}</span>
                  <span>{amount(Number(value))}</span>
                </div>
              ))}
              <div className="pe-total-row">
                <span>Round off</span>
                <span>{amount(t.round)}</span>
              </div>
              <div className="pe-total-row pe-net">
                <span>Net amount</span>
                <span>{money(t.net)}</span>
              </div>
            </div>
          </button>
        </article>
        {doc.sourceUrl ? (
          <a
            className="pe-link"
            href={doc.sourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            View original invoice
          </a>
        ) : null}
      </div>
      <footer className="pe-footer">
        {view==='invoice'?<button className="pe-primary" onClick={()=>setView('items')}>Continue to items</button>:null}
        {view!=='invoice'?<>
        <p role="status">
          {posted
            ? opened
              ? "Posted · sharing opened (delivery not confirmed)"
              : "Posted · saved in Threadflo"
            : errors.length
              ? `${errors.length} to check before posting`
              : "Everything checked"}
        </p>
        {!posted && errors.length ? (
          <details>
            <summary>Review required details</summary>
            {errors.map((e) => (
              <p key={e}>{e}</p>
            ))}
          </details>
        ) : null}
        {posted ? (
          <div className="pe-actions">
            <button className="pe-secondary" onClick={() => setSharing(true)}>
              Share again
            </button>
            <button className="pe-primary" onClick={p.onClose}>
              Go home
            </button>
          </div>
        ) : (
          <>
            <button
              className="pe-primary"
              disabled={p.busy || errors.length > 0}
              onClick={() => void postAndShare()}
            >
              {p.busy ? "Posting…" : `Share & Post · ${money(t.net)}`}
            </button>
            <button className="pe-link" disabled={p.busy} onClick={p.onClose}>
              Save draft & leave · no upload wait
            </button>
          </>
        )}
        </>:null}
      </footer>
      {editor ? (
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
                  const i = Number(editor.split(":")[1]),
                    l = doc.lines[i];
                  return l ? (
                    <>
                      {photoFor(l)?<img className="pe-detail-photo" src={photoFor(l)} alt={l.name}/>:null}
                      <ClothingEnrichment beforeUpload={p.ensureDraftSaved} name={l.code} target={{entity:String(doc.h.company_entity_id||src.activeEntityId),mode:'product',targetType:l.pid?'product':'draft',targetId:String(l.pid||doc.id),lineId:l.pid?'main':l.id}} profileId={String(l.clothingProfileId||'')} onProfile={id=>p.update(d=>{const line=d.lines.find(x=>x.id===l.id);if(line)line.clothingProfileId=id;})} onPhoto={url=>p.update(d=>{const line=d.lines.find(x=>x.id===l.id);if(line)line.photo=url;})}/>
                      {[

                        ["supplierCode", "Supplier code"],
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
                            readOnly={key === "code" && Boolean(l.pid)}
                            value={String(l[key] ?? "")}
                            type={
                              ["qty", "rate", "gst"].includes(key)
                                ? "number"
                                : "text"
                            }
                            step="any"
                            onChange={(e) =>
                              p.update((d) => {
                                d.lines[i][key] = e.target.value;
                                if (key === "supplierCode") {
                                  const one = { ...d, lines: [d.lines[i]] };
                                  src.mapItems(one);
                                  // Re-map once the supplier's catalogue is loaded (no-op if it was).
                                  const lineId = d.lines[i].id;
                                  void src.prepareSupplier(String(d.h.party || ""), String(d.h.company_entity_id || src.activeEntityId))
                                    .then(() => latest.current.update((next) => {
                                      const line = next.lines.find((l) => l.id === lineId);
                                      if (line) latest.current.source.mapItems({ ...next, lines: [line] });
                                    }))
                                    .catch(() => undefined);
                                }
                                if (["qty", "rate"].includes(key))
                                  delete d.lines[i].ocrUnresolved;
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
      {actions?<Sheet title="Invoice actions" onClose={()=>setActions(false)}><div className="pe-action-menu pe-design">{!posted&&doc.h.purchase_stage!=='received'?<><button onClick={()=>{setActions(false);setEditor('invoice');}}>Edit invoice details</button><button onClick={()=>{setActions(false);setCamera({upload:true,retake:true});}}>Replace uploaded invoice</button><button onClick={()=>{setActions(false);void (async()=>{try{const pages=JSON.parse(String(doc.h.capture_pages||'[]'));if(!pages.length)throw Error('No saved invoice source to read.');const requestId=String(doc.h.invoice_reread_request||crypto.randomUUID());p.update(d=>{d.h.invoice_reread_request=requestId;});const run=await captureJSON('/api/capture/invoices/start',{target:{entity:String(doc.h.company_entity_id||src.activeEntityId),mode:'invoice',targetType:'draft',targetId:doc.id},assetIds:pages.map((x:{id:string})=>x.id),requestId});p.update(d=>{d.h.capture_run=String(run.id);delete d.h.invoice_reread_request;});setManual(false);}catch(e){setNotice(e instanceof Error?e.message:'Could not read invoice.');}})();}}>Read invoice again</button></>:<><p>This purchase has received or posted effects. A reversal retains the original invoice and records a supplier credit; payments require reconciliation.</p><a href={`/purchase/reverse?against=${encodeURIComponent(String(doc.recordId||doc.h.purchase_id||doc.id))}`}>Return / reverse purchase</a></>}{doc.sourceUrl?<a href={doc.sourceUrl} target="_blank" rel="noreferrer" download>Download invoice</a>:null}{!posted&&doc.h.purchase_stage!=='received'?<button className="pe-destructive" onClick={()=>{setActions(false);void p.ensureDraftSaved().then(()=>setDiscard(true)).catch(e=>setNotice(e.message));}}>Delete draft</button>:null}</div></Sheet>:null}
      {discard?<DiscardDraft draftKey={draftKey} id={doc.id} label={String(doc.h.bill_no||'Unnumbered invoice')} onClose={()=>setDiscard(false)} onDone={()=>{window.location.assign('/purchase');}}/>:null}
      {removeLine?<div className="pe-modal-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="remove-line-title" className="pe-confirm"><span className="pe-danger-icon"><Trash2/></span><h2 id="remove-line-title">Delete this item?</h2><strong>{doc.lines.find(l=>l.id===removeLine)?.name}</strong><p>This removes the line from this purchase draft, not from Item Master. The invoice total and original evidence are retained.</p><div className="pe-actions"><button autoFocus className="pe-secondary" onClick={()=>setRemoveLine(null)}>Cancel</button><button className="pe-danger" onClick={()=>{p.update(d=>{d.lines=d.lines.filter(l=>l.id!==removeLine);d.history.unshift({title:'Draft item removed',detail:'Source invoice and expected total retained.'});});setRemoveLine(null);setEditor(null);}}>Delete item</button></div></section></div>:null}
      {sharing ? (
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
                  <a
                    className="pe-link"
                    key={l.id}
                    href={l.photo}
                    download={`${l.code}.jpg`}
                  >
                    Download photo {i + 1} · {l.code}
                  </a>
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
