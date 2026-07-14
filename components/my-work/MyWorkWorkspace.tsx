"use client";

import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { Paperclip, X } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { operationalForms, type OperationalFormDefinition, type OperationalFormKey } from "@/lib/operational-form-registry";
import { getWorkerWorkflowDefinitions, isWorkerOperationalFormKey, type WorkerOperationalFormKey } from "@/lib/operational-workflows";
import { getProductDisplayCode } from "@/lib/business-product-codes";
import type { ProductMedia } from "@/lib/os-types";

type WorkerFormKey = WorkerOperationalFormKey;

type WorkerFormCategory = "purchase" | "production" | "sales";
type WorkspaceTab = { id: string; type: "form"; formKey: WorkerFormKey };
type WorkerAttachment = { media_url: string; media_type: ProductMedia["media_type"]; file_name?: string | null };

const DEFAULT_FORM_KEY: WorkerFormKey = "purchase_entry";
const LAST_FORM_STORAGE_PREFIX = "satvaseekr:last_opened_operational_form_key";
const OPEN_TABS_STORAGE_PREFIX = "satvaseekr-worker-open-workspace-tabs";
const ACTIVE_TAB_STORAGE_PREFIX = "satvaseekr-worker-active-workspace-tab";

const WORKER_MENUS = (["purchase", "production", "sales"] as const).map((category) => ({
  category,
  label: category === "purchase" ? "Purchase" : category === "production" ? "Production" : "Sales",
  keys: getWorkerWorkflowDefinitions(category).map((definition) => definition.formKey).filter(isWorkerFormKey),
})) satisfies Array<{ category: WorkerFormCategory; label: string; keys: WorkerFormKey[] }>;

const FORMS_BY_KEY = new Map(operationalForms.map((form) => [form.form_key, form]));

function getWorkerForm(key: WorkerFormKey) {
  return FORMS_BY_KEY.get(key) as OperationalFormDefinition | undefined;
}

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

function defaultWorkspaceTabs(): WorkspaceTab[] {
  return [{ id: `form:${DEFAULT_FORM_KEY}`, type: "form", formKey: DEFAULT_FORM_KEY }];
}

function readOpenTabs(userId: string): WorkspaceTab[] {
  if (typeof window === "undefined") return defaultWorkspaceTabs();
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey(OPEN_TABS_STORAGE_PREFIX, userId)) || "null") as unknown;
    if (!Array.isArray(parsed)) return defaultWorkspaceTabs();
    const clean = parsed.flatMap((tab): WorkspaceTab[] => {
      if (!tab || typeof tab !== "object") return [];
      const candidate = tab as Partial<WorkspaceTab>;
      if (candidate.type === "form" && isWorkerFormKey(candidate.formKey)) return [{ id: `form:${candidate.formKey}`, type: "form", formKey: candidate.formKey }];
      return [];
    });
    return clean.length ? clean : defaultWorkspaceTabs();
  } catch {
    return defaultWorkspaceTabs();
  }
}

function writeOpenTabs(userId: string, tabs: WorkspaceTab[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey(OPEN_TABS_STORAGE_PREFIX, userId), JSON.stringify(tabs));
}

function readActiveTabId(userId: string, tabs: WorkspaceTab[]) {
  if (typeof window === "undefined") return tabs[0]?.id || `form:${DEFAULT_FORM_KEY}`;
  const stored = window.localStorage.getItem(storageKey(ACTIVE_TAB_STORAGE_PREFIX, userId));
  return stored && tabs.some((tab) => tab.id === stored) ? stored : tabs[0]?.id || `form:${DEFAULT_FORM_KEY}`;
}

function writeActiveTabId(userId: string, tabId: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey(ACTIVE_TAB_STORAGE_PREFIX, userId), tabId);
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
  return `w-full max-w-full overflow-hidden rounded-2xl bg-card p-4 ring-1 ring-border/80 ${extra}`;
}

function inputClass() {
  return "min-h-10 w-full min-w-0 rounded-xl bg-surface px-3 text-sm font-medium text-ink outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40";
}

function labelClass() {
  return "grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted";
}

function formSectionClass(extra = "") {
  return `min-w-0 rounded-xl bg-surface/55 p-3 ring-1 ring-border/70 ${extra}`;
}

function fieldGridClass(extra = "") {
  return `grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 ${extra}`;
}

function FormSection({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={formSectionClass(className)}>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.1em] text-muted">{title}</p>
      {children}
    </div>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className={labelClass()}>
      <span>{label}</span>
      <span className="flex min-h-10 min-w-0 items-center rounded-xl bg-card px-3 text-sm font-medium normal-case tracking-normal text-ink ring-1 ring-border/70">
        <span className="min-w-0 truncate">{value || "—"}</span>
      </span>
    </div>
  );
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

function PurchaseInvoiceForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const suppliers = s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));
  const firstSupplier = suppliers[0] || s.parties[0];
  const firstProduct = s.products[0];
  const [attachment, setAttachment] = useState<WorkerAttachment | null>(null);
  const [entryMode, setEntryMode] = useState<"attach_invoice" | "manual" | null>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState({
    supplierId: firstSupplier?.id || "",
    invoiceNumber: "",
    invoiceDate: new Date().toISOString().slice(0, 10),
    partyBillNo: "",
    accountingDate: "",
    alternativeDate: "",
    productId: firstProduct?.id || "",
    itemCode: firstProduct ? getProductDisplayCode(firstProduct) : "",
    supplierCode: "",
    quantity: "1",
    unit: firstProduct ? (s.getCurrentProductVersion(firstProduct.id)?.unit || "pcs") : "pcs",
    rate: "0",
    gstRate: "5",
    discount: "0",
    note: "",
    agent: "",
    hsn: "",
    shippingState: "",
    locationId: s.locations[0]?.id || "",
  });
  const selectedProduct = s.products.find((product) => product.id === state.productId) || null;
  const selectedVersion = selectedProduct ? s.getCurrentProductVersion(selectedProduct.id) : null;
  const selectedItem = selectedProduct?.item_master_id ? s.itemMasters.find((item) => item.id === selectedProduct.item_master_id) : null;
  const lineAmount = Number(state.quantity || 0) * Number(state.rate || 0);
  const taxAmount = lineAmount * Number(state.gstRate || 0) / 100;
  const grossTotal = lineAmount + taxAmount;

  const resolveItemCode = (code: string) => {
    const normalized = code.trim().toLowerCase();
    if (!normalized) return;
    const product = s.products.find((candidate) => {
      const item = candidate.item_master_id ? s.itemMasters.find((entry) => entry.id === candidate.item_master_id) : null;
      return [
        candidate.id,
        candidate.business_product_code,
        candidate.barcode_value,
        candidate.barcode,
        candidate.palki_sku,
        candidate.supplier_item_code,
        item?.id,
        item?.business_item_code,
        item?.barcode,
        item?.supplier_item_code,
      ].some((value) => String(value || "").toLowerCase() === normalized);
    });
    if (!product) {
      setStatus("Unknown barcode/code. Create or link this product in Master first.");
      return;
    }
    const version = s.getCurrentProductVersion(product.id);
    const item = product.item_master_id ? s.itemMasters.find((entry) => entry.id === product.item_master_id) : null;
    setState((current) => ({
      ...current,
      productId: product.id,
      itemCode: getProductDisplayCode(product),
      supplierCode: product.supplier_item_code || item?.supplier_item_code || current.supplierCode,
      unit: version?.unit || item?.default_unit || current.unit || "pcs",
      rate: String(item?.last_purchase_rate || item?.default_rate || current.rate || 0),
      locationId: product.current_location_id || item?.preferred_location_id || current.locationId,
    }));
    setStatus("");
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAttachment({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name });
    setStatus("Invoice file attached. Review fields before posting.");
  };

  const submit = async () => {
    if (!state.supplierId || !state.invoiceDate || !selectedProduct || Number(state.quantity) <= 0) {
      setStatus("Supplier, invoice date, existing Product/Master line, and quantity are required.");
      return;
    }
    if (!selectedProduct.item_master_id) {
      setStatus("This product is not linked to Item Master. Link it in Master before posting Purchase Entry.");
      return;
    }
    setSaving(true);
    setStatus("Posting purchase record...");
    try {
      const submission = await s.submitOperationalForm("purchase_entry" as OperationalFormKey, {
        supplier_id: state.supplierId,
        company_entity_id: s.activeEntityId,
        invoice_number: state.invoiceNumber || `PUR-${Date.now()}`,
        invoice_date: state.invoiceDate,
        attachments: attachment ? [{ ...attachment, purpose: "invoice" }] : [],
        lines: [{
          product_id: selectedProduct.id,
          item_master_id: selectedProduct.item_master_id || null,
          supplier_code: state.supplierCode,
          supplier_item_code: state.supplierCode,
          supplier_item_description: selectedProduct.supplier_item_description || selectedProduct.title,
          internal_code: state.itemCode || getProductDisplayCode(selectedProduct),
          raw_description: selectedProduct.title,
          category: selectedProduct.category,
          quantity: Number(state.quantity),
          unit: state.unit,
          rate: Number(state.rate || 0),
          gst_rate: Number(state.gstRate || 0),
          location_id: state.locationId,
        }],
      });
      const primary = submission.primaryRecord as { purchaseId?: string; lineCount?: number };
      setStatus(`Purchase Entry saved: ${primary.purchaseId || "posted"} with ${primary.lineCount || 1} linked Master/Product line.`);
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
      {!entryMode ? (
        <div className="grid gap-3 md:grid-cols-2">
          <button type="button" onClick={() => { setEntryMode("attach_invoice"); setTimeout(() => fileRef.current?.click(), 0); }} className="rounded-2xl bg-sageSoft p-5 text-left ring-1 ring-sage/20 hover:bg-sageSoft/80">
            <span className="block text-base font-semibold text-sageDark">Attach invoice</span>
            <span className="mt-1 block text-sm font-medium text-muted">Upload the supplier invoice, then fill linked product lines already created in Master.</span>
          </button>
          <button type="button" onClick={() => setEntryMode("manual")} className="rounded-2xl bg-card p-5 text-left ring-1 ring-border/80 hover:bg-surface">
            <span className="block text-base font-semibold text-ink">Fill manually</span>
            <span className="mt-1 block text-sm font-medium text-muted">Enter the purchase directly against existing Product Passports or Item Master-linked products.</span>
          </button>
        </div>
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-4 xl:grid-cols-2">
            <FormSection title="Voucher details">
              <div className={fieldGridClass()}>
                <ReadOnlyField label="Series" value="ELGIN" />
                <label className={labelClass()}>Bill no<input className={inputClass()} value={state.invoiceNumber} onChange={(e) => setState({ ...state, invoiceNumber: e.target.value })} /></label>
                <label className={labelClass()}>Party bill no<input className={inputClass()} value={state.partyBillNo} onChange={(e) => setState({ ...state, partyBillNo: e.target.value })} /></label>
                <label className={labelClass()}>Date<input type="date" className={inputClass()} value={state.invoiceDate} onChange={(e) => setState({ ...state, invoiceDate: e.target.value })} /></label>
                <label className={labelClass()}>Accounting date<input type="date" className={inputClass()} value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value })} /></label>
                <label className={labelClass()}>Alternative date<input type="date" className={inputClass()} value={state.alternativeDate} onChange={(e) => setState({ ...state, alternativeDate: e.target.value })} /></label>
              </div>
            </FormSection>

            <FormSection title="Party and stock accounts">
              <div className={fieldGridClass()}>
                <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Party / supplier<select className={inputClass()} value={state.supplierId} onChange={(e) => setState({ ...state, supplierId: e.target.value })}>{suppliers.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
                <label className={labelClass()}>Godown<select className={inputClass()} value={state.locationId} onChange={(e) => setState({ ...state, locationId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
                <ReadOnlyField label="Inventory A/C" value="PURCHASE A/C" />
                <label className={labelClass()}>Agent<input className={inputClass()} value={state.agent} onChange={(e) => setState({ ...state, agent: e.target.value })} /></label>
                <label className={labelClass()}>HSN<input className={inputClass()} value={state.hsn} onChange={(e) => setState({ ...state, hsn: e.target.value })} /></label>
              </div>
            </FormSection>
          </div>

          <FormSection title="Barcode [F4] and purchase line">
            <div className="mb-3 grid gap-3 lg:grid-cols-[160px_1fr_auto] lg:items-end">
              <span className="text-sm font-semibold text-ink">Barcode [F4]</span>
              <input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} onBlur={(e) => resolveItemCode(e.target.value)} placeholder="Scan or enter product/business code" />
              <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-paper"><Paperclip size={15} />{attachment ? attachment.file_name : "Attach invoice"}</button>
            </div>

            <div className="grid min-w-0 gap-3 lg:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-6">
              <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted lg:col-span-2">Item<select className={inputClass()} value={state.productId} onChange={(e) => {
                const product = s.products.find((candidate) => candidate.id === e.target.value);
                const version = product ? s.getCurrentProductVersion(product.id) : null;
                const item = product?.item_master_id ? s.itemMasters.find((entry) => entry.id === product.item_master_id) : null;
                setState({ ...state, productId: e.target.value, itemCode: product ? getProductDisplayCode(product) : "", supplierCode: product?.supplier_item_code || item?.supplier_item_code || state.supplierCode, unit: version?.unit || item?.default_unit || state.unit });
              }}>{s.products.map((product) => <option key={product.id} value={product.id}>{product.title}</option>)}</select></label>
              <label className={labelClass()}>App no / code<input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} onBlur={(e) => resolveItemCode(e.target.value)} /></label>
              <label className={labelClass()}>Note<input className={inputClass()} value={state.note} onChange={(e) => setState({ ...state, note: e.target.value })} /></label>
              <label className={labelClass()}>Qty<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
              <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
              <label className={labelClass()}>Rate<input type="number" className={inputClass()} value={state.rate} onChange={(e) => setState({ ...state, rate: e.target.value })} /></label>
              <label className={labelClass()}>Disc (%)<input type="number" className={inputClass()} value={state.discount} onChange={(e) => setState({ ...state, discount: e.target.value })} /></label>
              <label className={labelClass()}>GST %<input type="number" className={inputClass()} value={state.gstRate} onChange={(e) => setState({ ...state, gstRate: e.target.value })} /></label>
              <ReadOnlyField label="Amount" value={`Rs ${grossTotal.toLocaleString("en-IN")}`} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium text-muted">
              <span>{selectedItem?.item_name || "Master link needed"}</span>
              <span>{selectedVersion?.stage || selectedProduct?.status || "Stage pending"}</span>
            </div>
          </FormSection>

          <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
            <FormSection title="Billing terms / GST">
              <div className={fieldGridClass("2xl:grid-cols-3")}>
                <label className={labelClass()}>Shipping state<input className={inputClass()} value={state.shippingState} onChange={(e) => setState({ ...state, shippingState: e.target.value })} /></label>
                <ReadOnlyField label="Reverse charge" value="No" />
                <ReadOnlyField label="Ignore GST" value="No" />
                <ReadOnlyField label="Manual GST terms" value="No" />
              </div>
            </FormSection>
            <FormSection title="Totals">
              <div className="grid gap-2 text-sm font-semibold text-ink">
                <div className="flex justify-between gap-3"><span>Total Qty</span><span>{Number(state.quantity || 0).toLocaleString("en-IN")} {state.unit}</span></div>
                <div className="flex justify-between gap-3"><span>Tax</span><span>Rs {taxAmount.toLocaleString("en-IN")}</span></div>
                <div className="flex justify-between gap-3 border-t border-border/70 pt-2"><span>Gross Total</span><span>Rs {grossTotal.toLocaleString("en-IN")}</span></div>
              </div>
            </FormSection>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setEntryMode(null)} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-surface">Back</button>
            <PrimaryButton disabled={saving} onClick={submit}>{saving ? "Saving..." : "Post purchase entry"}</PrimaryButton>
          </div>
        </div>
      )}
    </section>
  );
}

function PurchaseReturnForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const firstPurchase = s.purchases[0];
  const firstLine = s.purchaseLines.find((line) => line.purchase_entry_id === firstPurchase?.id) || s.purchaseLines[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({
    purchaseId: firstPurchase?.id || "",
    itemCode: firstLine?.internal_code || firstLine?.supplier_code || firstLine?.product_id || "",
    quantity: "1",
    unit: firstLine?.unit || "pcs",
    rate: String(firstLine?.rate || 0),
    discount: "0",
    reason: "Quality/quantity mismatch",
    partyBillNo: "",
    accountingDate: "",
    alternativeDate: "",
    originalInvoiceNo: firstPurchase?.invoice_number || "",
    godownId: s.locations[0]?.id || "",
    agent: "",
    hsn: "",
    shippingState: "",
  });
  const selectedPurchase = s.purchases.find((purchase) => purchase.id === state.purchaseId) || firstPurchase;
  const selectedPurchaseSupplier = s.parties.find((party) => party.id === selectedPurchase?.supplier_id);
  const amount = Number(state.quantity || 0) * Number(state.rate || 0);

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
      <div className="grid gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <FormSection title="Voucher details">
            <div className={fieldGridClass()}>
              <ReadOnlyField label="Series" value="ELGIN" />
              <label className={labelClass()}>Bill no<select className={inputClass()} value={state.purchaseId} onChange={(e) => {
                const purchase = s.purchases.find((row) => row.id === e.target.value);
                setState({ ...state, purchaseId: e.target.value, originalInvoiceNo: purchase?.invoice_number || state.originalInvoiceNo });
              }}>{s.purchases.map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.invoice_number || purchase.id}</option>)}</select></label>
              <label className={labelClass()}>Party bill no<input className={inputClass()} value={state.partyBillNo} onChange={(e) => setState({ ...state, partyBillNo: e.target.value })} /></label>
              <label className={labelClass()}>Accounting date<input type="date" className={inputClass()} value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value })} /></label>
              <label className={labelClass()}>Alternative date<input type="date" className={inputClass()} value={state.alternativeDate} onChange={(e) => setState({ ...state, alternativeDate: e.target.value })} /></label>
              <ReadOnlyField label="Party" value={selectedPurchaseSupplier?.name || "Supplier"} />
            </div>
          </FormSection>
          <FormSection title="Return stock account">
            <div className={fieldGridClass()}>
              <label className={labelClass()}>Godown<select className={inputClass()} value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <ReadOnlyField label="Inventory A/C" value="PURCHASE RETURN A/C" />
              <label className={labelClass()}>Agent<input className={inputClass()} value={state.agent} onChange={(e) => setState({ ...state, agent: e.target.value })} /></label>
              <label className={labelClass()}>HSN<input className={inputClass()} value={state.hsn} onChange={(e) => setState({ ...state, hsn: e.target.value })} /></label>
              <ReadOnlyField label="Stock in hand" value="Available stock" />
            </div>
          </FormSection>
        </div>

        <FormSection title="Barcode [F4] and return line">
          <div className="mb-3 grid gap-3 lg:grid-cols-[160px_1fr] lg:items-end">
            <span className="text-sm font-semibold text-ink">Barcode [F4]</span>
            <input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} placeholder="Scan or enter product/business code" />
          </div>
          <div className={fieldGridClass("2xl:grid-cols-6")}>
            <label className={labelClass()}>Original invoice no<input className={inputClass()} value={state.originalInvoiceNo} onChange={(e) => setState({ ...state, originalInvoiceNo: e.target.value })} /></label>
            <label className={labelClass()}>Barcode / item code<input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} /></label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Item / note<input className={inputClass()} value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} /></label>
            <label className={labelClass()}>Qty<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
            <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
            <label className={labelClass()}>Rate<input type="number" className={inputClass()} value={state.rate} onChange={(e) => setState({ ...state, rate: e.target.value })} /></label>
            <label className={labelClass()}>Disc (%)<input type="number" className={inputClass()} value={state.discount} onChange={(e) => setState({ ...state, discount: e.target.value })} /></label>
            <ReadOnlyField label="Amount" value={`Rs ${amount.toLocaleString("en-IN")}`} />
          </div>
        </FormSection>

        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <FormSection title="Billing terms">
            <div className={fieldGridClass("2xl:grid-cols-3")}>
              <label className={labelClass()}>Shipping state<input className={inputClass()} value={state.shippingState} onChange={(e) => setState({ ...state, shippingState: e.target.value })} /></label>
              <ReadOnlyField label="Ignore GST" value="No" />
              <ReadOnlyField label="Manual GST terms" value="No" />
            </div>
          </FormSection>
          <FormSection title="Totals">
            <div className="grid gap-2 text-sm font-semibold text-ink">
              <div className="flex justify-between gap-3"><span>Total Qty</span><span>{Number(state.quantity || 0).toLocaleString("en-IN")} {state.unit}</span></div>
              <div className="flex justify-between gap-3"><span>Gross Total</span><span>Rs {amount.toLocaleString("en-IN")}</span></div>
              <div className="flex justify-between gap-3 border-t border-border/70 pt-2"><span>Net Amt</span><span>Rs {amount.toLocaleString("en-IN")}</span></div>
            </div>
          </FormSection>
        </div>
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
  const [state, setState] = useState({
    partyId: worker?.id || "",
    itemCode: product ? getProductDisplayCode(product) : "",
    quantity: "1",
    unit: "pcs",
    stage: "karigar",
    nextStage: "embroidered_fabric",
    dueDate: "",
    instructions: "Work as discussed. Return with product photo and slip.",
    issueDate: new Date().toISOString().slice(0, 10),
    godownId: product?.current_location_id || s.locations[0]?.id || "",
    category: product?.category || "",
    designJob: "",
    jobRate: "0",
    costRate: "0",
    noIe: false,
    deliveryDays: "",
    note: "",
    saleOrder: "",
    givenBy: "",
    packedBy: "",
    checkedBy: "",
    openingEntry: false,
  });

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
      <div className="grid gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <FormSection title="Issue header">
            <div className={fieldGridClass()}>
              <ReadOnlyField label="Series" value="ELGIN" />
              <ReadOnlyField label="No" value="Auto" />
              <label className={labelClass()}>Date<input type="date" className={inputClass()} value={state.issueDate} onChange={(e) => setState({ ...state, issueDate: e.target.value })} /></label>
              <label className={labelClass()}>Expected return<input type="date" className={inputClass()} value={state.dueDate} onChange={(e) => setState({ ...state, dueDate: e.target.value })} /></label>
              <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Jobber<select className={inputClass()} value={state.partyId} onChange={(e) => setState({ ...state, partyId: e.target.value })}>{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70 sm:col-span-2">
                <input type="checkbox" checked={state.openingEntry} onChange={(e) => setState({ ...state, openingEntry: e.target.checked })} />
                Opening entry, no stock effect
              </label>
            </div>
          </FormSection>
          <FormSection title="Godown and account">
            <div className={fieldGridClass()}>
              <label className={labelClass()}>Godown<select className={inputClass()} value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <ReadOnlyField label="Inventory A/C" value="JOB WORK / PRODUCTION" />
              <ReadOnlyField label="Stock in hand" value="Available stock" />
              <ReadOnlyField label="Item balance" value={`${state.quantity || 0} ${state.unit}`} />
            </div>
          </FormSection>
        </div>

        <FormSection title="Barcode and job issue line">
          <div className={fieldGridClass("xl:grid-cols-5 2xl:grid-cols-6")}>
            <label className={labelClass()}>Type<select className={inputClass()} value={state.stage} onChange={(e) => setState({ ...state, stage: e.target.value })}>{["karigar", "tailor", "dyer", "finishing", "qc"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
            <label className={labelClass()}>Mtrl<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Barcode / item<input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} /></label>
            <label className={labelClass()}>Category<input className={inputClass()} value={state.category} onChange={(e) => setState({ ...state, category: e.target.value })} /></label>
            <label className={labelClass()}>Design / Job<input className={inputClass()} value={state.designJob} onChange={(e) => setState({ ...state, designJob: e.target.value })} /></label>
            <label className={labelClass()}>Qty<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
            <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
            <label className={labelClass()}>Job rate<input type="number" className={inputClass()} value={state.jobRate} onChange={(e) => setState({ ...state, jobRate: e.target.value })} /></label>
            <label className={labelClass()}>Cost rate<input type="number" className={inputClass()} value={state.costRate} onChange={(e) => setState({ ...state, costRate: e.target.value })} /></label>
            <label className={labelClass()}>Dlv days<input className={inputClass()} value={state.deliveryDays} onChange={(e) => setState({ ...state, deliveryDays: e.target.value })} /></label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Note<input className={inputClass()} value={state.note} onChange={(e) => setState({ ...state, note: e.target.value })} /></label>
          </div>
        </FormSection>

        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <FormSection title="Other details">
            <div className={fieldGridClass("2xl:grid-cols-3")}>
              <label className={labelClass()}>Sale order<input className={inputClass()} value={state.saleOrder} onChange={(e) => setState({ ...state, saleOrder: e.target.value })} /></label>
              <label className={labelClass()}>Given by / Sales person<input className={inputClass()} value={state.givenBy} onChange={(e) => setState({ ...state, givenBy: e.target.value })} /></label>
              <label className={labelClass()}>Packed by<input className={inputClass()} value={state.packedBy} onChange={(e) => setState({ ...state, packedBy: e.target.value })} /></label>
              <label className={labelClass()}>Checked by<input className={inputClass()} value={state.checkedBy} onChange={(e) => setState({ ...state, checkedBy: e.target.value })} /></label>
              <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Remarks / instructions<input className={inputClass()} value={state.instructions} onChange={(e) => setState({ ...state, instructions: e.target.value })} /></label>
            </div>
          </FormSection>
          <FormSection title="Issue totals">
            <div className="grid gap-2 text-sm font-semibold text-ink">
              <div className="flex justify-between gap-3"><span>Total S</span><span>{Number(state.quantity || 0).toLocaleString("en-IN")} {state.unit}</span></div>
              <div className="flex justify-between gap-3"><span>No IE</span><span>{state.noIe ? "Yes" : "No"}</span></div>
              <div className="flex justify-between gap-3 border-t border-border/70 pt-2"><span>Next stage</span><span className="text-right">{state.nextStage}</span></div>
            </div>
          </FormSection>
        </div>
      </div>
      <div className="mt-4"><PrimaryButton onClick={submit}>Create job issue</PrimaryButton></div>
    </section>
  );
}

