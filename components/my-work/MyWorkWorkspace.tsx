"use client";

import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, ChevronDown, Paperclip, Plus, Search, X } from "lucide-react";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { ProductPassportOSMode } from "@/components/os/ProductPassportOSMode";
import { useOSStore } from "@/lib/os-store";
import { operationalForms, type OperationalFormDefinition, type OperationalFormKey } from "@/lib/operational-form-registry";
import { getWorkerWorkflowDefinitions, isWorkerOperationalFormKey, WORKER_OPERATIONAL_FORM_KEYS, type WorkerOperationalFormKey } from "@/lib/operational-workflows";
import { getProductDisplayCode } from "@/lib/business-product-codes";
import type { ProductMedia } from "@/lib/os-types";

type WorkerFormKey = WorkerOperationalFormKey;

type WorkerFormCategory = "purchase" | "production" | "sales";
type WorkspaceState = { type: "form"; formKey: WorkerFormKey } | { type: "product"; productId: string };
type WorkerAttachment = { media_url: string; media_type: ProductMedia["media_type"]; file_name?: string | null };

const DEFAULT_FORM_KEY: WorkerFormKey = "invoice_upload";
const LAST_FORM_STORAGE_PREFIX = "satvaseekr:last_opened_operational_form_key";
const SHORTCUT_STORAGE_PREFIX = "satvaseekr-worker-form-shortcuts";

const DEFAULT_SHORTCUTS: WorkerFormKey[] = ["invoice_upload", "job_issue", "sales_invoice"];

const WORKER_MENUS = (["purchase", "production", "sales"] as const).map((category) => ({
  category,
  label: category === "purchase" ? "Purchase" : category === "production" ? "Production" : "Sales",
  keys: getWorkerWorkflowDefinitions(category).map((definition) => definition.formKey).filter(isWorkerFormKey),
})) satisfies Array<{ category: WorkerFormCategory; label: string; keys: WorkerFormKey[] }>;

const FORMS_BY_KEY = new Map(operationalForms.map((form) => [form.form_key, form]));

function getWorkerForm(key: WorkerFormKey) {
  return FORMS_BY_KEY.get(key) as OperationalFormDefinition | undefined;
}

const WORKER_FORMS = WORKER_OPERATIONAL_FORM_KEYS.map(getWorkerForm).filter(Boolean) as OperationalFormDefinition[];

function storageKey(prefix: string, userId: string) {
  return `${prefix}:${userId}`;
}

function isWorkerFormKey(value: unknown): value is WorkerFormKey {
  return isWorkerOperationalFormKey(value);
}

function readLastFormKey(userId: string): WorkerFormKey {
  if (typeof window === "undefined") return DEFAULT_FORM_KEY;
  const stored = window.localStorage.getItem(storageKey(LAST_FORM_STORAGE_PREFIX, userId));
  return isWorkerFormKey(stored) ? stored : DEFAULT_FORM_KEY;
}

function writeLastFormKey(userId: string, key: WorkerFormKey) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey(LAST_FORM_STORAGE_PREFIX, userId), key);
}

function readShortcutKeys(userId: string): WorkerFormKey[] {
  if (typeof window === "undefined") return DEFAULT_SHORTCUTS;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey(SHORTCUT_STORAGE_PREFIX, userId)) || "null") as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_SHORTCUTS;
    return parsed.filter(isWorkerFormKey);
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

