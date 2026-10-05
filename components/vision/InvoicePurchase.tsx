"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Upload, Keyboard, CheckCircle2, AlertTriangle } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { lineAmounts, reviewInvoice, type Invoice, type InvoiceLine } from "@/lib/vision/contracts";
import { duplicatePurchases, matchItem, matchSupplier } from "@/lib/vision/matching";
import { visionRequest, type UploadedDocument } from "@/lib/vision/client";
import {startInvoiceIngestion} from '@/lib/vision/ingestion-client';
import {useAuth} from '@/lib/auth';
import { DocumentCapture, visionButton, visionInput } from "./DocumentCapture";
import { DocumentCleanup, type PageTransform } from "./DocumentCleanup";
import { draftPostingKey } from "@/lib/vision/draft-review";

export type InvoiceDraft = { ingestionId?:string;ingestionScope?:string;uploadStatus?:string;invoice?: Invoice; document?: UploadedDocument; extractionId?: string; supplierId?: string; links?: Record<number, string>; source?: "invoice_capture" | "invoice_upload"; savedId?: string; draftId?: string; revision?: number; restoring?: boolean };
export function InvoicePurchase({ draft, onDraft, onManual }: { draft: InvoiceDraft; onDraft: (draft: InvoiceDraft) => void; onManual: () => void }) {
  const s = useOSStore();
  const auth=useAuth();
  const [capture, setCapture] = useState<"camera" | "upload" | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [reviewed, setReviewed] = useState(false);
  const [duplicateOverride, setDuplicateOverride] = useState(false);
  const [creating, setCreating] = useState<number | null>(null);
  const [category, setCategory] = useState("");
  const [itemType, setItemType] = useState("");
  const [drafts, setDrafts] = useState<Array<{ id: string; invoice_json: Invoice }>>([]);
  const [notice, setNotice] = useState("");
  const [provenance, setProvenance] = useState<Record<string, { source: string; value: unknown; original_value: unknown }>>({});
  const latest = useRef(draft); latest.current = draft;
  const supplierId = draft.supplierId || "";
  const invoice = draft.invoice;
  const patch = useCallback((next: Partial<InvoiceDraft>) => { latest.current = { ...latest.current, ...next }; onDraft(latest.current); },[onDraft]);
  const edit = (next: Invoice) => { patch({ invoice: next }); setReviewed(false); setDuplicateOverride(false); };
  const issues = invoice ? reviewInvoice(invoice) : [];
  const blocking = issues.filter(issue => issue.field !== "confidence" && !issue.field.endsWith(".hsn_sac") && issue.message !== "Quantity and rate need review");
  const duplicates = invoice ? duplicatePurchases(invoice, supplierId, s.purchases) : [];
  const linked = (index: number) => draft.links?.[index] ?? (invoice ? matchItem(invoice.items[index], supplierId, s.itemMasters).exact?.id || "" : "");
  useEffect(() => {
    if (!draft.extractionId || draft.invoice || draft.savedId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await visionRequest<{ status: string;extractionStatus?:string;uploadStatus?:string;document?:UploadedDocument; normalized_extraction_json: Invoice | null; error?: string }>(draft.ingestionId?`/api/vision/ingestions/${draft.ingestionId}`:`/api/vision/extractions/${draft.extractionId}`);
        if (cancelled) return;
        if(draft.ingestionId){result.status=result.extractionStatus==='completed'?'needs_review':result.extractionStatus||'waiting_for_source';if(result.uploadStatus!==latest.current.uploadStatus)patch({uploadStatus:result.uploadStatus,document:result.document});}
        if (result.status === "failed") { setFailed(true); setError(result.error || "Please upload a clearer invoice."); return; }
        if (result.normalized_extraction_json && ["ready", "needs_review"].includes(result.status)) {
          const next = result.normalized_extraction_json;
          setError("");
          onDraft({ ...latest.current, invoice: next, supplierId: matchSupplier(next.supplier, s.parties).exact?.id || "" });
          console.info('[invoice-ingestion-ui]',{event:'review_ready',id:draft.extractionId,at:new Date().toISOString()});
          return;
        }
        timer = setTimeout(poll, 1800);
      } catch { if (!cancelled) { setError("Connection interrupted. Your uploaded invoice is safe; checking again shortly."); timer = setTimeout(poll, 5000); } }
    }
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [draft.extractionId, draft.ingestionId, draft.invoice, draft.savedId, s.parties, onDraft, patch, retryCount]);
  const [needsCleanup, setNeedsCleanup] = useState(false);
  async function loadDrafts() {
    try { const result = await visionRequest<{ drafts: typeof drafts }>("/api/invoices/drafts"); setDrafts(result.drafts); setNotice(result.drafts.length ? "Choose a saved draft below." : "No saved drafts."); }
    catch (e) { setError(e instanceof Error ? e.message : "Drafts unavailable"); }
  }
  async function openDraft(id: string) {
    if (busyRef.current) return;
    if (invoice && !window.confirm("Open another draft? Save your current edits first; unsaved edits will be replaced.")) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      const result = await visionRequest<{ draft: { id: string; revision: number; status: string; invoice_json: Invoice; links_json: Record<number, string>; supplier_id: string; extraction_id: string; provenance_json: typeof provenance }; document?: UploadedDocument }>(`/api/invoices/drafts?id=${id}`);
      const row = result.draft;
      setProvenance(row.provenance_json || {});
      onDraft({ invoice: row.invoice_json, links: row.links_json, supplierId: row.supplier_id, extractionId: row.extraction_id, document: result.document, draftId: row.id, revision: row.revision, source: "invoice_upload", savedId: row.status === "posted" ? "posted" : undefined });
      setReviewed(false); setDuplicateOverride(false); setDrafts([]); setNotice(""); setCapture(null); setNeedsCleanup(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open draft"); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function persistDraft() {
    const current = latest.current;
    const id = current.draftId || crypto.randomUUID();
    // Retain the identifier even after a lost response, avoiding duplicate inserts.
    patch({ draftId: id });
    const result = await visionRequest<{ id: string; revision: number; provenance: typeof provenance }>("/api/invoices/drafts", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        id, revision: current.revision, document_id: current.document?.id, extraction_id: current.extractionId,
        supplier_id: current.supplierId, invoice: current.invoice,
        links: Object.fromEntries((current.invoice?.items || []).map((_, i) => [i, linked(i)])),
      }),
    });
    patch({ draftId: result.id, revision: result.revision });
    setProvenance(result.provenance);
    return result.id;
  }
  async function saveDraft(goHome = false) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try { await persistDraft(); setNotice("Draft saved. You can leave and reopen it from Saved drafts. Nothing has been posted."); if (goHome) window.location.assign("/"); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save draft"); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function read(files: File[]) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(""); setFailed(false);
    try {
      const id=latest.current.ingestionId||crypto.randomUUID();
      const scope=latest.current.ingestionScope||`${s.businessGroup.id}:${auth.user?.id||s.activeUser.id}:${s.activeEntityId}:legacy-invoice`;
      patch({ingestionId:id,ingestionScope:scope,uploadStatus:'uploading',source:capture==='camera'?'invoice_capture':'invoice_upload'});
      await startInvoiceIngestion(files,{entity:s.activeEntityId,mode:'invoice',targetType:'draft',targetId:id},scope,reserved=>patch({extractionId:reserved}),id);
      patch({uploadStatus:'ready'});
      setNeedsCleanup(false);
      setCapture(null);
    } catch (reason) { patch({uploadStatus:'failed'});setError(reason instanceof Error ? reason.message : "Upload failed. Please retry."); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function applyCleanupAndExtract(transforms: PageTransform[] | null) {
    if (!draft.document || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError("");
    try {
      if (transforms && transforms.length) {
        await visionRequest("/api/vision/documents/cleanup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document_id: draft.document.id, transforms }) });
      }
      const job = await visionRequest<{ id: string }>("/api/vision/documents/extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document_id: draft.document.id, document_type: "purchase_invoice" }) });
      onDraft({ ...latest.current, extractionId: job.id });
      setNeedsCleanup(false);
    } catch (e) { setError(e instanceof Error ? e.message : "Cleanup failed."); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function save() {
    if(draft.ingestionId&&draft.uploadStatus!=='ready'){setError('Finishing secure upload. You can review and save a draft meanwhile.');return;}
    if (busyRef.current || !invoice || !supplierId || blocking.length || !reviewed || (duplicates.length && !duplicateOverride)) return;
    if (invoice.items.some((_, index) => !linked(index))) { setError("Link or create all items first."); return; }
    busyRef.current = true; setBusy(true); setError("");
    try {
      const draftId = await persistDraft();
      const result = await s.submitOperationalForm("purchase_entry", {
        idempotency_key: draftPostingKey(draftId),
        supplier_id: supplierId, invoice_number: invoice.invoice.invoice_number, invoice_date: invoice.invoice.invoice_date,
        gstin_supplier: invoice.supplier.gstin, reviewed_invoice: invoice, create_missing_passports: true,
        lines: invoice.items.map((line, i) => ({ raw_description: line.description, item_master_id: linked(i), supplier_item_code: line.supplier_item_code, quantity: line.quantity, rate: line.rate, unit: line.unit, category: s.itemMasters.find(item => item.id === linked(i))?.category || "Item", gst_rate: lineAmounts(line).gst, hsn_code: line.hsn_sac })),
        attachments: draft.document?.files.map(file => ({ media_url: file.url, media_type: file.mime === "application/pdf" ? "pdf" : "image", purpose: "invoice", file_name: file.name })),
        ocr_payload: { created_from: draft.source, document_id: draft.document?.id, extraction_id: draft.extractionId, reviewed_invoice: invoice, duplicate_override: duplicateOverride, reviewed_by: s.activeUser.id, reviewed_at: new Date().toISOString() },
      });
      patch({ savedId: String((result.primaryRecord as { purchaseId?: string })?.purchaseId || "saved") });
      // A failed acknowledgement never causes a second post; GET also checks the commit ledger.
      try { await visionRequest("/api/invoices/drafts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: draftId }) }); }
      catch { /* The purchase is committed; reopening reconciles its status from the ledger. */ }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Purchase could not be saved."); }
    finally { busyRef.current = false; setBusy(false); }
  }
  function createItem() {
    if (creating === null || !invoice || !supplierId || !category || !itemType) return;
    const line = invoice.items[creating];
    const item = s.createItemMaster({ item_name: line.description || "New item", supplier_id: supplierId, supplier_item_code: line.supplier_item_code, supplier_item_description: line.description, category, item_type: itemType, hsn_sac: line.hsn_sac, default_unit: line.unit, default_rate: line.rate, current_stock_quantity: 0 });
    if (item) { patch({ links: { ...draft.links, [creating]: item.id } }); setCreating(null); }
  }
  if (draft.restoring) return <p role="status">Restoring your saved draft…</p>;
  if (draft.savedId) return <div className="grid gap-3"><CheckCircle2 className="text-sage" /><h3 className="font-semibold">Purchase saved</h3><p className="text-sm">The invoice is attached to the same Purchase Entry used in Laptop mode.</p><button className={visionButton} onClick={() => { onDraft({}); setReviewed(false); setDuplicateOverride(false); setProvenance({}); setNotice(""); }}>New Purchase</button></div>;
  return <div className="grid gap-3">
    <button className={visionButton} disabled={busy} onClick={loadDrafts}>Saved drafts</button>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {drafts.map(row => <button key={row.id} className={visionButton} disabled={busy} onClick={() => openDraft(row.id)}>Resume {row.invoice_json?.invoice?.invoice_number || "Untitled invoice"} · {row.invoice_json?.supplier?.name || "Supplier not selected"}</button>)}
    {error && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">{error}</p>}
    {draft.ingestionId&&<p role="status" className="text-sm text-muted">{draft.uploadStatus==='ready'?'Saved securely':draft.uploadStatus==='failed'?'Secure upload needs retry; the original is retained on this device.':'Saving securely…'}</p>}
    {draft.ingestionId&&draft.uploadStatus!=='ready'&&!busy&&<button className={visionButton} onClick={()=>void read([])}>Resume secure upload</button>}
    {!invoice && !draft.extractionId && !capture && <><p className="text-sm text-muted">How do you want to add this purchase?</p>{([ ["camera", Camera, "Scan Invoice", "Take a photo or scan multiple pages"], ["upload", Upload, "Upload Invoice", "Choose a PDF or invoice images"] ] as const).map(([key, Icon, title, detail]) => <button key={key} className={`${visionButton} flex items-center gap-3 text-left`} onClick={() => setCapture(key)}><Icon size={22} /><span>{title}<span className="block text-xs font-normal text-muted">{detail}</span></span></button>)}<button className={`${visionButton} flex items-center gap-3`} onClick={onManual}><Keyboard size={22} />Enter Manually</button></>}
    {capture && !draft.extractionId && <><DocumentCapture initialCamera={capture === "camera"} busy={busy} onContinue={read} /><button className={visionButton} disabled={busy} onClick={onManual}>Enter Manually</button></>}
    {needsCleanup && draft.document && !draft.extractionId && (
      <DocumentCleanup
        busy={busy}
        pages={draft.document.files.map((f, i) => ({ index: i, url: f.url, name: f.name, mime: f.mime }))}
        onApply={(t) => { void applyCleanupAndExtract(t); }}
        onSkip={() => { void applyCleanupAndExtract(null); }}
      />
    )}
    {draft.extractionId && !invoice && <div role="status" className="grid gap-3 rounded-xl border border-[#d8cdbc] bg-white p-4"><h3 className="font-semibold">{failed ? "Invoice needs another attempt" : "Reading invoice…"}</h3><p className="text-sm text-muted">Checking supplier, line items and totals. You can use other screens while this completes.</p>{failed && <button className={visionButton} onClick={async () => { try { await visionRequest(`/api/vision/extractions/${draft.extractionId}`, { method: "POST" }); setFailed(false); setError(""); setRetryCount(count => count + 1); } catch (e) { setError(e instanceof Error ? e.message : "Retry failed"); } }}>Retry reading</button>}<button className={visionButton} onClick={() => { onDraft({}); setCapture("upload"); setFailed(false); }}>Upload different file</button><button className={visionButton} onClick={onManual}>Enter Manually</button></div>}
    {invoice && <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <h3 className="text-lg font-semibold">Review Purchase</h3>
      <p className="text-xs text-muted">OCR confidence: {Math.round(invoice.confidence.overall * 100)}%. Low-confidence values may be inferred or misread. Item matches are suggestions until you confirm. Your corrections are retained in the saved draft alongside the extracted values.</p>
      <section className="grid gap-2 rounded-xl border border-[#d8cdbc] bg-white p-3"><label className="text-sm font-semibold">Supplier<select className={visionInput} value={supplierId} onChange={e => { patch({ supplierId: e.target.value, links: {} }); setReviewed(false); }}><option value="">Choose supplier for {invoice.supplier.name || "this invoice"}</option>{s.parties.filter(p => p.party_type === "supplier").map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>{!supplierId && <><p className="text-xs text-muted">{matchSupplier(invoice.supplier, s.parties).candidates.length ? "Possible matches found. Confirm the correct supplier." : "New supplier detected. Choose an existing supplier or create one."}</p><button className={visionButton} onClick={() => { const created = s.createExternalParty({ name: invoice.supplier.name || "New supplier", party_type: "supplier", phone: invoice.supplier.phone || undefined, gstin: invoice.supplier.gstin || undefined, location: invoice.supplier.state || undefined, notes: "Created after invoice review" }); if (created) patch({ supplierId: created.id }); }}>Create Supplier</button></>}
      <label className="text-sm">Supplier name<input className={visionInput} value={invoice.supplier.name || ""} onChange={e => edit({ ...invoice, supplier: { ...invoice.supplier, name: e.target.value || null } })} /></label><label className="text-sm">Invoice number<input className={visionInput} value={invoice.invoice.invoice_number || ""} onChange={e => edit({ ...invoice, invoice: { ...invoice.invoice, invoice_number: e.target.value } })} /></label><label className="text-sm">Invoice date<input type="date" className={visionInput} value={invoice.invoice.invoice_date || ""} onChange={e => edit({ ...invoice, invoice: { ...invoice.invoice, invoice_date: e.target.value } })} /></label><label className="text-sm">Supplier GSTIN<input className={visionInput} value={invoice.supplier.gstin || ""} onChange={e => edit({ ...invoice, supplier: { ...invoice.supplier, gstin: e.target.value.toUpperCase() || null } })} /></label></section>
      <p className="text-sm font-semibold">{invoice.items.length} items detected · {invoice.items.filter((_, i) => linked(i)).length} linked</p>
      {invoice.items.map((line, index) => {
        const lineIssues = issues.filter(issue => issue.field === `items.${index}` || issue.field.startsWith(`items.${index}.`));
        const changeLine = (next: InvoiceLine) => edit({ ...invoice, items: invoice.items.map((l, i) => i === index ? next : l) });
        return <section key={index} className="grid gap-2 rounded-xl border border-[#d8cdbc] bg-white p-3"><div className="flex items-start gap-2">{linked(index) && !lineIssues.length ? <CheckCircle2 size={18} className="text-sage" /> : <AlertTriangle size={18} className="text-amber-600" />}<div><p className="font-semibold">{line.description || "Unreadable item"}</p><p className="text-xs text-muted">{line.supplier_item_code} · {line.quantity ?? "?"} {line.unit} × ₹{line.rate ?? "?"}</p></div></div>
          {lineIssues.map((issue, i) => <p key={i} className="text-xs text-amber-800">{issue.message}</p>)}
          <p className="text-xs text-muted">Source page {line.page_number ?? "unknown"} · OCR confidence {Math.round(line.confidence * 100)}% · {linked(index) ? "Item Master matched / selected" : "No Item Master link"}</p>
          <button className={visionButton} onClick={() => {
            if (!window.confirm("Remove this incorrectly extracted row? The original invoice is retained.")) return;
            const links = Object.fromEntries(invoice.items.flatMap((_, i) => i === index ? [] : [[i > index ? i - 1 : i, linked(i)]]));
            edit({ ...invoice, items: invoice.items.filter((_, i) => i !== index) }); patch({ links });
          }}>Remove row</button>
          {!linked(index) && <p className="text-sm text-amber-800">Item not linked — choose an existing item or create one.</p>}
          <select aria-label={`Link item ${index + 1}`} className={visionInput} value={linked(index)} onChange={e => { patch({ links: { ...draft.links, [index]: e.target.value } }); setReviewed(false); }}><option value="">Link Existing</option>{s.itemMasters.map(item => <option key={item.id} value={item.id}>{item.item_name} · {item.supplier_item_code}</option>)}</select>
          {!linked(index) && <button className={visionButton} disabled={!supplierId} onClick={() => { setCreating(index); setCategory(""); setItemType(""); }}>Create Item</button>}
          <details open={lineIssues.some(issue => issue.message !== "Quantity and rate need review" && !issue.field.endsWith("hsn_sac"))}><summary className="cursor-pointer text-sm text-sageDark">Review / edit details</summary><div className="mt-2 grid grid-cols-2 gap-2">{(["description", "unit", "hsn_sac"] as const).map(key => <label key={key} className="text-xs">{key.replaceAll("_", " ")}<input className={visionInput} value={line[key] || ""} onChange={e => changeLine({ ...line, [key]: e.target.value || null })} /></label>)}{(["quantity", "rate", "discount_percent", "discount_amount", "gst_percent", "cgst_percent", "sgst_percent", "igst_percent", "tax_amount", "line_amount"] as const).map(key => <label key={key} className="text-xs">{key.replaceAll("_", " ")}<input type="number" step="any" min="0" className={visionInput} value={line[key] ?? ""} onChange={e => changeLine({ ...line, [key]: e.target.value === "" ? null : Number(e.target.value) })} /></label>)}</div></details>
        </section>;
      })}
      <button className={visionButton} onClick={() => edit({ ...invoice, items: [...invoice.items, {
        description: null, supplier_item_code: null, hsn_sac: null, quantity: null, unit: "pcs", rate: null,
        discount_percent: null, discount_amount: null, gst_percent: null, cgst_percent: null, sgst_percent: null,
        igst_percent: null, tax_amount: null, line_amount: null, page_number: null, confidence: 0,
      }] })}>Add missing invoice row</button>
      <details className="rounded-xl border border-[#d8cdbc] bg-white p-3" open={blocking.some(issue => issue.field.startsWith("totals"))}><summary className="cursor-pointer font-semibold">Invoice total · ₹{invoice.totals.grand_total ?? "—"}</summary><div className="mt-2 grid gap-2">{(["subtotal", "discount", "tax", "rounding", "grand_total"] as const).map(key => <label key={key} className="text-sm">{key.replaceAll("_", " ")}<input type="number" step="any" className={visionInput} value={invoice.totals[key] ?? ""} onChange={e => edit({ ...invoice, totals: { ...invoice.totals, [key]: e.target.value === "" ? null : Number(e.target.value) } })} /></label>)}</div></details>
      {blocking.length > 0 && <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm">{blocking.map((issue, i) => <p key={i}>{issue.message}</p>)}{invoice.quality_issues.length > 0 && <button className={visionButton} onClick={() => { onDraft({}); setCapture("camera"); }}>Retake invoice</button>}</div>}
      {duplicates.length > 0 && <section className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm"><h4 className="font-semibold">Possible duplicate invoice</h4>{duplicates.map(p => <p key={p.id}>{p.invoice_number} · {p.invoice_date} · ₹{p.total}</p>)}<label className="mt-2 flex gap-2"><input type="checkbox" checked={duplicateOverride} onChange={e => setDuplicateOverride(e.target.checked)} />I reviewed the existing purchase and want to continue anyway</label></section>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />I have reviewed the supplier, item links and any uncertain quantities, rates or missing HSN values.</label>
      <div className="flex flex-wrap gap-2">
        <button className={`${visionButton} !bg-sage !text-white`} disabled={busy || Boolean(draft.ingestionId&&draft.uploadStatus!=='ready') || !reviewed || !!blocking.length || !supplierId || invoice.items.some((_, i) => !linked(i)) || (!!duplicates.length && !duplicateOverride)} onClick={save}>{draft.ingestionId&&draft.uploadStatus!=='ready'?'Finishing secure upload…':busy ? "Saving…" : "Save Purchase"}</button>
        <button className={visionButton} disabled={busy} onClick={() => saveDraft()}>Save as Draft</button>
        <button className={visionButton} disabled={busy} onClick={() => saveDraft(true)}>Save draft & Home</button>
      </div>
      {Object.keys(provenance).length > 0 && <details className="text-xs"><summary>Last saved field history (save again to include new edits)</summary>{Object.entries(provenance).filter(([, value]) => value.source !== "extracted").map(([field, value]) => <p key={field}>{field}: {value.source.replaceAll("_", " ")} · {String(value.original_value ?? "missing")} → {String(value.value ?? "missing")}</p>)}</details>}
    </fieldset>}
    {draft.document?.files.map((file, i) => <a key={file.url} href={file.url} target="_blank" rel="noopener noreferrer" className={`${visionButton} text-center`}>View Original Invoice{draft.document!.files.length > 1 ? ` · page ${i + 1}` : ""}</a>)}
    {creating !== null && invoice && <div role="dialog" aria-modal="true" aria-label="Create invoice item" className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-3"><section className="grid max-h-[85vh] w-full max-w-md gap-3 overflow-auto rounded-2xl bg-paper p-5"><h3 className="text-lg font-semibold">New Item</h3><p>{invoice.items[creating].description}</p><p className="text-xs text-muted">Supplier code: {invoice.items[creating].supplier_item_code} · {invoice.items[creating].unit} · ₹{invoice.items[creating].rate}</p><label className="text-sm">Category<input list="invoice-categories" className={visionInput} value={category} onChange={e => setCategory(e.target.value)} /></label><datalist id="invoice-categories">{Array.from(new Set(s.itemMasters.map(i => i.category))).map(c => <option key={c} value={c} />)}</datalist><label className="text-sm">Product type<input list="invoice-types" className={visionInput} value={itemType} onChange={e => setItemType(e.target.value)} /></label><datalist id="invoice-types">{Array.from(new Set(s.itemMasters.map(i => i.item_type))).map(c => <option key={c} value={c} />)}</datalist><p className="text-xs text-muted">Creates the Item Master now. Stock and its product history are created only when this purchase is saved.</p><button className={visionButton} disabled={!category.trim() || !itemType.trim()} onClick={createItem}>Create and link item</button><button className={visionButton} onClick={() => setCreating(null)}>Cancel</button></section></div>}
  </div>;
}