function JobReceiveForm({ form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const slip = s.jobIssueSlips[0];
  const [status, setStatus] = useState("");
  const [state, setState] = useState({
    issueSlipId: slip?.id || "",
    outputTitle: "Received work",
    outputCategory: "saree",
    locationId: s.locations[0]?.id || "",
    received: "1",
    rejected: "0",
    quotedRate: "0",
    agreedRate: "0",
    qc: "needs_review",
    notes: "",
    partyChallanNo: "",
    accountingDate: "",
    alternativeDate: "",
    jobAccount: "JOB CHARGES A/C",
    barcode: "",
    inputQty: "0",
    inputUnit: "pcs",
    outputUnit: "pcs",
    cut: "0",
    bcQty: "0",
    reverseCharge: false,
  });
  const selectedSlip = s.jobIssueSlips.find((row) => row.id === state.issueSlipId) || slip;
  const selectedJobber = s.parties.find((party) => party.id === selectedSlip?.issued_to_party_id);
  const totalReceived = Number(state.received || 0);
  const totalRejected = Number(state.rejected || 0);
  const netAmount = Number(state.agreedRate || 0) * totalReceived;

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
      <div className="grid gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <FormSection title="Receive header">
            <div className={fieldGridClass()}>
              <ReadOnlyField label="Series" value="ELGIN" />
              <label className={labelClass()}>Issue slip<select className={inputClass()} value={state.issueSlipId} onChange={(e) => setState({ ...state, issueSlipId: e.target.value })}>{s.jobIssueSlips.map((row) => <option key={row.id} value={row.id}>{row.slip_number}</option>)}</select></label>
              <label className={labelClass()}>Party challan no<input className={inputClass()} value={state.partyChallanNo} onChange={(e) => setState({ ...state, partyChallanNo: e.target.value })} /></label>
              <label className={labelClass()}>Accounting date<input type="date" className={inputClass()} value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value })} /></label>
              <label className={labelClass()}>Alternative date<input type="date" className={inputClass()} value={state.alternativeDate} onChange={(e) => setState({ ...state, alternativeDate: e.target.value })} /></label>
              <ReadOnlyField label="Jobber" value={selectedJobber?.name || selectedSlip?.issued_to_party_id || "Selected jobber"} />
            </div>
          </FormSection>
          <FormSection title="Godown and job account">
            <div className={fieldGridClass()}>
              <label className={labelClass()}>Godown<select className={inputClass()} value={state.locationId} onChange={(e) => setState({ ...state, locationId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <label className={labelClass()}>Job A/C<input className={inputClass()} value={state.jobAccount} onChange={(e) => setState({ ...state, jobAccount: e.target.value })} /></label>
              <ReadOnlyField label="Allow On A/C entry" value="No" />
              <ReadOnlyField label="Plain material RCV" value="No" />
              <ReadOnlyField label="Update rates" value="Before save" />
            </div>
          </FormSection>
        </div>

        <FormSection title="Barcode [F4] / Item [F7] and receive line">
          <div className={fieldGridClass("xl:grid-cols-5 2xl:grid-cols-6")}>
            <label className={labelClass()}>Barcode<input className={inputClass()} value={state.barcode} onChange={(e) => setState({ ...state, barcode: e.target.value })} /></label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Item (received)<input className={inputClass()} value={state.outputTitle} onChange={(e) => setState({ ...state, outputTitle: e.target.value })} /></label>
            <label className={labelClass()}>Ref type<input className={inputClass()} value={state.outputCategory} onChange={(e) => setState({ ...state, outputCategory: e.target.value })} /></label>
            <label className={labelClass()}>Qty (I)<input type="number" className={inputClass()} value={state.inputQty} onChange={(e) => setState({ ...state, inputQty: e.target.value })} /></label>
            <label className={labelClass()}>Unit (I)<input className={inputClass()} value={state.inputUnit} onChange={(e) => setState({ ...state, inputUnit: e.target.value })} /></label>
            <label className={labelClass()}>Qty (R)<input type="number" className={inputClass()} value={state.received} onChange={(e) => setState({ ...state, received: e.target.value })} /></label>
            <label className={labelClass()}>Unit (R)<input className={inputClass()} value={state.outputUnit} onChange={(e) => setState({ ...state, outputUnit: e.target.value })} /></label>
            <label className={labelClass()}>Rejected<input type="number" className={inputClass()} value={state.rejected} onChange={(e) => setState({ ...state, rejected: e.target.value })} /></label>
            <label className={labelClass()}>Cut<input type="number" className={inputClass()} value={state.cut} onChange={(e) => setState({ ...state, cut: e.target.value })} /></label>
            <label className={labelClass()}>BC Qty<input type="number" className={inputClass()} value={state.bcQty} onChange={(e) => setState({ ...state, bcQty: e.target.value })} /></label>
            <label className={labelClass()}>QC status<select className={inputClass()} value={state.qc} onChange={(e) => setState({ ...state, qc: e.target.value })}><option value="passed">Passed</option><option value="needs_review">Needs review</option><option value="failed">Failed</option></select></label>
            <label className={labelClass()}>Quoted rate<input type="number" className={inputClass()} value={state.quotedRate} onChange={(e) => setState({ ...state, quotedRate: e.target.value })} /></label>
            <label className={labelClass()}>Agreed rate<input type="number" className={inputClass()} value={state.agreedRate} onChange={(e) => setState({ ...state, agreedRate: e.target.value })} /></label>
          </div>
        </FormSection>

        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <FormSection title="Billing and notes">
            <div className={fieldGridClass("2xl:grid-cols-3")}>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">
                <input type="checkbox" checked={state.reverseCharge} onChange={(e) => setState({ ...state, reverseCharge: e.target.checked })} />
                Reverse charge applicable
              </label>
              <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Notes<input className={inputClass()} value={state.notes} onChange={(e) => setState({ ...state, notes: e.target.value })} /></label>
            </div>
          </FormSection>
          <FormSection title="Receive totals">
            <div className="grid gap-2 text-sm font-semibold text-ink">
              <div className="flex justify-between gap-3"><span>Qty R</span><span>{totalReceived.toLocaleString("en-IN")} {state.outputUnit}</span></div>
              <div className="flex justify-between gap-3"><span>Qty rejected</span><span>{totalRejected.toLocaleString("en-IN")} {state.outputUnit}</span></div>
              <div className="flex justify-between gap-3"><span>Taxable amount</span><span>Rs {netAmount.toLocaleString("en-IN")}</span></div>
              <div className="flex justify-between gap-3 border-t border-border/70 pt-2"><span>Net Amt</span><span>Rs {netAmount.toLocaleString("en-IN")}</span></div>
            </div>
          </FormSection>
        </div>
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
  const [state, setState] = useState({
    itemCode: product ? getProductDisplayCode(product) : "",
    fromLocationId: fromLocation,
    toLocationId: toLocation,
    quantity: "1",
    unit: "pcs",
    rate: "0",
    reason: "Operational godown transfer",
    transferDate: new Date().toISOString().slice(0, 10),
    orderNo: "",
    sender: "",
    receiver: "",
    adjustmentMode: "Auto Ord Adjustment",
  });
  const amount = Number(state.quantity || 0) * Number(state.rate || 0);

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
      <div className="grid gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <FormSection title="Transfer header">
            <div className={fieldGridClass()}>
              <ReadOnlyField label="Series" value="ELGIN" />
              <ReadOnlyField label="No" value="Auto" />
              <label className={labelClass()}>Date<input type="date" className={inputClass()} value={state.transferDate} onChange={(e) => setState({ ...state, transferDate: e.target.value })} /></label>
              <label className={labelClass()}>Adjustment<input className={inputClass()} value={state.adjustmentMode} onChange={(e) => setState({ ...state, adjustmentMode: e.target.value })} /></label>
            </div>
          </FormSection>
          <FormSection title="Godown movement">
            <div className={fieldGridClass()}>
              <label className={labelClass()}>Source godown<select className={inputClass()} value={state.fromLocationId} onChange={(e) => setState({ ...state, fromLocationId: e.target.value })}><option value="">Current / unknown</option>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <label className={labelClass()}>Destination godown<select className={inputClass()} value={state.toLocationId} onChange={(e) => setState({ ...state, toLocationId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <ReadOnlyField label="Stock in hand" value="Available stock" />
            </div>
          </FormSection>
        </div>

        <FormSection title="Barcode [F4] and transfer line">
          <div className={fieldGridClass("xl:grid-cols-5 2xl:grid-cols-6")}>
            <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Barcode / item<input className={inputClass()} value={state.itemCode} onChange={(e) => setState({ ...state, itemCode: e.target.value })} /></label>
            <label className={labelClass()}>Order no<input className={inputClass()} value={state.orderNo} onChange={(e) => setState({ ...state, orderNo: e.target.value })} /></label>
            <label className={labelClass()}>Qty<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
            <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
            <label className={labelClass()}>Rate<input type="number" className={inputClass()} value={state.rate} onChange={(e) => setState({ ...state, rate: e.target.value })} /></label>
            <ReadOnlyField label="Amount" value={`Rs ${amount.toLocaleString("en-IN")}`} />
          </div>
        </FormSection>

        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <FormSection title="Remarks and handover">
            <div className={fieldGridClass("2xl:grid-cols-3")}>
              <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Remarks<input className={inputClass()} value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} /></label>
              <label className={labelClass()}>Sender<input className={inputClass()} value={state.sender} onChange={(e) => setState({ ...state, sender: e.target.value })} /></label>
              <label className={labelClass()}>Receiver<input className={inputClass()} value={state.receiver} onChange={(e) => setState({ ...state, receiver: e.target.value })} /></label>
            </div>
          </FormSection>
          <FormSection title="Transfer totals">
            <div className="grid gap-2 text-sm font-semibold text-ink">
              <div className="flex justify-between gap-3"><span>Total Qty</span><span>{Number(state.quantity || 0).toLocaleString("en-IN")} {state.unit}</span></div>
              <div className="flex justify-between gap-3 border-t border-border/70 pt-2"><span>Total Amt</span><span>Rs {amount.toLocaleString("en-IN")}</span></div>
            </div>
          </FormSection>
        </div>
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
  const [state, setState] = useState({
    customerName: "Walk-in Customer",
    customerPhone: "",
    productId: product?.id || "",
    rate: String(unit?.selling_price || 0),
    payment: String(unit?.selling_price || 0),
    paymentMode: "cash",
    billNo: "",
    saleDate: new Date().toISOString().slice(0, 10),
    godownId: product?.current_location_id || s.locations[0]?.id || "",
    inventoryAccount: "SALES A/C",
    agent: "",
    barcode: product ? getProductDisplayCode(product) : "",
    note: "",
    quantity: "1",
    unit: "pcs",
    discount: "0",
    hsn: "6214",
    gstRate: "5",
    shippingState: "",
    serviceInvoice: false,
    noOrderAdjustment: false,
    autoReceipt: false,
    eWayBill: false,
  });
  const lineTotal = Number(state.quantity || 0) * Number(state.rate || 0);
  const discountAmount = lineTotal * Number(state.discount || 0) / 100;
  const netBeforeTax = lineTotal - discountAmount;
  const taxAmount = netBeforeTax * Number(state.gstRate || 0) / 100;
  const payableAmount = netBeforeTax + taxAmount;

  const submit = async () => {
    try {
      const submission = await s.submitOperationalForm("sales_invoice", {
        customer_name: state.customerName,
        customer_phone: state.customerPhone,
        sale_channel: "retail",
        lines: [{ product_id: state.productId, quantity: Number(state.quantity), rate: Number(state.rate), discount: Number(state.discount), hsn_code: state.hsn, gst_rate: Number(state.gstRate) }],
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
      <div className="grid gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <FormSection title="Invoice header">
            <div className={fieldGridClass()}>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70 sm:col-span-2">
                <input type="checkbox" checked={state.serviceInvoice} onChange={(e) => setState({ ...state, serviceInvoice: e.target.checked })} />
                Service invoice
              </label>
              <ReadOnlyField label="Series" value="ELGIN" />
              <label className={labelClass()}>Bill no<input className={inputClass()} value={state.billNo} onChange={(e) => setState({ ...state, billNo: e.target.value })} /></label>
              <label className={labelClass()}>Date<input type="date" className={inputClass()} value={state.saleDate} onChange={(e) => setState({ ...state, saleDate: e.target.value })} /></label>
              <label className={labelClass()}>Party / customer<input className={inputClass()} value={state.customerName} onChange={(e) => setState({ ...state, customerName: e.target.value })} /></label>
              <label className={labelClass()}>Mobile<input className={inputClass()} value={state.customerPhone} onChange={(e) => setState({ ...state, customerPhone: e.target.value })} /></label>
            </div>
          </FormSection>
          <FormSection title="Godown and sales account">
            <div className={fieldGridClass()}>
              <label className={labelClass()}>Godown<select className={inputClass()} value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <label className={labelClass()}>Inventory A/C<input className={inputClass()} value={state.inventoryAccount} onChange={(e) => setState({ ...state, inventoryAccount: e.target.value })} /></label>
              <label className={labelClass()}>Agent<input className={inputClass()} value={state.agent} onChange={(e) => setState({ ...state, agent: e.target.value })} /></label>
              <ReadOnlyField label="Stock / last rate" value="Available stock" />
            </div>
          </FormSection>
        </div>

        <FormSection title="Barcode [F4] and sale line">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">
              <input type="checkbox" checked={state.noOrderAdjustment} onChange={(e) => setState({ ...state, noOrderAdjustment: e.target.checked })} />
              No order adjustment
            </label>
            <input className="min-h-10 min-w-[220px] flex-1 rounded-xl bg-surface px-3 text-sm font-medium text-ink outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" value={state.barcode} onChange={(e) => setState({ ...state, barcode: e.target.value })} placeholder="Barcode [F4]" />
          </div>
          <div className={fieldGridClass("xl:grid-cols-5 2xl:grid-cols-6")}>
            <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Item<select className={inputClass()} value={state.productId} onChange={(e) => {
              const selected = s.products.find((row) => row.id === e.target.value);
              const selectedUnit = selected ? s.inventoryUnits.find((row) => row.product_id === selected.id) : null;
              setState({ ...state, productId: e.target.value, barcode: selected ? getProductDisplayCode(selected) : state.barcode, rate: String(selectedUnit?.selling_price || state.rate) });
            }}>{s.products.map((row) => <option key={row.id} value={row.id}>{row.title} · {getProductDisplayCode(row)}</option>)}</select></label>
            <label className={labelClass()}>Note<input className={inputClass()} value={state.note} onChange={(e) => setState({ ...state, note: e.target.value })} /></label>
            <label className={labelClass()}>Qty<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
            <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
            <label className={labelClass()}>Rate<input type="number" className={inputClass()} value={state.rate} onChange={(e) => setState({ ...state, rate: e.target.value })} /></label>
            <label className={labelClass()}>Disc (%)<input type="number" className={inputClass()} value={state.discount} onChange={(e) => setState({ ...state, discount: e.target.value })} /></label>
            <label className={labelClass()}>HSN<input className={inputClass()} value={state.hsn} onChange={(e) => setState({ ...state, hsn: e.target.value })} /></label>
            <label className={labelClass()}>GST %<input type="number" className={inputClass()} value={state.gstRate} onChange={(e) => setState({ ...state, gstRate: e.target.value })} /></label>
            <ReadOnlyField label="Amount" value={`Rs ${payableAmount.toLocaleString("en-IN")}`} />
          </div>
        </FormSection>

        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <FormSection title="Billing terms and payment">
            <div className={fieldGridClass("2xl:grid-cols-3")}>
              <label className={labelClass()}>Shipping state<input className={inputClass()} value={state.shippingState} onChange={(e) => setState({ ...state, shippingState: e.target.value })} /></label>
              <label className={labelClass()}>Payment mode<input className={inputClass()} value={state.paymentMode} onChange={(e) => setState({ ...state, paymentMode: e.target.value })} /></label>
              <label className={labelClass()}>Payment amount<input type="number" className={inputClass()} value={state.payment} onChange={(e) => setState({ ...state, payment: e.target.value })} /></label>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">
                <input type="checkbox" checked={state.autoReceipt} onChange={(e) => setState({ ...state, autoReceipt: e.target.checked })} />
                Auto receipt
              </label>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">
                <input type="checkbox" checked={state.eWayBill} onChange={(e) => setState({ ...state, eWayBill: e.target.checked })} />
                E-way bill generated
              </label>
            </div>
          </FormSection>
          <FormSection title="Bill value">
            <div className="grid gap-2 text-sm font-semibold text-ink">
              <div className="flex justify-between gap-3"><span>Total Qty</span><span>{Number(state.quantity || 0).toLocaleString("en-IN")} {state.unit}</span></div>
              <div className="flex justify-between gap-3"><span>Gross bill value</span><span>Rs {lineTotal.toLocaleString("en-IN")}</span></div>
              <div className="flex justify-between gap-3"><span>Total discount</span><span>Rs {discountAmount.toLocaleString("en-IN")}</span></div>
              <div className="flex justify-between gap-3"><span>Tax</span><span>Rs {taxAmount.toLocaleString("en-IN")}</span></div>
              <div className="flex justify-between gap-3 border-t border-border/70 pt-2"><span>Payable amount</span><span>Rs {payableAmount.toLocaleString("en-IN")}</span></div>
            </div>
          </FormSection>
        </div>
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
  const [state, setState] = useState({
    saleId: sale?.id || "",
    productId: firstLine?.product_id || s.products[0]?.id || "",
    reason: "Customer return",
    condition: "returned",
    refund: "0",
    billNo: "",
    partyBillNo: "",
    party: sale?.customer_name || "Walk-in Customer",
    accountingDate: "",
    alternativeDate: "",
    originalInvoiceNo: sale?.invoice_number || "",
    godownId: s.locations[0]?.id || "",
    inventoryAccount: "SALES RETURN A/C",
    agent: "",
    hsn: "6214",
    barcode: firstLine?.product_id || "",
    quantity: "1",
    unit: "pcs",
    rate: String(firstLine?.selling_price || 0),
    discount: "0",
    shippingState: "",
    reverseCharge: false,
    ignoreGst: false,
    manualGst: false,
  });
  const grossAmount = Number(state.quantity || 0) * Number(state.rate || 0);
  const netAmount = Math.max(0, grossAmount - grossAmount * Number(state.discount || 0) / 100);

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
      <div className="grid gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <FormSection title="Return header">
            <div className={fieldGridClass()}>
              <ReadOnlyField label="Series" value="ELGIN" />
              <label className={labelClass()}>Sale bill<select className={inputClass()} value={state.saleId} onChange={(e) => {
                const selectedSale = s.saleEntries.find((row) => row.id === e.target.value);
                setState({ ...state, saleId: e.target.value, originalInvoiceNo: selectedSale?.invoice_number || state.originalInvoiceNo, party: selectedSale?.customer_name || state.party });
              }}>{s.saleEntries.map((row) => <option key={row.id} value={row.id}>{row.invoice_number || row.id}</option>)}</select></label>
              <label className={labelClass()}>Party bill no<input className={inputClass()} value={state.partyBillNo} onChange={(e) => setState({ ...state, partyBillNo: e.target.value })} /></label>
              <label className={labelClass()}>Accounting date<input type="date" className={inputClass()} value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value })} /></label>
              <label className={labelClass()}>Alternative date<input type="date" className={inputClass()} value={state.alternativeDate} onChange={(e) => setState({ ...state, alternativeDate: e.target.value })} /></label>
              <label className={labelClass()}>Party<input className={inputClass()} value={state.party} onChange={(e) => setState({ ...state, party: e.target.value })} /></label>
            </div>
          </FormSection>
          <FormSection title="Return stock account">
            <div className={fieldGridClass()}>
              <label className={labelClass()}>Godown<select className={inputClass()} value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
              <label className={labelClass()}>Inventory A/C<input className={inputClass()} value={state.inventoryAccount} onChange={(e) => setState({ ...state, inventoryAccount: e.target.value })} /></label>
              <label className={labelClass()}>Agent<input className={inputClass()} value={state.agent} onChange={(e) => setState({ ...state, agent: e.target.value })} /></label>
              <label className={labelClass()}>HSN<input className={inputClass()} value={state.hsn} onChange={(e) => setState({ ...state, hsn: e.target.value })} /></label>
            </div>
          </FormSection>
        </div>

        <FormSection title="Original invoice and return line">
          <div className={fieldGridClass("xl:grid-cols-5 2xl:grid-cols-6")}>
            <label className={labelClass()}>Original invoice no<input className={inputClass()} value={state.originalInvoiceNo} onChange={(e) => setState({ ...state, originalInvoiceNo: e.target.value })} /></label>
            <label className={labelClass()}>Barcode [F4]<input className={inputClass()} value={state.barcode} onChange={(e) => setState({ ...state, barcode: e.target.value })} /></label>
            <label className="grid min-w-0 gap-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted sm:col-span-2">Item<select className={inputClass()} value={state.productId} onChange={(e) => {
              const selected = s.products.find((row) => row.id === e.target.value);
              setState({ ...state, productId: e.target.value, barcode: selected ? getProductDisplayCode(selected) : state.barcode });
            }}>{s.products.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
            <label className={labelClass()}>Note / reason<input className={inputClass()} value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} /></label>
            <label className={labelClass()}>Qty<input type="number" className={inputClass()} value={state.quantity} onChange={(e) => setState({ ...state, quantity: e.target.value })} /></label>
            <label className={labelClass()}>Unit<input className={inputClass()} value={state.unit} onChange={(e) => setState({ ...state, unit: e.target.value })} /></label>
            <label className={labelClass()}>Rate<input type="number" className={inputClass()} value={state.rate} onChange={(e) => setState({ ...state, rate: e.target.value })} /></label>
            <label className={labelClass()}>Disc (%)<input type="number" className={inputClass()} value={state.discount} onChange={(e) => setState({ ...state, discount: e.target.value })} /></label>
            <label className={labelClass()}>Condition<input className={inputClass()} value={state.condition} onChange={(e) => setState({ ...state, condition: e.target.value })} /></label>
            <ReadOnlyField label="Gross amount" value={`Rs ${grossAmount.toLocaleString("en-IN")}`} />
          </div>
        </FormSection>

        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <FormSection title="Billing terms">
            <div className={fieldGridClass("2xl:grid-cols-3")}>
              <label className={labelClass()}>Shipping state<input className={inputClass()} value={state.shippingState} onChange={(e) => setState({ ...state, shippingState: e.target.value })} /></label>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">
                <input type="checkbox" checked={state.reverseCharge} onChange={(e) => setState({ ...state, reverseCharge: e.target.checked })} />
                Reverse charge
              </label>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">
                <input type="checkbox" checked={state.ignoreGst} onChange={(e) => setState({ ...state, ignoreGst: e.target.checked })} />
                Ignore GST
              </label>
              <label className="flex min-h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/70">
                <input type="checkbox" checked={state.manualGst} onChange={(e) => setState({ ...state, manualGst: e.target.checked })} />
                Manual GST
              </label>
            </div>
          </FormSection>
          <FormSection title="Return totals">
            <div className="grid gap-2 text-sm font-semibold text-ink">
              <div className="flex justify-between gap-3"><span>Total Qty</span><span>{Number(state.quantity || 0).toLocaleString("en-IN")} {state.unit}</span></div>
              <div className="flex justify-between gap-3"><span>Gross Total</span><span>Rs {grossAmount.toLocaleString("en-IN")}</span></div>
              <div className="flex justify-between gap-3"><span>Refund</span><span>Rs {Number(state.refund || 0).toLocaleString("en-IN")}</span></div>
              <div className="flex justify-between gap-3 border-t border-border/70 pt-2"><span>Net Amt</span><span>Rs {netAmount.toLocaleString("en-IN")}</span></div>
            </div>
          </FormSection>
        </div>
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

function WorkspaceTabContent({ tab }: { tab: WorkspaceTab }) {
  const form = getWorkerForm(tab.formKey);
  if (!form) return null;
  if (tab.formKey === "purchase_entry") return <PurchaseInvoiceForm form={form} />;
  if (tab.formKey === "purchase_return") return <PurchaseReturnForm form={form} />;
  if (tab.formKey === "job_issue") return <JobIssueForm form={form} />;
  if (tab.formKey === "job_receive") return <JobReceiveForm form={form} />;
  if (tab.formKey === "godown_transfer") return <GodownTransferForm form={form} />;
  if (tab.formKey === "sales_invoice") return <SalesInvoiceForm form={form} />;
  if (tab.formKey === "sales_return") return <SalesReturnForm form={form} />;
  return null;
}

function tabLabel(tab: WorkspaceTab) {
  return getWorkerForm(tab.formKey)?.label || tab.formKey;
}

function categoryForFormKey(key: WorkerFormKey): WorkerFormCategory {
  return WORKER_MENUS.find((menu) => menu.keys.includes(key))?.category || "purchase";
}

export function MyWorkWorkspace() {
  const store = useOSStore();
  const [activeMenu, setActiveMenu] = useState<WorkerFormCategory>("purchase");
  const [openTabs, setOpenTabs] = useState<WorkspaceTab[]>(defaultWorkspaceTabs());
  const [activeTabId, setActiveTabId] = useState(`form:${DEFAULT_FORM_KEY}`);
  const [hydratedUserId, setHydratedUserId] = useState<string | null>(null);

  const userId = store.activeUser.id;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedForm = params.get("form");
    const restoredTabs = readOpenTabs(userId);
    const initialTabs = isWorkerFormKey(requestedForm) && !restoredTabs.some((tab) => tab.id === `form:${requestedForm}`)
      ? [...restoredTabs, { id: `form:${requestedForm}`, type: "form" as const, formKey: requestedForm }]
      : restoredTabs;
    const initialActiveTabId = isWorkerFormKey(requestedForm) ? `form:${requestedForm}` : readActiveTabId(userId, initialTabs);
    setOpenTabs(initialTabs);
    setActiveTabId(initialActiveTabId);
    const activeTab = initialTabs.find((tab) => tab.id === initialActiveTabId);
    if (activeTab?.type === "form") {
      setActiveMenu(categoryForFormKey(activeTab.formKey));
      writeLastFormKey(userId, activeTab.formKey);
    }
    setHydratedUserId(userId);
  }, [userId]);

  useEffect(() => {
    if (hydratedUserId !== userId) return;
    writeOpenTabs(userId, openTabs);
  }, [hydratedUserId, openTabs, userId]);

  useEffect(() => {
    if (hydratedUserId !== userId) return;
    writeActiveTabId(userId, activeTabId);
  }, [activeTabId, hydratedUserId, userId]);

  const groupedForms = WORKER_MENUS.map((menu) => ({
    ...menu,
    forms: menu.keys.map(getWorkerForm).filter(Boolean) as OperationalFormDefinition[],
  }));

  const openForm = (key: WorkerFormKey) => {
    const tabId = `form:${key}`;
    writeLastFormKey(userId, key);
    setOpenTabs((tabs) => tabs.some((tab) => tab.id === tabId) ? tabs : [...tabs, { id: tabId, type: "form", formKey: key }]);
    setActiveTabId(tabId);
    setActiveMenu(categoryForFormKey(key));
  };

  const activateTab = (tab: WorkspaceTab) => {
    setActiveTabId(tab.id);
    if (tab.type === "form") {
      setActiveMenu(categoryForFormKey(tab.formKey));
      writeLastFormKey(userId, tab.formKey);
    }
  };

  const closeTab = (tabId: string) => {
    setOpenTabs((tabs) => {
      const index = tabs.findIndex((tab) => tab.id === tabId);
      const nextTabs = tabs.filter((tab) => tab.id !== tabId);
      if (activeTabId === tabId) {
        const nextActive = nextTabs[index] || nextTabs[index - 1] || nextTabs[0];
        setActiveTabId(nextActive?.id || "");
        if (nextActive?.type === "form") setActiveMenu(categoryForFormKey(nextActive.formKey));
      }
      return nextTabs;
    });
  };

  const activeGroup = groupedForms.find((group) => group.category === activeMenu) || groupedForms[0];

  return (
    <div className="grid gap-4 [&_input]:min-h-8 [&_section]:p-3 [&_select]:min-h-8">
      <section className="rounded-2xl bg-card ring-1 ring-border/80">
        <div className="border-b border-border/70 p-3">
          <nav className="flex flex-wrap gap-1" aria-label="Worker modules">
            {groupedForms.map((group) => (
              <button
                key={group.category}
                type="button"
                onClick={() => setActiveMenu(group.category)}
                className={`inline-flex h-9 items-center rounded-xl px-3 text-sm font-semibold transition ${activeMenu === group.category ? "bg-sage text-white" : "text-ink hover:bg-sageSoft hover:text-sageDark"}`}
              >
                {group.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex flex-wrap gap-2 p-3">
          {activeGroup.forms.map((form) => {
            const formKey = form.form_key as WorkerFormKey;
            const selected = activeTabId === `form:${formKey}`;
            return (
              <button
                key={form.form_key}
                type="button"
                onClick={() => openForm(formKey)}
                className={`inline-flex h-9 items-center rounded-xl px-3 text-sm font-semibold ring-1 ring-border/80 transition ${selected ? "bg-sageSoft text-sageDark" : "bg-card text-ink hover:bg-surface"}`}
              >
                {form.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl bg-card ring-1 ring-border/80">
        {openTabs.length > 0 ? (
          <div className="flex items-center gap-1 overflow-x-auto border-b border-border/70 bg-surface/70 px-2 pt-2">
            {openTabs.map((tab) => (
              <div key={tab.id} className={`flex h-9 items-center gap-1 rounded-t-xl border border-b-0 px-2 text-sm font-semibold ${activeTabId === tab.id ? "border-border bg-card text-ink" : "border-transparent text-muted hover:bg-card/70 hover:text-ink"}`}>
                <button type="button" onClick={() => activateTab(tab)} className="max-w-[190px] truncate px-1">
                  {tabLabel(tab)}
                </button>
                <button type="button" onClick={() => closeTab(tab.id)} className="rounded-lg p-1 text-muted hover:bg-urgentSoft hover:text-urgent" aria-label={`Close ${tabLabel(tab)}`}>
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="p-3">
          {openTabs.length ? openTabs.map((tab) => (
            <div key={tab.id} className={tab.id === activeTabId ? "block" : "hidden"}>
              <WorkspaceTabContent tab={tab} />
            </div>
          )) : (
            <div className="rounded-2xl border border-dashed border-border bg-paper p-6 text-center">
              <p className="text-sm font-semibold text-ink">Open a form to begin</p>
              <p className="mt-1 text-sm font-medium text-muted">Purchase, Production, and Sales forms are available above.</p>
            </div>
          )}
        </div>
      </section>

    </div>
  );
}