function writeShortcutKeys(userId: string, keys: WorkerFormKey[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey(SHORTCUT_STORAGE_PREFIX, userId), JSON.stringify(keys));
}

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): ProductMedia["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

function cardClass(extra = "") {
  return `rounded-2xl bg-card p-4 ring-1 ring-border/80 ${extra}`;
}

function inputClass() {
  return "min-h-10 rounded-xl bg-surface px-3 text-sm font-medium text-ink outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40";
}

function labelClass() {
  return "grid gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted";
}

function FormHeader({ form, status }: { form: OperationalFormDefinition; status?: string }) {
  return (
    <header className="mb-4 flex flex-col gap-2 border-b border-border/60 pb-3">
      <div>
        <h2 className="text-lg font-semibold text-ink">{form.label}</h2>
        <p className="mt-1 text-sm font-medium text-muted">{form.description}</p>
      </div>
      {status && <p className="rounded-xl bg-sageSoft px-3 py-2 text-sm font-semibold text-sageDark">{status}</p>}
    </header>
  );
}

function PrimaryButton({ children, disabled, onClick }: { children: React.ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-sage px-4 text-sm font-semibold text-white hover:bg-sageDark disabled:cursor-not-allowed disabled:bg-muted">
      {children}
    </button>
  );
}

function PurchaseInvoiceForm({ formKey, form }: { formKey: "invoice_upload" | "purchase_entry"; form: OperationalFormDefinition }) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const suppliers = s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));
  const firstSupplier = suppliers[0] || s.parties[0];
  const [attachment, setAttachment] = useState<WorkerAttachment | null>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState({
    supplierId: firstSupplier?.id || "",
    invoiceNumber: "",
    invoiceDate: new Date().toISOString().slice(0, 10),
    description: "Product line",
    supplierCode: "",
    category: "saree",
    quantity: "1",
    unit: "pcs",
    rate: "0",
    gstRate: "5",
    locationId: s.locations[0]?.id || "",
  });

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAttachment({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name });
    setStatus("Invoice file attached. Review fields before posting.");
  };

  const submit = async () => {
    if (!state.supplierId || !state.invoiceDate || !state.description.trim() || Number(state.quantity) <= 0) {
      setStatus("Supplier, invoice date, item description, and quantity are required.");
      return;
    }
    setSaving(true);
    setStatus("Posting purchase record...");
    try {
      const submission = await s.submitOperationalForm(formKey as OperationalFormKey, {
        supplier_id: state.supplierId,
        company_entity_id: s.activeEntityId,
        invoice_number: state.invoiceNumber || (formKey === "invoice_upload" ? `UPLOAD-${Date.now()}` : ""),
        invoice_date: state.invoiceDate,
        attachments: attachment ? [{ ...attachment, purpose: "invoice" }] : [],
        lines: [{
          supplier_code: state.supplierCode,
          raw_description: state.description,
          category: state.category,
          quantity: Number(state.quantity),
          unit: state.unit,
          rate: Number(state.rate || 0),
          gst_rate: Number(state.gstRate || 0),
          location_id: state.locationId,
        }],
      });
      const primary = submission.primaryRecord as { purchaseId?: string; lineCount?: number };
      setStatus(`Saved ${primary.purchaseId || "purchase entry"} with ${primary.lineCount || 1} line item.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save purchase entry.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Supplier<select className={inputClass()} value={state.supplierId} onChange={(e) => setState({ ...state, supplierId: e.target.value })}>{suppliers.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
        <label className={labelClass()}>Invoice number<input className={inputClass()} value={state.invoiceNumber} onChange={(e) => setState({ ...state, invoiceNumber: e.target.value })} /></label>
        <label className={labelClass()}>Invoice date<input type="date" className={inputClass()} value={state.invoiceDate} onChange={(e) => setState({ ...state, invoiceDate: e.target.value })} /></label>
        <label className={labelClass()}>Supplier item code<input className={inputClass()} value={state.supplierCode} onChange={(e) => setState({ ...state, supplierCode: e.target.value })} /></label>
        <label className={`${labelClass()} md:col-span-2`}>Item description<input className={inputClass()} value={state.description} onChange={(e) => setState({ ...state, description: e.target.value })} /></label>
        <label className={labelClass()}>Category<input className={inputClass()} value={state.category} onChange={(e) => setState({ ...state, category: e.target.value })} /></label>
        <label className={labelClass()}>Quantity<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
        <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
        <label className={labelClass()}>Rate<input type="number" className={inputClass()} value={state.rate} onChange={(e) => setState({ ...state, rate: e.target.value })} /></label>
        <label className={labelClass()}>GST %<input type="number" className={inputClass()} value={state.gstRate} onChange={(e) => setState({ ...state, gstRate: e.target.value })} /></label>
        <label className={labelClass()}>Location<select className={inputClass()} value={state.locationId} onChange={(e) => setState({ ...state, locationId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-surface"><Paperclip size={15} />{attachment ? attachment.file_name : "Attach invoice"}</button>
        <PrimaryButton disabled={saving} onClick={submit}>{saving ? "Saving..." : formKey === "invoice_upload" ? "Save invoice upload" : "Post purchase entry"}</PrimaryButton>
      </div>
    </section>
  );
}

function PurchaseReturnForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const firstPurchase = s.purchases[0];
  const firstLine = s.purchaseLines.find((line) => line.purchase_entry_id === firstPurchase?.id) || s.purchaseLines[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ purchaseId: firstPurchase?.id || "", itemCode: firstLine?.internal_code || firstLine?.supplier_code || firstLine?.product_id || "", quantity: "1", reason: "Quality/quantity mismatch" });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("purchase_return", {
        purchase_entry_id: state.purchaseId,
        item_code: state.itemCode,
        quantity: Number(state.quantity),
        reason: state.reason,
      });
      const primary = submission.primaryRecord as { returnId?: string };
      setStatus(`Purchase return saved: ${primary.returnId || "posted"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save purchase return.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-4">
        <label className={labelClass()}>Purchase<select className={inputClass()} value={state.purchaseId} onChange={(e) => setState({ ...state, purchaseId: e.target.value })}>{s.purchases.map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.invoice_number || purchase.id}</option>)}</select></label>
        <label className={labelClass()}>Item code<input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} /></label>
        <label className={labelClass()}>Quantity<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
        <label className={labelClass()}>Reason<input className={inputClass()} value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Post purchase return</PrimaryButton></div>
    </section>
  );
}

function JobIssueForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const product = s.products[0];
  const worker = s.parties.find((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)) || s.parties[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ partyId: worker?.id || "", itemCode: product?.id || "", quantity: "1", unit: "pcs", stage: "karigar", nextStage: "embroidered_fabric", dueDate: "", instructions: "Work as discussed. Return with product photo and slip." });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("job_issue", {
        party_id: state.partyId,
        stage: state.stage,
        expected_next_stage: state.nextStage,
        expected_return_date: state.dueDate,
        instructions: state.instructions,
        work_type: state.stage,
        lines: [{ item_code: state.itemCode, quantity: Number(state.quantity), unit: state.unit, rate: 0 }],
      });
      const primary = submission.primaryRecord as { slipNumber?: string };
      setStatus(`Job issue created: ${primary.slipNumber || "slip saved"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not create job issue.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Worker<select className={inputClass()} value={state.partyId} onChange={(e) => setState({ ...state, partyId: e.target.value })}>{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
        <label className={labelClass()}>Product code<input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} /></label>
        <label className={labelClass()}>Expected return<input type="date" className={inputClass()} value={state.dueDate} onChange={(e) => setState({ ...state, dueDate: e.target.value })} /></label>
        <label className={labelClass()}>Quantity<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
        <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
        <label className={labelClass()}>Work type<select className={inputClass()} value={state.stage} onChange={(e) => setState({ ...state, stage: e.target.value })}>{["karigar", "tailor", "dyer", "finishing", "qc"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className={labelClass()}>Next stage<input className={inputClass()} value={state.nextStage} onChange={(e) => setState({ ...state, nextStage: e.target.value })} /></label>
        <label className={`${labelClass()} md:col-span-2`}>Instructions<input className={inputClass()} value={state.instructions} onChange={(e) => setState({ ...state, instructions: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Create job issue</PrimaryButton></div>
    </section>
  );
}

function JobReceiveForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const slip = s.jobIssueSlips[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ issueSlipId: slip?.id || "", outputTitle: "Received work", outputCategory: "saree", locationId: s.locations[0]?.id || "", received: "1", rejected: "0", quotedRate: "0", agreedRate: "0", qc: "needs_review", notes: "" });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("job_receive", {
        issue_slip_id: state.issueSlipId,
        output_title: state.outputTitle,
        output_category: state.outputCategory,
        received_location_id: state.locationId,
        quantity_received: Number(state.received),
        quantity_rejected: Number(state.rejected),
        karigar_quoted_rate: Number(state.quotedRate),
        owner_agreed_rate: Number(state.agreedRate),
        quality_status: state.qc,
        notes: state.notes,
      });
      const primary = submission.primaryRecord as { receiveId?: string };
      setStatus(`Job receive posted: ${primary.receiveId || "received"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not receive work.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Issue slip<select className={inputClass()} value={state.issueSlipId} onChange={(e) => setState({ ...state, issueSlipId: e.target.value })}>{s.jobIssueSlips.map((row) => <option key={row.id} value={row.id}>{row.slip_number}</option>)}</select></label>
        <label className={labelClass()}>Output title<input className={inputClass()} value={state.outputTitle} onChange={(e) => setState({ ...state, outputTitle: e.target.value })} /></label>
        <label className={labelClass()}>Location<select className={inputClass()} value={state.locationId} onChange={(e) => setState({ ...state, locationId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
        <label className={labelClass()}>Received<input type="number" className={inputClass()} value={state.received} onChange={(e) => setState({ ...state, received: e.target.value })} /></label>
        <label className={labelClass()}>Rejected<input type="number" className={inputClass()} value={state.rejected} onChange={(e) => setState({ ...state, rejected: e.target.value })} /></label>
        <label className={labelClass()}>QC status<select className={inputClass()} value={state.qc} onChange={(e) => setState({ ...state, qc: e.target.value })}><option value="passed">Passed</option><option value="needs_review">Needs review</option><option value="failed">Failed</option></select></label>
        <label className={labelClass()}>Quoted rate<input type="number" className={inputClass()} value={state.quotedRate} onChange={(e) => setState({ ...state, quotedRate: e.target.value })} /></label>
        <label className={labelClass()}>Agreed rate<input type="number" className={inputClass()} value={state.agreedRate} onChange={(e) => setState({ ...state, agreedRate: e.target.value })} /></label>
        <label className={labelClass()}>Notes<input className={inputClass()} value={state.notes} onChange={(e) => setState({ ...state, notes: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Confirm receipt</PrimaryButton></div>
    </section>
  );
}

function GodownTransferForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const product = s.products[0];
  const fromLocation = product?.current_location_id || s.inventoryUnits.find((unit) => unit.product_id === product?.id)?.location_id || s.locations[0]?.id || "";
  const toLocation = s.locations.find((location) => location.id !== fromLocation)?.id || s.locations[0]?.id || "";
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ itemCode: product ? getProductDisplayCode(product) : "", fromLocationId: fromLocation, toLocationId: toLocation, quantity: "1", reason: "Operational godown transfer" });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("godown_transfer", {
        item_code: state.itemCode,
        from_location_id: state.fromLocationId || null,
        to_location_id: state.toLocationId,
        quantity: Number(state.quantity),
        reason: state.reason,
      });
      const primary = submission.primaryRecord as { movementId?: string };
      setStatus(`Godown transfer recorded: ${primary.movementId || "movement saved"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not record godown transfer.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Product / item code<input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} /></label>
        <label className={labelClass()}>From godown<select className={inputClass()} value={state.fromLocationId} onChange={(e) => setState({ ...state, fromLocationId: e.target.value })}><option value="">Current / unknown</option>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
        <label className={labelClass()}>To godown<select className={inputClass()} value={state.toLocationId} onChange={(e) => setState({ ...state, toLocationId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
        <label className={labelClass()}>Quantity<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
        <label className={`${labelClass()} md:col-span-2`}>Reason<input className={inputClass()} value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Record godown transfer</PrimaryButton></div>
    </section>
  );
}

function CorrectionForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const product = s.products[0];
  const job = s.jobs[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ productId: product?.id || "", jobId: job?.id || "", issueType: "correction", description: "Correction required after QC." });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("correction_rework", {
        product_id: state.productId,
        job_id: state.jobId || "unassigned",
        issue_type: state.issueType,
        description: state.description,
      });
      const primary = submission.primaryRecord as { id?: string };
      setStatus(`Correction saved: ${primary.id || "created"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save correction.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-2">
        <label className={labelClass()}>Product<select className={inputClass()} value={state.productId} onChange={(e) => setState({ ...state, productId: e.target.value })}>{s.products.map((row) => <option key={row.id} value={row.id}>{row.title} · {getProductDisplayCode(row)}</option>)}</select></label>
        <label className={labelClass()}>Job<select className={inputClass()} value={state.jobId} onChange={(e) => setState({ ...state, jobId: e.target.value })}><option value="">Unassigned</option>{s.jobs.map((row) => <option key={row.id} value={row.id}>{row.stage} · {row.status}</option>)}</select></label>
        <label className={labelClass()}>Issue type<input className={inputClass()} value={state.issueType} onChange={(e) => setState({ ...state, issueType: e.target.value })} /></label>
        <label className={labelClass()}>Description<input className={inputClass()} value={state.description} onChange={(e) => setState({ ...state, description: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Create correction</PrimaryButton></div>
    </section>
  );
}

function FinishedGoodForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const source = s.products.find((product) => ["wip_received", "in_production", "qc_pending"].includes(product.status)) || s.products[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ sourceProductId: source?.id || "", title: source?.title || "Finished item", category: source?.category || "saree", locationId: s.locations[0]?.id || "", price: "0", designNumber: "", notes: "" });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("finished_good_creation", {
        source_product_id: state.sourceProductId,
        finished_title: state.title,
        category: state.category,
        location_id: state.locationId,
        fabric_cost: 0,
        karigar_cost: 0,
        dyeing_cost: 0,
        finishing_cost: 0,
        overhead_cost: 0,
        final_rate: Number(state.price),
        design_number: state.designNumber || null,
        notes: state.notes,
      });
      const primary = submission.primaryRecord as { businessProductCode?: string };
      setStatus(`Finished good created: ${primary.businessProductCode || "ready for sale"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not create finished good.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Source product<select className={inputClass()} value={state.sourceProductId} onChange={(e) => setState({ ...state, sourceProductId: e.target.value })}>{s.products.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
        <label className={labelClass()}>Finished name<input className={inputClass()} value={state.title} onChange={(e) => setState({ ...state, title: e.target.value })} /></label>
        <label className={labelClass()}>Selling price<input type="number" className={inputClass()} value={state.price} onChange={(e) => setState({ ...state, price: e.target.value })} /></label>
        <label className={labelClass()}>Category<input className={inputClass()} value={state.category} onChange={(e) => setState({ ...state, category: e.target.value })} /></label>
        <label className={labelClass()}>Location<select className={inputClass()} value={state.locationId} onChange={(e) => setState({ ...state, locationId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
        <label className={labelClass()}>Design number<input className={inputClass()} value={state.designNumber} onChange={(e) => setState({ ...state, designNumber: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Create finished good</PrimaryButton></div>
    </section>
  );
}

function SalesInvoiceForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const product = s.products.find((row) => row.status !== "sold") || s.products[0];
  const unit = product ? s.inventoryUnits.find((row) => row.product_id === product.id) : null;
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ customerName: "Walk-in Customer", customerPhone: "", productId: product?.id || "", rate: String(unit?.selling_price || 0), payment: String(unit?.selling_price || 0), paymentMode: "cash" });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("sales_invoice", {
        customer_name: state.customerName,
        customer_phone: state.customerPhone,
        sale_channel: "retail",
        lines: [{ product_id: state.productId, quantity: 1, rate: Number(state.rate), discount: 0, hsn_code: "6214", gst_rate: 5 }],
        payment_amount: Number(state.payment),
        payment_mode: state.paymentMode,
      });
      const primary = submission.primaryRecord as { invoiceNumber?: string };
      setStatus(`Sales invoice recorded: ${primary.invoiceNumber || "invoice saved"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not record sale.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Customer name<input className={inputClass()} value={state.customerName} onChange={(e) => setState({ ...state, customerName: e.target.value })} /></label>
        <label className={labelClass()}>Phone<input className={inputClass()} value={state.customerPhone} onChange={(e) => setState({ ...state, customerPhone: e.target.value })} /></label>
        <label className={labelClass()}>Product<select className={inputClass()} value={state.productId} onChange={(e) => setState({ ...state, productId: e.target.value })}>{s.products.map((row) => <option key={row.id} value={row.id}>{row.title} · {getProductDisplayCode(row)}</option>)}</select></label>
        <label className={labelClass()}>Rate<input type="number" className={inputClass()} value={state.rate} onChange={(e) => setState({ ...state, rate: e.target.value })} /></label>
        <label className={labelClass()}>Payment<input type="number" className={inputClass()} value={state.payment} onChange={(e) => setState({ ...state, payment: e.target.value })} /></label>
        <label className={labelClass()}>Payment mode<input className={inputClass()} value={state.paymentMode} onChange={(e) => setState({ ...state, paymentMode: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Post sales invoice</PrimaryButton></div>
    </section>
  );
}

function SalesReturnForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const sale = s.saleEntries[0];
  const firstLine = s.saleLines.find((line) => line.sale_entry_id === sale?.id) || s.saleLines[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ saleId: sale?.id || "", productId: firstLine?.product_id || s.products[0]?.id || "", reason: "Customer return", condition: "returned", refund: "0" });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("sales_return", {
        sale_id: state.saleId,
        product_id: state.productId,
        reason: state.reason,
        condition: state.condition,
        refund_amount: Number(state.refund),
      });
      const primary = submission.primaryRecord as { returnId?: string };
      setStatus(`Sales return posted: ${primary.returnId || "returned"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post sales return.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Sale<select className={inputClass()} value={state.saleId} onChange={(e) => setState({ ...state, saleId: e.target.value })}>{s.saleEntries.map((row) => <option key={row.id} value={row.id}>{row.invoice_number || row.id}</option>)}</select></label>
        <label className={labelClass()}>Product<select className={inputClass()} value={state.productId} onChange={(e) => setState({ ...state, productId: e.target.value })}>{s.products.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
        <label className={labelClass()}>Refund<input type="number" className={inputClass()} value={state.refund} onChange={(e) => setState({ ...state, refund: e.target.value })} /></label>
        <label className={labelClass()}>Reason<input className={inputClass()} value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} /></label>
        <label className={labelClass()}>Condition<input className={inputClass()} value={state.condition} onChange={(e) => setState({ ...state, condition: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Post sales return</PrimaryButton></div>
    </section>
  );
}

function TaxReturnForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const today = new Date();
  const periodStart = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10);
  const periodEnd = today.toISOString().slice(0, 10);
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ periodStart, periodEnd, returnStatus: "draft" });

  const purchaseSummary = useMemo(() => {
    const start = state.periodStart;
    const end = state.periodEnd;
    const purchases = s.purchases.filter((purchase) => {
      const date = purchase.invoice_date || purchase.created_at.slice(0, 10);
      return date >= start && date <= end;
    });
    const taxable = purchases.reduce((sum, purchase) => sum + Number(purchase.subtotal || 0), 0);
    const tax = purchases.reduce((sum, purchase) => sum + Number(purchase.tax_total || 0), 0);
    return { count: purchases.length, taxable, tax };
  }, [s.purchases, state.periodEnd, state.periodStart]);

  const salesSummary = useMemo(() => {
    const start = state.periodStart;
    const end = state.periodEnd;
    const sales = s.saleEntries.filter((sale) => sale.sale_date >= start && sale.sale_date <= end);
    const taxable = sales.reduce((sum, sale) => sum + Number(sale.subtotal || 0), 0);
    const tax = sales.reduce((sum, sale) => sum + Number(sale.tax_total || 0), 0);
    return { count: sales.length, taxable, tax };
  }, [s.saleEntries, state.periodEnd, state.periodStart]);

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("tax_return", {
        period_start: state.periodStart,
        period_end: state.periodEnd,
        return_status: state.returnStatus,
      });
      const primary = submission.primaryRecord as { reportId?: string };
      setStatus(`Tax return preparation saved: ${primary.reportId || "draft prepared"}. This is not a government filing.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not prepare tax return.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status || "Internal preparation only. This does not file a statutory return."} />
      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass()}>Period start<input type="date" className={inputClass()} value={state.periodStart} onChange={(e) => setState({ ...state, periodStart: e.target.value })} /></label>
        <label className={labelClass()}>Period end<input type="date" className={inputClass()} value={state.periodEnd} onChange={(e) => setState({ ...state, periodEnd: e.target.value })} /></label>
        <label className={labelClass()}>Status<select className={inputClass()} value={state.returnStatus} onChange={(e) => setState({ ...state, returnStatus: e.target.value })}><option value="draft">Draft</option><option value="prepared">Prepared internally</option><option value="finalised_internal">Finalised internally</option></select></label>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-xl bg-surface p-3 ring-1 ring-border/70">
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Purchase tax</p>
          <p className="mt-1 text-sm font-semibold text-ink">{purchaseSummary.count} purchase records · Taxable Rs {purchaseSummary.taxable.toLocaleString("en-IN")} · Tax Rs {purchaseSummary.tax.toLocaleString("en-IN")}</p>
        </div>
        <div className="rounded-xl bg-surface p-3 ring-1 ring-border/70">
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">Sales tax</p>
          <p className="mt-1 text-sm font-semibold text-ink">{salesSummary.count} sales records · Taxable Rs {salesSummary.taxable.toLocaleString("en-IN")} · Tax Rs {salesSummary.tax.toLocaleString("en-IN")}</p>
        </div>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Prepare tax return summary</PrimaryButton></div>
    </section>
  );
}

function AlterationForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const product = s.products[0];
  const sale = s.saleEntries[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ saleId: sale?.id || "", productId: product?.id || "", instructions: "Customer fitting adjustment", requestType: "alteration", charging: "customer_pays" });

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("alteration_entry", {
        sale_id: state.saleId || null,
        product_id: state.productId,
        instructions: state.instructions,
        request_type: state.requestType,
        charging_decision: state.charging,
      });
      const primary = submission.primaryRecord as { alterationId?: string; grnNumber?: string };
      setStatus(`Alteration created: ${primary.grnNumber || primary.alterationId || "posted"}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not create alteration.");
    }
  };

  return (
    <section className={cardClass()}>
      <FormHeader form={form} status={status} />
      <div className="grid gap-3 md:grid-cols-2">
        <label className={labelClass()}>Sale<select className={inputClass()} value={state.saleId} onChange={(e) => setState({ ...state, saleId: e.target.value })}><option value="">No sale link</option>{s.saleEntries.map((row) => <option key={row.id} value={row.id}>{row.invoice_number || row.id}</option>)}</select></label>
        <label className={labelClass()}>Product<select className={inputClass()} value={state.productId} onChange={(e) => setState({ ...state, productId: e.target.value })}>{s.products.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
        <label className={labelClass()}>Request type<input className={inputClass()} value={state.requestType} onChange={(e) => setState({ ...state, requestType: e.target.value })} /></label>
        <label className={labelClass()}>Charging<select className={inputClass()} value={state.charging} onChange={(e) => setState({ ...state, charging: e.target.value })}><option value="customer_pays">Customer pays</option><option value="store_pays">Store pays</option><option value="free_service">Free service</option></select></label>
        <label className={`${labelClass()} md:col-span-2`}>Instructions<input className={inputClass()} value={state.instructions} onChange={(e) => setState({ ...state, instructions: e.target.value })} /></label>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Create alteration</PrimaryButton></div>
    </section>
  );
}

function OperationalWorkspace({ state, onBackToForm }: { state: WorkspaceState; onBackToForm: () => void }) {
  if (state.type === "product") {
    return (
      <section className="grid gap-3">
        <button type="button" onClick={onBackToForm} className="justify-self-start rounded-xl bg-card px-3 py-2 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-surface">
          Back to form
        </button>
        <ProductPassportOSMode productId={state.productId} context="warehouse" />
      </section>
    );
  }

  const form = getWorkerForm(state.formKey);
  if (!form) return null;
  if (state.formKey === "invoice_upload" || state.formKey === "purchase_entry") return <PurchaseInvoiceForm formKey={state.formKey} form={form} />;
  if (state.formKey === "purchase_return") return <PurchaseReturnForm form={form} />;
  if (state.formKey === "job_issue") return <JobIssueForm form={form} />;
  if (state.formKey === "job_receive") return <JobReceiveForm form={form} />;
  if (state.formKey === "godown_transfer") return <GodownTransferForm form={form} />;
  if (state.formKey === "sales_invoice") return <SalesInvoiceForm form={form} />;
  if (state.formKey === "sales_return") return <SalesReturnForm form={form} />;
  if (state.formKey === "tax_return") return <TaxReturnForm form={form} />;
  return null;
}

function FormMenuButton({
  category,
  label,
  forms,
  activeMenu,
  setActiveMenu,
  onOpenForm,
}: {
  category: WorkerFormCategory;
  label: string;
  forms: OperationalFormDefinition[];
  activeMenu: WorkerFormCategory | null;
  setActiveMenu: (category: WorkerFormCategory | null) => void;
  onOpenForm: (key: WorkerFormKey) => void;
}) {
  const open = activeMenu === category;
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openMenu = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    setActiveMenu(category);
  };
  const closeMenu = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setActiveMenu(null), 450);
  };

  return (
    <div className="relative" onMouseEnter={openMenu} onMouseLeave={closeMenu} onFocus={openMenu}>
      <button
        type="button"
        onClick={() => setActiveMenu(open ? null : category)}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70 hover:bg-surface"
        aria-expanded={open}
      >
        {label}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 w-56 pt-2" onMouseEnter={openMenu} onMouseLeave={closeMenu}>
          <div className="rounded-xl bg-card p-1 shadow-[0_6px_18px_rgba(33,30,25,0.08)] ring-1 ring-border/80">
            {forms.map((form) => (
              <button
                key={form.form_key}
                type="button"
                onClick={() => onOpenForm(form.form_key as WorkerFormKey)}
                className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-ink hover:bg-sageSoft"
              >
                {form.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AddFormsPanel({
  open,
  shortcutKeys,
  onClose,
  onChange,
}: {
  open: boolean;
  shortcutKeys: WorkerFormKey[];
  onClose: () => void;
  onChange: (keys: WorkerFormKey[]) => void;
}) {
  if (!open) return null;
  const shortcutSet = new Set(shortcutKeys);
  const toggleShortcut = (key: WorkerFormKey) => onChange(shortcutSet.has(key) ? shortcutKeys.filter((item) => item !== key) : [...shortcutKeys, key]);

  return (
    <div className="fixed inset-0 z-50 bg-ink/15">
      <aside className="ml-auto flex h-full w-full max-w-sm flex-col bg-paper ring-1 ring-border">
        <header className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div>
            <h2 className="text-base font-semibold text-ink">Add forms</h2>
            <p className="text-xs font-medium text-muted">Choose the forms you open often.</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-xl bg-card text-ink ring-1 ring-border/70"><X size={16} /></button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          {WORKER_MENUS.map((menu) => (
            <section key={menu.category} className="mb-5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted">{menu.label}</h3>
              <div className="grid gap-2">
                {menu.keys.map((key) => {
                  const form = getWorkerForm(key);
                  if (!form) return null;
                  const added = shortcutSet.has(key);
                  return (
                    <button key={key} type="button" onClick={() => toggleShortcut(key)} className="flex min-h-10 items-center justify-between rounded-xl bg-card px-3 text-left text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-sageSoft">
                      {form.label}
                      <span className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs ${added ? "bg-sage text-white" : "bg-surface text-muted"}`}>{added && <Check size={13} />}{added ? "Added" : "Add"}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </aside>
    </div>
  );
}

export function MyWorkWorkspace() {
  const store = useOSStore();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [addFormsOpen, setAddFormsOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState<WorkerFormCategory | null>(null);
  const [shortcutKeys, setShortcutKeys] = useState<WorkerFormKey[]>(DEFAULT_SHORTCUTS);
  const [productQuery, setProductQuery] = useState("");
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>({ type: "form", formKey: DEFAULT_FORM_KEY });

  const userId = store.activeUser.id;
  const activeFormKey = workspaceState.type === "form" ? workspaceState.formKey : readLastFormKey(userId);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedForm = params.get("form");
    const lastForm = isWorkerFormKey(requestedForm) ? requestedForm : readLastFormKey(userId);
    setShortcutKeys(readShortcutKeys(userId));
    setWorkspaceState({ type: "form", formKey: lastForm });
  }, [userId]);

  const groupedForms = WORKER_MENUS.map((menu) => ({
    ...menu,
    forms: menu.keys.map(getWorkerForm).filter(Boolean) as OperationalFormDefinition[],
  }));

  const shortcutForms = shortcutKeys.map(getWorkerForm).filter(Boolean) as OperationalFormDefinition[];

  const openForm = (key: WorkerFormKey) => {
    writeLastFormKey(userId, key);
    setWorkspaceState({ type: "form", formKey: key });
    setActiveMenu(null);
    setAddFormsOpen(false);
  };

  const updateShortcutKeys = (keys: WorkerFormKey[]) => {
    setShortcutKeys(keys);
    writeShortcutKeys(userId, keys);
  };

  const productResults = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return [];
    return store.products
      .filter((product) => {
        const item = product.item_master_id ? store.itemMasters.find((candidate) => candidate.id === product.item_master_id) : null;
        return [
          product.title,
          product.id,
          product.business_product_code,
          product.barcode_value,
          product.barcode,
          product.supplier_item_code,
          product.design_number,
          item?.business_item_code,
          item?.barcode,
          item?.supplier_item_code,
        ].some((value) => String(value || "").toLowerCase().includes(q));
      })
      .slice(0, 8);
  }, [productQuery, store.itemMasters, store.products]);

  const itemMasterResults = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q || productResults.length) return [];
    return store.itemMasters
      .filter((item) => [
        item.item_name,
        item.business_item_code,
        item.barcode,
        item.supplier_item_code,
        item.supplier_item_description,
        item.category,
      ].some((value) => String(value || "").toLowerCase().includes(q)))
      .slice(0, 5);
  }, [productQuery, productResults.length, store.itemMasters]);

  const openProduct = (productId: string) => {
    setProductQuery("");
    setWorkspaceState({ type: "product", productId });
  };

  return (
    <div className="grid gap-4 [&_input]:min-h-8 [&_section]:p-3 [&_select]:min-h-8">
      <section className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
        {groupedForms.map((group) => (
          <FormMenuButton key={group.category} category={group.category} label={group.label} forms={group.forms} activeMenu={activeMenu} setActiveMenu={setActiveMenu} onOpenForm={openForm} />
        ))}
        <button type="button" onClick={() => setAddFormsOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-xl bg-sage px-3 text-sm font-semibold text-white hover:bg-sageDark">
          <Plus size={15} />
          Add forms
        </button>
        </div>
      </section>

      {shortcutForms.length > 0 && (
        <section className="flex flex-wrap gap-2">
          {shortcutForms.map((form) => (
            <button
              key={form.form_key}
              type="button"
              onClick={() => openForm(form.form_key as WorkerFormKey)}
              className={`inline-flex h-9 items-center rounded-xl px-3 text-sm font-semibold ring-1 ring-border/80 ${workspaceState.type === "form" && activeFormKey === form.form_key ? "bg-sageSoft text-sageDark" : "bg-card text-ink hover:bg-sageSoft"}`}
            >
              {form.label}
            </button>
          ))}
        </section>
      )}

      <section className="rounded-2xl bg-card p-4 ring-1 ring-border/80">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={productQuery}
              onChange={(event) => setProductQuery(event.target.value)}
              placeholder="Search product name, product code, supplier item code or barcode..."
              className="min-h-11 w-full rounded-xl bg-sageSoft/60 pl-10 pr-3 text-sm font-medium text-ink outline-none ring-1 ring-transparent placeholder:text-muted focus:bg-card focus:ring-sage/40"
            />
          </label>
          <button type="button" onClick={() => setScannerOpen(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-surface">
            <Camera size={16} />
            Scan
          </button>
        </div>

        {productQuery.trim() && (
          <div className="mt-3 overflow-hidden rounded-xl border border-border/70 bg-paper">
            {productResults.length ? productResults.map((product) => {
              const version = store.getCurrentProductVersion(product.id);
              const item = product.item_master_id ? store.itemMasters.find((candidate) => candidate.id === product.item_master_id) : null;
              const code = product.business_product_code || product.barcode_value || product.barcode || item?.business_item_code || product.id;
              return (
                <button key={product.id} type="button" onClick={() => openProduct(product.id)} className="flex w-full items-center justify-between gap-3 border-b border-border/60 px-3 py-3 text-left last:border-b-0 hover:bg-sageSoft/70">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{product.title}</span>
                    <span className="block truncate text-xs font-medium text-muted">{code} · {version?.stage || product.status}</span>
                  </span>
                  <span className="text-xs font-semibold text-sageDark">Open</span>
                </button>
              );
            }) : itemMasterResults.length ? (
              <div className="p-3">
                <p className="text-sm font-semibold text-ink">This code matches Item Master, but no traceable Product Passport was found.</p>
                <div className="mt-2 grid gap-2">
                  {itemMasterResults.map((item) => (
                    <button key={item.id} type="button" onClick={() => { window.location.href = `/inventory/items/${item.id}`; }} className="flex items-center justify-between rounded-xl bg-card px-3 py-2 text-left ring-1 ring-border/70 hover:bg-sageSoft">
                      <span>
                        <span className="block text-sm font-semibold text-ink">{item.item_name}</span>
                        <span className="block text-xs font-medium text-muted">{item.business_item_code || item.barcode || item.supplier_item_code || "Code pending"}</span>
                      </span>
                      <span className="text-xs font-semibold text-sageDark">Open Item Master</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-3">
                <p className="text-sm font-semibold text-ink">Product not found</p>
                <p className="mt-1 text-xs font-medium text-muted">Try another code, scan again, or open Invoice Upload to inward a new product.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => setProductQuery("")} className="rounded-xl bg-card px-3 py-2 text-xs font-semibold text-ink ring-1 ring-border/70">Search again</button>
                  <button type="button" onClick={() => openForm("invoice_upload")} className="rounded-xl bg-sage px-3 py-2 text-xs font-semibold text-white">Open Invoice Upload</button>
                  <button type="button" onClick={() => { window.location.href = "/master?tab=items"; }} className="rounded-xl bg-card px-3 py-2 text-xs font-semibold text-ink ring-1 ring-border/70">Open Item Master</button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <OperationalWorkspace state={workspaceState} onBackToForm={() => setWorkspaceState({ type: "form", formKey: readLastFormKey(userId) })} />

      <AddFormsPanel open={addFormsOpen} shortcutKeys={shortcutKeys} onClose={() => setAddFormsOpen(false)} onChange={updateShortcutKeys} />
      <ProductCodeScannerDialog
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onResolved={(result) => {
          if (result.type === "product_passport") openProduct(result.id);
        }}
      />
    </div>
  );
}
