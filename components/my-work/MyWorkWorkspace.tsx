"use client";

import { ChangeEvent, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, ClipboardCheck, ClipboardList, Copy, ExternalLink, FileText, PackageCheck, Paperclip, Pencil, Printer, ReceiptText, RotateCcw, ScanLine, ShoppingBag, Trash2, X } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { operationalForms, type OperationalFormDefinition, type OperationalFormKey } from "@/lib/operational-form-registry";
import { getWorkerWorkflowDefinitions, isWorkerOperationalFormKey, type WorkerOperationalFormKey } from "@/lib/operational-workflows";
import { getProductDisplayCode } from "@/lib/business-product-codes";
import { satva } from "@/lib/satva-ui";
import { useWorkerFormMode } from "@/lib/worker-form-mode";
import { getAttentionActionLabel, getItemGstRate, getItemNeedsAttention, getNextRecommendedAction, withItemGstRate } from "@/lib/worker-item-details";
import type { ExternalParty, InventoryLocation, InventoryUnit, ItemMaster, Product, ProductMedia, ProductVersion } from "@/lib/os-types";

type WorkerFormKey = WorkerOperationalFormKey;

type WorkerFormCategory = "purchase" | "production" | "sales";
type WorkspaceTab = { id: string; type: "form"; formKey: WorkerFormKey };
type WorkerAttachment = { media_url: string; media_type: ProductMedia["media_type"]; file_name?: string | null };
type OpenWorkerForm = (key: WorkerFormKey) => void;
type PurchaseEntryRow = {
  id: string;
  productId: string;
  itemMasterId?: string | null;
  itemName?: string | null;
  appCode: string;
  barcode: string;
  supplierItemCode?: string | null;
  marker: string;
  quantity: string;
  unit: string;
  rate: string;
  discount: string;
  gstRate: string;
  hsn?: string | null;
  masterStatus?: "linked" | "unmatched" | "pending";
};

const DEFAULT_FORM_KEY: WorkerFormKey = "purchase_entry";
const LAST_FORM_STORAGE_PREFIX = "satvaseekr:last_opened_operational_form_key";
const OPEN_TABS_STORAGE_PREFIX = "satvaseekr-worker-open-workspace-tabs";
const ACTIVE_TAB_STORAGE_PREFIX = "satvaseekr-worker-active-workspace-tab";
const PURCHASE_DRAFT_STORAGE_PREFIX = "satvaseekr-worker-purchase-entry-draft";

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

function formatInr(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number.isFinite(value) ? value : 0);
}

function lineGross(row: PurchaseEntryRow) {
  return Number(row.quantity || 0) * Number(row.rate || 0);
}

function lineTaxable(row: PurchaseEntryRow) {
  const gross = lineGross(row);
  return gross - (gross * Number(row.discount || 0) / 100);
}

function lineTax(row: PurchaseEntryRow) {
  return lineTaxable(row) * Number(row.gstRate || 0) / 100;
}

function lineNet(row: PurchaseEntryRow) {
  return lineTaxable(row) + lineTax(row);
}

// ---- Shared Satvaseekr Worker OS ERP form grammar (Figma Master visual standard) ----
const ERP_LABEL = satva.fieldLabel;
const ERP_INPUT = satva.input;
const ERP_INPUT_RO = satva.inputReadonly;
const ERP_CELL = satva.cellStrong;
const ERP_CELL_NUM = satva.cellNum;

function productMarker(title: string, index: number) {
  const parts = (title || "").split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "I") + (parts[1]?.[0] || String(index + 1))).toUpperCase();
}

function ErpShell({ children }: { children: React.ReactNode }) {
  return <section className={satva.shell}>{children}</section>;
}

function RecordToolbar({ voucher, saved, onEdit, onCopy, onDelete, onPrint, printDisabled, gst, onGstChange }: {
  voucher: string; saved: string;
  onEdit?: () => void; onCopy?: () => void; onDelete?: () => void; onPrint?: () => void; printDisabled?: boolean;
  gst?: string; onGstChange?: (value: string) => void;
}) {
  return (
    <header className="flex min-h-9 flex-wrap items-center gap-2 border-b border-[#e4d9c8] bg-[#fbf8f1] px-3 py-1">
      <span className="font-mono text-[13px] font-semibold text-ink">{voucher}</span>
      <span className={satva.badgeDraft}>● Draft</span>
      <span className="text-[11px] font-medium text-[#aca397]">{saved}</span>
      <div className="ml-auto flex flex-wrap items-center gap-0.5 text-[11px] font-semibold text-muted">
        {onEdit && <button type="button" onClick={onEdit} className={satva.btnGhost}><Pencil size={12} />Edit</button>}
        {onCopy && <button type="button" onClick={onCopy} className={satva.btnGhost}><Copy size={12} />Copy</button>}
        {onDelete && <button type="button" onClick={onDelete} className={`${satva.btnGhost} hover:text-urgent`}><Trash2 size={12} />Delete</button>}
        {onPrint && <button type="button" disabled={printDisabled} onClick={onPrint} className={`${satva.btnGhost} disabled:opacity-45`}><Printer size={12} />Print</button>}
        {onGstChange && <select value={gst} onChange={(e) => onGstChange(e.target.value)} className="ml-1 h-7 border border-[#d5e0d6] bg-sageSoft px-2 text-[11px] font-semibold text-sageDark outline-none"><option>GST</option><option>No GST</option></select>}
      </div>
    </header>
  );
}

function ErpLayout({ contextOpen, context, children }: { contextOpen: boolean; context?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={contextOpen ? "relative grid flex-1 lg:grid-cols-[minmax(0,1fr)_340px]" : "relative grid flex-1"}>
      <main className="min-w-0 px-3 pb-4 pt-3">{children}</main>
      {contextOpen && context}
    </div>
  );
}

function ContextPanel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <aside className={`absolute bottom-0 right-0 top-0 z-20 w-[min(340px,calc(100%-16px))] min-w-0 overflow-y-auto ${satva.panel} shadow-[0_8px_24px_rgba(33,54,41,0.08)] lg:static lg:w-auto lg:shadow-none`}>
      <div className={satva.panelHeader}>
        <h3 className={satva.sectionTitle}>{title}</h3>
        <button type="button" onClick={onClose} className="text-muted hover:text-ink"><X size={14} /></button>
      </div>
      <div className="grid gap-3 p-3">{children}</div>
    </aside>
  );
}

function ContextHead({ marker, photo, title, code, sub }: { marker: string; photo?: string | null; title: string; code?: string | null; sub?: string | null }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-[#e4d9c8] pb-2.5">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt={title} className="h-11 w-11 shrink-0 object-cover" />
      ) : <div className="flex h-11 w-11 shrink-0 items-center justify-center bg-sageSoft font-mono text-sm font-semibold text-sageDark">{marker}</div>}
      <div className="min-w-0">
        <h4 className="truncate text-[13px] font-semibold text-ink">{title}</h4>
        {code && <p className="truncate font-mono text-[11px] font-medium text-muted">{code}</p>}
        {sub && <p className="truncate font-mono text-[11px] text-[#aca397]">{sub}</p>}
      </div>
    </div>
  );
}

function InfoGrid({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2">
      {items.map(([label, value]) => (
        <div key={label}><p className={satva.label}>{label}</p><p className="text-[12px] font-medium text-ink">{value || "—"}</p></div>
      ))}
    </div>
  );
}

function ContextWarn({ children }: { children: React.ReactNode }) {
  return <p className="border border-[#e8d5a0] bg-[#fbf6e8] px-2.5 py-1.5 text-[12px] font-medium text-[#8a6a28]">{children}</p>;
}

function ContextLinks({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-1.5 border-t border-[#e4d9c8] pt-2.5 text-[12px] font-semibold text-sageDark">{children}</div>;
}

function ContextLink({ icon, label, disabled, onClick }: { icon: React.ReactNode; label: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" disabled={disabled} onClick={onClick} className="inline-flex items-center gap-2 text-left disabled:opacity-40">{icon}{label}</button>;
}

function ItemDetailsContent({
  product,
  item,
  version,
  unit,
  location,
  supplier,
  photo,
  marker,
  code,
  onOpenForm,
  onStatus,
}: {
  product?: Product | null;
  item?: ItemMaster | null;
  version?: ProductVersion | null;
  unit?: InventoryUnit | null;
  location?: InventoryLocation | null;
  supplier?: ExternalParty | null;
  photo?: string | null;
  marker: string;
  code?: string | null;
  onOpenForm: OpenWorkerForm;
  onStatus?: (message: string) => void;
}) {
  const s = useOSStore();
  const [editing, setEditing] = useState(false);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [draft, setDraft] = useState({
    item_name: item?.item_name || product?.title || "",
    supplier_item_code: item?.supplier_item_code || product?.supplier_item_code || "",
    category: item?.category || product?.category || "",
    item_type: item?.item_type || product?.product_type || "",
    fabric: item?.fabric || "",
    colour: item?.colour || product?.color_note || "",
    hsn_sac: item?.hsn_sac || "",
    gst_rate: getItemGstRate(item),
    default_unit: item?.default_unit || version?.unit || unit?.sku || "pcs",
    notes: item?.notes || "",
  });

  useEffect(() => {
    setDraft({
      item_name: item?.item_name || product?.title || "",
      supplier_item_code: item?.supplier_item_code || product?.supplier_item_code || "",
      category: item?.category || product?.category || "",
      item_type: item?.item_type || product?.product_type || "",
      fabric: item?.fabric || "",
      colour: item?.colour || product?.color_note || "",
      hsn_sac: item?.hsn_sac || "",
      gst_rate: getItemGstRate(item),
      default_unit: item?.default_unit || version?.unit || unit?.sku || "pcs",
      notes: item?.notes || "",
    });
  }, [item, product, unit?.sku, version?.unit]);

  const invoiceLinked = product ? s.purchaseLines.some((line) => line.product_id === product.id || line.mapped_product_passport_id === product.id) : false;
  const hasOpenQcIssue = product ? s.qcRecords.some((record) => record.product_id === product.id && !["resolved", "accepted_with_discount"].includes(record.resolution_status)) : false;
  const activeJob = product ? s.jobs.find((job) => job.product_id === product.id && !["completed", "cancelled"].includes(job.status)) : null;
  const barcodeLabelPrinted = Boolean(product?.label_printed || item?.label_printed);
  const recommended = getNextRecommendedAction({ product, item, version, inventoryUnit: unit, location, supplier, invoiceLinked, barcodeLabelPrinted, hasOpenQcIssue, activeJobDueDate: activeJob?.due_date || null });
  const needs = getItemNeedsAttention({ product, item, version, inventoryUnit: unit, location, supplier, invoiceLinked, barcodeLabelPrinted, hasOpenQcIssue, activeJobDueDate: activeJob?.due_date || null }).slice(0, 4);
  const movements = product ? s.movements.filter((movement) => movement.product_id === product.id).slice(0, 5) : [];
  const stockQty = item?.current_stock_quantity ?? unit?.quantity ?? version?.quantity ?? 0;
  const stockUnit = item?.default_unit || version?.unit || unit?.sku || "pcs";
  const displayCode = code || (product ? getProductDisplayCode(product) : item?.business_item_code || item?.id);

  const patchItem = (patch: Parameters<typeof s.updateItemMaster>[1], message: string) => {
    if (!item) return;
    const updated = s.updateItemMaster(item.id, patch);
    if (updated) {
      setEditing(false);
      setEditingField(null);
      onStatus?.(message);
    }
  };

  const runRecommended = async () => {
    if (recommended.actionType === "open_form" && recommended.formKey && isWorkerFormKey(recommended.formKey)) {
      onOpenForm(recommended.formKey);
      return;
    }
    if (recommended.key === "print_label" && product && typeof window !== "undefined") {
      window.open(`/print/barcode/${product.id}`, "_blank", "noopener,noreferrer");
      onStatus?.("Barcode label opened for printing.");
      return;
    }
    if (recommended.key === "code") {
      await generateCode();
      return;
    }
    if (recommended.key === "barcode") {
      await generateBarcode();
      return;
    }
    if (recommended.key === "repair_history" && item) {
      const created = await s.createProductPassportFromItem(item.id, { quantity: item.current_stock_quantity || 1, location_id: item.preferred_location_id || location?.id || null });
      onStatus?.(created ? "Item history repaired and linked to current stock." : "Item history repair could not be completed.");
      return;
    }
    if (recommended.key === "update_hsn") {
      setEditingField("hsn_sac");
      return;
    }
    if (recommended.key === "update_gst") {
      setEditingField("gst_rate");
      return;
    }
    if (recommended.key === "view_history") {
      setHistoryOpen(true);
    }
  };

  const saveItem = () => {
    if (!item) return;
    patchItem({
      item_name: draft.item_name,
      supplier_item_code: draft.supplier_item_code || null,
      category: draft.category,
      item_type: draft.item_type,
      fabric: draft.fabric || null,
      colour: draft.colour || null,
      hsn_sac: draft.hsn_sac || null,
      default_unit: draft.default_unit || null,
      notes: withItemGstRate({ notes: draft.notes }, draft.gst_rate) || null,
    }, "Item details saved.");
  };

  const saveField = (field: keyof typeof draft) => {
    if (!item) return;
    const patch: Parameters<typeof s.updateItemMaster>[1] = {};
    if (field === "item_name") patch.item_name = draft.item_name;
    if (field === "supplier_item_code") patch.supplier_item_code = draft.supplier_item_code || null;
    if (field === "category") patch.category = draft.category || "Uncategorised";
    if (field === "item_type") patch.item_type = draft.item_type || "Material";
    if (field === "fabric") patch.fabric = draft.fabric || null;
    if (field === "colour") patch.colour = draft.colour || null;
    if (field === "hsn_sac") patch.hsn_sac = draft.hsn_sac || null;
    if (field === "default_unit") patch.default_unit = draft.default_unit || null;
    if (field === "gst_rate") patch.notes = withItemGstRate(item, draft.gst_rate) || null;
    patchItem(patch, "Item detail updated.");
  };

  const generateCode = async () => {
    if (!item) return;
    const result = await s.generateItemInternalCode(item.id);
    onStatus?.(result.ok && result.code ? `Internal item code generated: ${result.code}.` : (result.errors || ["Internal item code could not be generated."]).join(" "));
  };

  const generateBarcode = async () => {
    if (!item) return;
    const result = await s.generateItemBarcode(item.id);
    onStatus?.(result.ok && result.barcode ? `Barcode generated: ${result.barcode}.` : (result.errors || ["Barcode could not be generated."]).join(" "));
  };

  const openActionForNeed = async (key: string) => {
    if (key === "repair_history" && item) {
      const created = await s.createProductPassportFromItem(item.id, { quantity: item.current_stock_quantity || 1, location_id: item.preferred_location_id || location?.id || null });
      onStatus?.(created ? "Item history repaired and linked to current stock." : "Item history repair could not be completed.");
      return;
    }
    if (key === "barcode") {
      await generateBarcode();
      return;
    }
    if (key === "code") {
      await generateCode();
      return;
    }
    if (key === "label") {
      if (product && typeof window !== "undefined") {
        window.open(`/print/barcode/${product.id}`, "_blank", "noopener,noreferrer");
        onStatus?.("Barcode label opened for printing.");
      } else {
        onStatus?.("Generate barcode and linked stock record before printing a label.");
      }
      return;
    }
    if (key === "invoice") {
      onOpenForm("purchase_entry");
      return;
    }
    if (key === "hsn") {
      setEditingField("hsn_sac");
      return;
    }
    if (key === "gst") {
      setEditingField("gst_rate");
      return;
    }
    if (key === "supplier_code") {
      setEditingField("supplier_item_code");
      return;
    }
    if (key === "location" || key === "stock") {
      setHistoryOpen(true);
      return;
    }
    if (key === "production" || key === "overdue") {
      onOpenForm("job_receive");
      return;
    }
    if (key === "qc") {
      onOpenForm("job_issue");
      return;
    }
    if (key === "image") {
      onStatus?.("Image updates are handled from Item Master media controls.");
    }
  };

  const editableField = (
    label: string,
    field: keyof typeof draft,
    value: string | null | undefined,
    options?: string[],
    missingLabel?: string,
  ) => {
    const active = editing || editingField === field;
    if (active) {
      const commonProps = {
        value: draft[field],
        onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((current) => ({ ...current, [field]: event.target.value })),
        onBlur: () => saveField(field),
        className: "h-8 w-full border border-[#d8cdbc] bg-white px-2 text-right text-[12px] font-semibold text-ink outline-none focus:border-sage",
      };
      return (
        <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 text-[12px]" key={label}>
          <span className="font-medium text-muted">{label}</span>
          {options ? (
            <select {...commonProps}>
              {options.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          ) : <input {...commonProps} autoFocus={editingField === field} />}
        </div>
      );
    }
    return (
      <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 text-[12px]" key={label}>
        <span className="font-medium text-muted">{label}</span>
        <button type="button" onClick={() => setEditingField(field)} className={`min-w-0 justify-self-end text-right font-semibold decoration-dotted underline-offset-4 hover:text-sageDark ${value ? "text-ink underline" : "italic text-[#b55218]"}`}>
          {value || missingLabel || `Add ${label}`}
        </button>
      </div>
    );
  };

  return (
    <>
      {supplierOpen ? (
        <div className="grid gap-3">
          <button type="button" onClick={() => setSupplierOpen(false)} className="w-fit text-[11px] font-semibold text-sageDark">Back to Item</button>
          <ContextHead marker={supplier?.supplier_code || "SP"} title={supplier?.name || item?.supplier_name || "Supplier Details"} code={supplier?.supplier_code || null} sub={supplier?.gstin || "GSTIN not added"} />
          <InfoGrid items={[
            ["Phone", supplier?.phone || "—"],
            ["Location", supplier?.location || "—"],
            ["Payment terms", String(supplier?.metadata?.payment_terms || supplier?.metadata?.default_payment_terms || "—")],
            ["Linked item", item?.item_name || "—"],
          ]} />
          <ContextLinks>
            <ContextLink icon={<ExternalLink size={15} />} label="Open Supplier Details" onClick={() => {
              if (typeof window !== "undefined") window.open(`/master?tab=suppliers`, "_blank", "noopener,noreferrer");
            }} />
          </ContextLinks>
        </div>
      ) : null}
      {!supplierOpen && (
        <>
      <div className="flex items-start gap-3">
        <button type="button" onClick={() => onStatus?.("Image changes are handled from Item Master media controls.")} className="shrink-0" aria-label="Upload or change item image">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt={item?.item_name || product?.title || "Item"} className="h-12 w-12 object-cover" />
          ) : <span className="flex h-12 w-12 items-center justify-center bg-sageSoft font-mono text-sm font-semibold text-sageDark">{marker}</span>}
        </button>
        <div className="min-w-0 flex-1">
          {editableField("", "item_name", item?.item_name || product?.title, undefined, "Add name")}
          {(supplier?.name || item?.supplier_name) && (
            <button type="button" onClick={() => setSupplierOpen(true)} className="mt-1 truncate text-[12px] font-semibold text-sageDark underline decoration-dotted underline-offset-4">
              {supplier?.name || item?.supplier_name}
            </button>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setEditingField("category")} className="border border-[#d8cdbc] bg-[#f7f3ea] px-2 py-0.5 text-[11px] font-semibold text-muted">{item?.category || product?.category || "Add category"}</button>
            <button type="button" onClick={() => setEditingField("item_type")} className="border border-[#d8cdbc] bg-[#f7f3ea] px-2 py-0.5 text-[11px] font-semibold text-muted">{item?.item_type || product?.product_type || "Add type"}</button>
          </div>
        </div>
      </div>
      <button type="button" onClick={() => setHistoryOpen(true)} className="flex items-center justify-between border border-[#e4d9c8] bg-[#f7f3ea] px-2.5 py-2 text-left text-[12px]">
        <span><strong className="text-base text-sageDark">{stockQty} {stockUnit}</strong> <span className="ml-2 text-muted">{location?.name || "Location missing"}</span></span>
        <span className="font-semibold text-muted">View movements ↗</span>
      </button>
      <div className="flex items-center justify-between gap-2">
        <p className={satva.sectionTitle}>Next Action</p>
        {item && <button type="button" onClick={() => setEditing((value) => !value)} className="text-[11px] font-semibold text-sageDark">{editing ? "Cancel" : "Edit"}</button>}
      </div>
      {editing ? (
        <div className="grid gap-2">
          <input value={draft.item_name} onChange={(event) => setDraft((current) => ({ ...current, item_name: event.target.value }))} className={ERP_INPUT} placeholder="Item name" />
          <div className="grid grid-cols-2 gap-2">
            <input value={draft.supplier_item_code} onChange={(event) => setDraft((current) => ({ ...current, supplier_item_code: event.target.value }))} className={ERP_INPUT} placeholder="Supplier item code" />
            <input value={draft.hsn_sac} onChange={(event) => setDraft((current) => ({ ...current, hsn_sac: event.target.value }))} className={ERP_INPUT} placeholder="HSN/SAC" />
            <input value={draft.category} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))} className={ERP_INPUT} placeholder="Category" />
            <input value={draft.item_type} onChange={(event) => setDraft((current) => ({ ...current, item_type: event.target.value }))} className={ERP_INPUT} placeholder="Item type" />
            <input value={draft.fabric} onChange={(event) => setDraft((current) => ({ ...current, fabric: event.target.value }))} className={ERP_INPUT} placeholder="Material/fabric" />
            <input value={draft.colour} onChange={(event) => setDraft((current) => ({ ...current, colour: event.target.value }))} className={ERP_INPUT} placeholder="Colour" />
            <input value={draft.default_unit} onChange={(event) => setDraft((current) => ({ ...current, default_unit: event.target.value }))} className={ERP_INPUT} placeholder="Unit" />
            <input value={draft.gst_rate} onChange={(event) => setDraft((current) => ({ ...current, gst_rate: event.target.value }))} className={ERP_INPUT} placeholder="GST %" />
          </div>
          <input value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} className={ERP_INPUT} placeholder="Notes" />
          <button type="button" onClick={saveItem} className="h-8 bg-sage px-3 text-[12px] font-semibold text-white hover:bg-sageDark">Save Changes</button>
        </div>
      ) : (
        <div className="rounded-md border border-[#d5e0d6] bg-sageSoft/70 p-2">
          <button type="button" onClick={() => { void runRecommended(); }} className="w-full text-left text-[13px] font-semibold text-ink hover:text-sageDark">{recommended.label}</button>
          <p className="mt-1 text-[11px] font-medium text-muted">{recommended.reason}</p>
        </div>
      )}
      {needs.length > 0 && (
        <div className="grid gap-1.5">
          <p className={satva.sectionTitle}>Needs Attention</p>
          {needs.map((need) => (
            <div key={need.key} className={`flex items-center justify-between gap-2 border px-2 py-1 text-[11px] font-medium ${need.severity === "urgent" ? "border-urgent/20 bg-urgentSoft text-urgent" : need.severity === "warning" ? "border-[#e8d5a0] bg-[#fbf6e8] text-[#8a6a28]" : "border-border bg-surface text-muted"}`}>
              <span>{need.label}</span>
              <button type="button" onClick={() => { void openActionForNeed(need.key); }} className="font-semibold text-sageDark">{getAttentionActionLabel(need.key)}</button>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-1.5 border-t border-[#e4d9c8] pt-2.5">
        <p className={satva.sectionTitle}>Codes</p>
        <div className="grid gap-1.5 text-[12px]">
          <div className="flex items-center justify-between gap-2"><span className="text-muted">Internal code</span>{item?.business_item_code || product?.business_product_code ? <button type="button" onClick={() => navigator.clipboard?.writeText(item?.business_item_code || product?.business_product_code || "")} className="font-mono font-semibold underline decoration-dotted underline-offset-4">{item?.business_item_code || product?.business_product_code}</button> : <button type="button" onClick={() => { void generateCode(); }} className="font-semibold text-sageDark">Generate code</button>}</div>
          <div className="flex items-center justify-between gap-2"><span className="text-muted">Supplier item code</span>{editableField("", "supplier_item_code", item?.supplier_item_code || product?.supplier_item_code, undefined, "Add supplier code")}</div>
          <div className="flex items-center justify-between gap-2"><span className="text-muted">Barcode</span>{item?.barcode || product?.barcode_value || product?.barcode ? <button type="button" onClick={() => navigator.clipboard?.writeText(item?.barcode || product?.barcode_value || product?.barcode || "")} className="font-mono font-semibold underline decoration-dotted underline-offset-4">{item?.barcode || product?.barcode_value || product?.barcode}</button> : <button type="button" onClick={() => { void generateBarcode(); }} className="font-semibold text-sageDark">Generate barcode</button>}</div>
        </div>
      </div>
      {(editingField && !editing) ? (
        <div className="grid gap-1.5 border-t border-[#e4d9c8] pt-2.5">
          <p className={satva.sectionTitle}>Quick Edit</p>
          {editingField === "category" && editableField("Category", "category", item?.category || product?.category, ["Saree", "Fabric", "Lehenga", "Ghagra Set", "Suit", "Dupatta", "Blouse", "Component", "Other"], "Add category")}
          {editingField === "item_type" && editableField("Item Type", "item_type", item?.item_type || product?.product_type, ["Raw", "Semi-finished", "Finished", "Service", "Material"], "Add type")}
          {editingField === "default_unit" && editableField("Unit", "default_unit", item?.default_unit || version?.unit || unit?.sku, ["pcs", "mtr", "kg", "set"], "Add unit")}
          {editingField === "fabric" && editableField("Material", "fabric", item?.fabric, undefined, "Add material")}
          {editingField === "colour" && editableField("Colour", "colour", item?.colour || product?.color_note, undefined, "Add colour")}
          {editingField === "hsn_sac" && editableField("HSN / SAC", "hsn_sac", item?.hsn_sac, undefined, "Add HSN")}
          {editingField === "gst_rate" && editableField("GST %", "gst_rate", getItemGstRate(item), ["", "0", "3", "5", "12", "18"], "Add")}
        </div>
      ) : null}
      <ContextLinks>
        <ContextLink icon={<PackageCheck size={15} />} label="Full View" disabled={!item && !product} onClick={() => { if (typeof window !== "undefined") window.open(item ? `/master?tab=items&item=${item.id}` : `/inventory/items/${product?.item_master_id || product?.id}`, "_blank", "noopener,noreferrer"); }} />
        {(item?.barcode || product?.barcode_value || product?.barcode) && <ContextLink icon={<Printer size={15} />} label="Print Label" disabled={!product} onClick={() => { if (product && typeof window !== "undefined") window.open(`/print/barcode/${product.id}`, "_blank", "noopener,noreferrer"); }} />}
        {stockQty > 0 && !String(product?.status || item?.status || "").toLowerCase().includes("production") && <ContextLink icon={<FileText size={15} />} label="Create Job Issue" disabled={!product} onClick={() => onOpenForm("job_issue")} />}
        {String(product?.status || item?.status || "").toLowerCase().includes("production") && <ContextLink icon={<FileText size={15} />} label="Job Receive" disabled={!product} onClick={() => onOpenForm("job_receive")} />}
        {stockQty > 0 && <ContextLink icon={<ExternalLink size={15} />} label="Transfer Godown" disabled={!product} onClick={() => onOpenForm("godown_transfer")} />}
        {stockQty > 0 && String(product?.status || "").toLowerCase().includes("ready") && <ContextLink icon={<ExternalLink size={15} />} label="Start Sales Invoice" disabled={!product} onClick={() => onOpenForm("sales_invoice")} />}
        {!invoiceLinked && <ContextLink icon={<Paperclip size={15} />} label="Link Invoice" onClick={() => onOpenForm("purchase_entry")} />}
      </ContextLinks>
      {historyOpen && (
        <div className="grid gap-1.5 border-t border-[#e4d9c8] pt-2.5">
          <p className={satva.sectionTitle}>Movement History</p>
          {movements.length ? movements.map((movement) => (
            <p key={movement.id} className="text-[11px] font-medium text-muted">{movement.movement_type} · {movement.quantity} {movement.unit || item?.default_unit || "unit"} · {new Date(movement.created_at).toLocaleDateString("en-IN")}</p>
          )) : <p className="text-[11px] font-medium text-muted">No movement history found yet.</p>}
        </div>
      )}
        </>
      )}
    </>
  );
}

function HeaderGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-x-3 gap-y-2.5 border-b border-[#e4d9c8] pb-3 md:grid-cols-12">{children}</div>;
}

function DetailTabs({ tabs, active, onChange }: { tabs: Array<[string, string]>; active: string; onChange: (key: string) => void }) {
  return (
    <div className="mt-3 border-b border-[#e4d9c8]">
      <div className="flex flex-wrap gap-3 text-[12px] font-medium text-muted">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" onClick={() => onChange(key)} className={`-mb-px border-b-2 pb-1.5 transition ${active === key ? "border-[#17452f] font-semibold text-[#17452f]" : "border-transparent hover:text-sageDark"}`}>{label}</button>
        ))}
      </div>
    </div>
  );
}

function LineTable({ head, minWidth = 720, children }: { head: React.ReactNode; minWidth?: number; children: React.ReactNode }) {
  return (
    <div className={`mt-3 ${satva.tableWrap}`}>
      <table className={satva.table} style={{ minWidth }}>
        <thead className={satva.tableHead}><tr>{head}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function TableActions({ onAdd, onCopy }: { onAdd: () => void; onCopy?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-4 border border-t-0 border-[#e4d9c8] bg-[#fbf8f1] px-3 py-1.5 text-[12px] font-semibold text-muted">
      <button type="button" onClick={onAdd} className="inline-flex items-center gap-1.5 text-[#17452f]">+ Add Row</button>
      {onCopy && <button type="button" onClick={onCopy} className="inline-flex items-center gap-1.5"><Copy size={13} />Copy Row</button>}
    </div>
  );
}

function StickyFooter({ children }: { children: React.ReactNode }) {
  return <footer className={satva.footer}>{children}</footer>;
}

function FooterButton({ children, onClick, tone, disabled }: { children: React.ReactNode; onClick: () => void; tone?: "primary"; disabled?: boolean }) {
  const cls = tone === "primary" ? satva.btnFooterPrimary : satva.btnFooterSecondary;
  return <button type="button" onClick={onClick} disabled={disabled} className={cls}>{children}</button>;
}

function StatusLine({ status }: { status: string }) {
  if (!status) return null;
  return <p className="mb-2 border border-[#d5e0d6] bg-sageSoft px-2.5 py-1.5 text-[12px] font-medium text-sageDark">{status}</p>;
}

function PurchaseInvoiceForm({ form: _form, onOpenForm }: { form: OperationalFormDefinition; onOpenForm: OpenWorkerForm }) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const suppliers = s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));
  const firstSupplier = suppliers[0] || s.parties[0];
  const defaultVoucherNo = "PUR/000708/26-27";
  const today = new Date().toISOString().slice(0, 10);

  const makeRow = (product: (typeof s.products)[number], index: number): PurchaseEntryRow => {
    const item = product.item_master_id ? s.itemMasters.find((entry) => entry.id === product.item_master_id) : null;
    const version = s.getCurrentProductVersion(product.id);
    const code = getProductDisplayCode(product) || item?.business_item_code || product.id;
    const titleParts = product.title.split(/\s+/).filter(Boolean);
    const marker = (titleParts[0]?.[0] || "I") + (titleParts[1]?.[0] || String(index + 1));
    return {
      id: `row-${product.id}-${index}`,
      productId: product.id,
      itemMasterId: product.item_master_id || item?.id || null,
      itemName: item?.item_name || product.title,
      appCode: item?.business_item_code || product.business_product_code || code,
      barcode: product.barcode_value || product.barcode || item?.barcode || code,
      supplierItemCode: product.supplier_item_code || item?.supplier_item_code || null,
      marker: marker.toUpperCase(),
      quantity: String(version?.quantity || item?.total_purchased_quantity || 1),
      unit: version?.unit || item?.default_unit || "pcs",
      rate: String(item?.last_purchase_rate || item?.default_rate || 0),
      discount: "0",
      gstRate: String(item?.hsn_sac ? 5 : 5),
      hsn: item?.hsn_sac || null,
      masterStatus: product.item_master_id || item?.id ? "linked" : "unmatched",
    };
  };

  const defaultRows = useMemo(() => {
    const productRows = s.products.filter((product) => product.item_master_id).slice(0, 5);
    const fallbackRows = productRows.length ? productRows : s.products.slice(0, 5);
    return fallbackRows.map(makeRow);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.products, s.itemMasters]);

  const [attachment, setAttachment] = useState<WorkerAttachment | null>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [lastPurchaseId, setLastPurchaseId] = useState<string | null>(null);
  const [entryMode, setEntryMode] = useState<"invoice" | "manual" | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState("");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [itemNudgeRowId, setItemNudgeRowId] = useState("");
  const [itemNudgeDraft, setItemNudgeDraft] = useState({ item_name: "", category: "Saree", item_type: "Raw", fabric: "", colour: "", unit: "pcs", hsn_sac: "", gst_rate: "5" });
  const [linkExistingItemId, setLinkExistingItemId] = useState("");
  const [activeDetailTab, setActiveDetailTab] = useState<"billing" | "adjustment" | "lr" | "other" | "attachment">("billing");
  const [state, setState] = useState({
    supplierId: firstSupplier?.id || "",
    invoiceNumber: defaultVoucherNo,
    invoiceDate: today,
    partyBillNo: "",
    accountingDate: today,
    alternativeDate: "",
    agent: "",
    hsn: "",
    shippingState: "Rajasthan",
    locationId: s.locations[0]?.id || "",
    inventoryAccount: "PURCHASE A/C",
    reverseChargeApplicable: false,
    ignoreGst: false,
    manualGst: false,
    reverseCharge: "No",
    gstTreatment: "GST",
    freight: "500",
    packing: "0",
    handling: "0",
    roundOff: "0",
  });
  const [rows, setRows] = useState<PurchaseEntryRow[]>([]);

  useEffect(() => {
    if (rows.length || !defaultRows.length) return;
    setRows(defaultRows);
    setSelectedRowId(defaultRows[0]?.id || "");
    setBarcodeInput(defaultRows[0]?.barcode || "");
  }, [defaultRows, rows.length]);

  const selectedSupplier = s.parties.find((party) => party.id === state.supplierId) || firstSupplier || null;
  const selectedRow = rows.find((row) => row.id === selectedRowId) || rows[0] || null;
  const selectedProduct = selectedRow ? s.products.find((product) => product.id === selectedRow.productId) || null : null;
  const selectedItem = selectedProduct?.item_master_id
    ? s.itemMasters.find((item) => item.id === selectedProduct.item_master_id) || null
    : selectedRow?.itemMasterId
      ? s.itemMasters.find((item) => item.id === selectedRow.itemMasterId) || null
      : null;
  const selectedVersion = selectedProduct ? s.getCurrentProductVersion(selectedProduct.id) : null;
  const selectedUnit = selectedProduct ? s.inventoryUnits.find((unit) => unit.product_id === selectedProduct.id) || null : null;
  const selectedLocation = s.locations.find((location) => location.id === (selectedProduct?.current_location_id || selectedUnit?.location_id || state.locationId));
  const selectedMedia = selectedProduct ? s.media.find((media) => media.product_id === selectedProduct.id && media.media_type === "image") : null;
  const selectedPhoto = selectedVersion?.photo_url || selectedMedia?.media_url || null;
  const grossTotal = rows.reduce((sum, row) => sum + lineTaxable(row), 0);
  const taxTotal = rows.reduce((sum, row) => sum + lineTax(row), 0);
  const chargesTotal = Number(state.freight || 0) + Number(state.packing || 0) + Number(state.handling || 0);
  const roundOff = Number(state.roundOff || 0);
  const netTotal = grossTotal + taxTotal + chargesTotal + roundOff;
  const totalQty = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const pcsQty = rows.filter((row) => row.unit.toLowerCase() === "pcs").reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const mtrQty = rows.filter((row) => row.unit.toLowerCase() === "mtr").reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const rateVariance = selectedItem?.last_purchase_rate && selectedRow ? ((Number(selectedRow.rate || 0) - selectedItem.last_purchase_rate) / selectedItem.last_purchase_rate) * 100 : 0;
  const draftKey = storageKey(PURCHASE_DRAFT_STORAGE_PREFIX, s.activeUser.id);

  const updateRow = (rowId: string, patch: Partial<PurchaseEntryRow>) => {
    setRows((current) => current.map((row) => row.id === rowId ? { ...row, ...patch } : row));
  };

  const findProductForReference = (reference: string) => resolveProductByCode(reference);

  const findItemMasterForRow = (row: PurchaseEntryRow) => {
    const supplierId = state.supplierId || selectedSupplier?.id || "";
    const refs = [row.supplierItemCode, row.appCode, row.barcode, row.itemName].map((value) => String(value || "").trim().toLowerCase()).filter(Boolean);
    if (!refs.length) return null;
    return s.itemMasters.find((item) => {
      const itemRefs = [
        item.id,
        item.business_item_code,
        item.barcode,
        item.supplier_item_code,
        item.item_name,
      ].map((value) => String(value || "").trim().toLowerCase());
      const supplierMatch = !supplierId || !item.supplier_id || item.supplier_id === supplierId;
      return supplierMatch && refs.some((ref) => itemRefs.includes(ref));
    }) || null;
  };

  const findLinkedProductForItem = (itemMasterId?: string | null) => {
    if (!itemMasterId) return null;
    return s.products.find((product) => product.item_master_id === itemMasterId) || null;
  };

  const openItemNudge = (row: PurchaseEntryRow) => {
    setSelectedRowId(row.id);
    setItemNudgeRowId(row.id);
    setLinkExistingItemId("");
    setItemNudgeDraft({
      item_name: row.itemName || row.appCode || row.supplierItemCode || "New item",
      category: "Saree",
      item_type: "Raw",
      fabric: "",
      colour: "",
      unit: row.unit || "pcs",
      hsn_sac: row.hsn || state.hsn || "",
      gst_rate: row.gstRate || "5",
    });
    setContextOpen(true);
  };

  const createUnmatchedRow = (reference: string) => {
    const trimmed = reference.trim();
    const marker = trimmed.slice(0, 2).replace(/[^a-z0-9]/gi, "").toUpperCase() || "IM";
    const row: PurchaseEntryRow = {
      id: `row-unmatched-${Date.now()}`,
      productId: "",
      itemMasterId: null,
      itemName: trimmed,
      appCode: trimmed,
      barcode: trimmed,
      supplierItemCode: trimmed,
      marker,
      quantity: "1",
      unit: "pcs",
      rate: "0",
      discount: "0",
      gstRate: "5",
      hsn: state.hsn || null,
      masterStatus: "unmatched",
    };
    setRows((current) => [...current, row]);
    openItemNudge(row);
    setStatus("This item is not in Item Master. Create or link it before final submit.");
  };

  const tryMatchRow = (rowId: string) => {
    const row = rows.find((entry) => entry.id === rowId);
    if (!row) return;
    const product = [row.barcode, row.appCode, row.supplierItemCode].map((value) => findProductForReference(String(value || ""))).find(Boolean) || null;
    if (product) {
      const nextRow = makeRow(product, rows.findIndex((entry) => entry.id === rowId));
      updateRow(rowId, { ...nextRow, id: rowId });
      setItemNudgeRowId("");
      setStatus("Line linked to existing Item Master.");
      return;
    }
    const item = findItemMasterForRow(row);
    if (item) {
      const linkedProduct = findLinkedProductForItem(item.id);
      updateRow(rowId, {
        productId: linkedProduct?.id || "",
        itemMasterId: item.id,
        itemName: item.item_name,
        appCode: item.business_item_code || row.appCode,
        barcode: item.barcode || linkedProduct?.barcode_value || row.barcode,
        supplierItemCode: item.supplier_item_code || row.supplierItemCode,
        unit: item.default_unit || row.unit,
        rate: String(item.last_purchase_rate || item.default_rate || row.rate || 0),
        hsn: item.hsn_sac || row.hsn || null,
        masterStatus: linkedProduct ? "linked" : "pending",
      });
      if (!linkedProduct) openItemNudge({ ...row, itemMasterId: item.id, itemName: item.item_name, masterStatus: "pending" });
      setStatus(linkedProduct ? "Line linked to existing Item Master." : "Item Master found. Complete its backend stock record in Master before final submit.");
    }
  };

  const selectRow = (rowId: string) => {
    const row = rows.find((entry) => entry.id === rowId);
    setSelectedRowId(rowId);
    setBarcodeInput(row?.barcode || "");
    setContextOpen(true);
  };

  const resolveProductByCode = (code: string) => {
    const normalized = code.trim().toLowerCase();
    if (!normalized) return null;
    return s.products.find((candidate) => {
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
    }) || null;
  };

  const applyBarcode = () => {
    if (!barcodeInput.trim()) {
      setStatus("Scan or enter a product code, barcode, or supplier item code.");
      return;
    }
    const product = resolveProductByCode(barcodeInput);
    if (!product) {
      createUnmatchedRow(barcodeInput);
      setBarcodeInput("");
      return;
    }
    const nextRow = makeRow(product, rows.length);
    if (selectedRowId) {
      setRows((current) => current.map((row) => row.id === selectedRowId ? { ...nextRow, id: row.id } : row));
    } else {
      setRows((current) => [...current, nextRow]);
      setSelectedRowId(nextRow.id);
    }
    setContextOpen(true);
    setStatus("Item auto-filled from Item Master.");
    setItemNudgeRowId("");
  };

  const addRow = () => {
    const used = new Set(rows.map((row) => row.productId));
    const product = s.products.find((candidate) => !used.has(candidate.id)) || s.products[0];
    if (!product) return;
    const row = makeRow(product, rows.length);
    setRows((current) => [...current, row]);
    selectRow(row.id);
  };

  const copyRow = () => {
    if (!selectedRow) return;
    const row = { ...selectedRow, id: `row-copy-${Date.now()}` };
    setRows((current) => [...current, row]);
    setSelectedRowId(row.id);
    setContextOpen(true);
  };

  const removeRow = (rowId: string) => {
    setRows((current) => {
      const nextRows = current.filter((row) => row.id !== rowId);
      if (rowId === selectedRowId) setSelectedRowId(nextRows[0]?.id || "");
      return nextRows;
    });
  };

  const createItemForRow = async (rowId: string) => {
    const row = rows.find((entry) => entry.id === rowId);
    if (!row) return;
    const item = s.createItemMaster({
      item_name: itemNudgeDraft.item_name.trim() || row.itemName || row.appCode || "New item",
      supplier_id: state.supplierId || null,
      supplier_item_code: row.supplierItemCode || row.appCode || null,
      supplier_item_description: row.itemName || row.appCode || null,
      category: itemNudgeDraft.category || "Uncategorised",
      item_type: itemNudgeDraft.item_type || "Raw",
      inventory_class: itemNudgeDraft.item_type.toLowerCase().includes("finished") ? "finished" : "raw",
      default_unit: itemNudgeDraft.unit || row.unit || "pcs",
      hsn_sac: itemNudgeDraft.hsn_sac || row.hsn || null,
      default_rate: Number(row.rate || 0),
      last_purchase_rate: Number(row.rate || 0),
      total_purchased_quantity: Number(row.quantity || 0),
      current_stock_quantity: Number(row.quantity || 0),
      preferred_location_id: state.locationId || null,
      fabric: itemNudgeDraft.fabric || null,
      colour: itemNudgeDraft.colour || null,
      notes: withItemGstRate({ notes: `Created inline from Purchase Entry ${state.invoiceNumber}.` }, itemNudgeDraft.gst_rate),
    });
    if (!item) {
      setStatus("Could not create Item Master for this line.");
      return;
    }
    updateRow(rowId, {
      itemMasterId: item.id,
      itemName: item.item_name,
      appCode: item.business_item_code || row.appCode,
      barcode: item.barcode || row.barcode,
      unit: item.default_unit || row.unit,
      hsn: item.hsn_sac || row.hsn || null,
      masterStatus: "pending",
    });
    setItemNudgeRowId("");
    setStatus("Item Master created and linked. Complete its stock record in Master before final submit.");
  };

  const linkExistingItemToRow = (rowId: string, itemMasterId: string) => {
    const row = rows.find((entry) => entry.id === rowId);
    const item = s.itemMasters.find((entry) => entry.id === itemMasterId);
    if (!row || !item) return;
    const linkedProduct = findLinkedProductForItem(item.id);
    updateRow(rowId, {
      productId: linkedProduct?.id || "",
      itemMasterId: item.id,
      itemName: item.item_name,
      appCode: item.business_item_code || linkedProduct?.business_product_code || row.appCode,
      barcode: item.barcode || linkedProduct?.barcode_value || linkedProduct?.barcode || row.barcode,
      supplierItemCode: item.supplier_item_code || row.supplierItemCode,
      unit: item.default_unit || row.unit,
      rate: String(item.last_purchase_rate || item.default_rate || row.rate || 0),
      hsn: item.hsn_sac || row.hsn || null,
      masterStatus: linkedProduct ? "linked" : "pending",
    });
    setItemNudgeRowId("");
    setLinkExistingItemId("");
    setStatus(linkedProduct ? "Existing Item Master linked to purchase line." : "Existing Item Master linked. Complete its backend stock record in Master before final submit.");
  };

  const skipItemForNow = (rowId: string) => {
    updateRow(rowId, { masterStatus: "pending" });
    setItemNudgeRowId("");
    setStatus("Line marked Item Master pending. Draft can be saved, but final submit requires resolution.");
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAttachment({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name });
    setEntryMode((prev) => prev ?? "invoice");
    setActiveDetailTab("attachment");
    setStatus("Invoice attached. Review extracted or entered lines before submitting.");
  };

  const saveDraft = () => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(draftKey, JSON.stringify({ state, rows, savedAt: new Date().toISOString() }));
    }
    setStatus("Draft saved locally for this workstation.");
  };

  const clearDraft = () => {
    if (typeof window !== "undefined") window.localStorage.removeItem(draftKey);
    setRows(defaultRows);
    setSelectedRowId(defaultRows[0]?.id || "");
    setStatus("Draft cleared.");
  };

  const submit = async () => {
    const unresolvedRows = rows.filter((row) => (row.appCode || row.barcode || row.supplierItemCode || row.itemName) && (!row.productId || row.masterStatus === "unmatched" || row.masterStatus === "pending"));
    if (unresolvedRows.length) {
      setStatus(`${unresolvedRows.length} purchase line(s) still need Item Master/backend stock linking before final submit.`);
      setSelectedRowId(unresolvedRows[0].id);
      openItemNudge(unresolvedRows[0]);
      return false;
    }
    const validRows = rows.filter((row) => row.productId && Number(row.quantity) > 0);
    if (!state.supplierId || !state.accountingDate || !validRows.length) {
      setStatus("Supplier, accounting date, and at least one purchase line are required.");
      return false;
    }
    const missingMaster = validRows.find((row) => {
      const product = s.products.find((entry) => entry.id === row.productId);
      return !product?.item_master_id && !row.itemMasterId;
    });
    if (missingMaster) {
      setStatus("Every line must be linked to Item Master before submitting Purchase Entry.");
      return false;
    }
    setSaving(true);
    setStatus("Submitting purchase entry...");
    try {
      const submission = await s.submitOperationalForm("purchase_entry" as OperationalFormKey, {
        supplier_id: state.supplierId,
        company_entity_id: s.activeEntityId,
        invoice_number: state.invoiceNumber || `PUR-${Date.now()}`,
        invoice_date: state.accountingDate || state.invoiceDate,
        attachments: attachment ? [{ ...attachment, purpose: "invoice" }] : [],
        notes: JSON.stringify({
          party_bill_no: state.partyBillNo,
          accounting_date: state.accountingDate,
          alternative_date: state.alternativeDate,
          agent: state.agent,
          shipping_state: state.shippingState,
          billing_terms: {
            reverse_charge_applicable: state.reverseChargeApplicable,
            ignore_gst: state.ignoreGst,
            manual_gst: state.manualGst,
            freight: Number(state.freight || 0),
            packing: Number(state.packing || 0),
            handling: Number(state.handling || 0),
            round_off: roundOff,
          },
        }),
        lines: validRows.map((row) => {
          const product = s.products.find((entry) => entry.id === row.productId);
          const item = product?.item_master_id ? s.itemMasters.find((entry) => entry.id === product.item_master_id) : null;
          const discountedRate = Number(row.rate || 0) * (1 - Number(row.discount || 0) / 100);
          return {
            product_id: row.productId,
            item_master_id: product?.item_master_id || row.itemMasterId || null,
            supplier_code: selectedSupplier?.supplier_code || row.supplierItemCode || undefined,
            supplier_item_code: row.supplierItemCode || undefined,
            supplier_item_description: product?.supplier_item_description || item?.supplier_item_description || product?.title || row.appCode,
            internal_code: row.appCode || row.barcode,
            raw_description: product?.title || item?.item_name || row.appCode,
            category: product?.category || item?.category || "uncategorised",
            quantity: Number(row.quantity || 0),
            unit: row.unit || item?.default_unit || "pcs",
            rate: Math.round(discountedRate * 100) / 100,
            hsn_code: row.hsn || item?.hsn_sac || state.hsn || null,
            gst_rate: Number(row.gstRate || 0),
            location_id: state.locationId,
          };
        }),
      });
      const primary = submission.primaryRecord as { purchaseId?: string; lineCount?: number };
      setLastPurchaseId(primary.purchaseId || null);
      setStatus(`Purchase Entry submitted: ${primary.purchaseId || "posted"} with ${primary.lineCount || validRows.length} line(s).`);
      if (typeof window !== "undefined") window.localStorage.removeItem(draftKey);
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not submit purchase entry.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveAndNew = async () => {
    const ok = await submit();
    if (!ok) return;
    setRows(defaultRows);
    setSelectedRowId(defaultRows[0]?.id || "");
    setState((current) => ({ ...current, invoiceNumber: `PUR-${Date.now()}`, invoiceDate: today, partyBillNo: "", accountingDate: today, alternativeDate: "" }));
    setAttachment(null);
  };

  const printRecord = () => {
    if (!lastPurchaseId || typeof window === "undefined") return;
    window.open(`/print/purchase-entry/${lastPurchaseId}`, "_blank", "noopener,noreferrer");
  };

  const autoFillBilling = () => {
    setState((current) => ({
      ...current,
      shippingState: selectedSupplier?.location || current.shippingState || "Rajasthan",
      reverseCharge: "No",
      inventoryAccount: "PURCHASE A/C",
    }));
    setStatus("Billing terms filled.");
  };

  const hdrLabel = satva.fieldLabel;
  const hdrInput = satva.input;

  if (!entryMode) {
    return (
      <section className="grid min-h-[680px] place-items-center border border-[#e4d9c8] bg-[#f4eee2] px-4 text-ink">
        <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />
        <div className="w-full max-w-xl">
          <h2 className="text-base font-semibold text-[#17452f]">Start a Purchase Entry</h2>
          <p className="mt-1 text-[13px] text-muted">Attach a supplier invoice to prefill lines, or fill the entry manually. Every line must map to an existing Item Master product before it can be posted.</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => fileRef.current?.click()} className="group flex flex-col items-start gap-2 border border-[#e4d9c8] bg-[#fbf8f1] p-4 text-left transition hover:border-sage hover:bg-[#f4ecdd]">
              <span className="inline-flex h-8 w-8 items-center justify-center bg-sageSoft text-[#17452f]"><Paperclip size={16} /></span>
              <span className="text-[13px] font-semibold text-ink">Attach an invoice</span>
              <span className="text-[12px] text-muted">Upload a supplier bill (image or PDF), then review and map the lines.</span>
            </button>
            <button type="button" onClick={() => setEntryMode("manual")} className="group flex flex-col items-start gap-2 border border-[#e4d9c8] bg-[#fbf8f1] p-4 text-left transition hover:border-sage hover:bg-[#f4ecdd]">
              <span className="inline-flex h-8 w-8 items-center justify-center bg-sageSoft text-[#17452f]"><Pencil size={16} /></span>
              <span className="text-[13px] font-semibold text-ink">Fill manually</span>
              <span className="text-[12px] text-muted">Enter or scan Item Master products directly into the purchase lines.</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={satva.shell}>
      <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />

      <header className="flex min-h-9 flex-wrap items-center gap-2 border-b border-[#e4d9c8] bg-[#fbf8f1] px-3 py-1">
        <span className="font-mono text-[13px] font-semibold text-ink">{state.invoiceNumber || defaultVoucherNo}</span>
        <span className={satva.badgeDraft}>● Draft</span>
        <span className="text-[11px] font-medium text-[#aca397]">{status || "Saved 2 min ago"}</span>
        <div className="ml-auto flex flex-wrap items-center gap-0.5 text-[11px] font-semibold text-muted">
          <button type="button" onClick={() => setStatus("Editing current draft.")} className={satva.btnGhost}><Pencil size={12} />Edit</button>
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(state.invoiceNumber || defaultVoucherNo); setStatus("Voucher number copied."); }} className={satva.btnGhost}><Copy size={12} />Copy</button>
          <button type="button" onClick={clearDraft} className={`${satva.btnGhost} hover:text-urgent`}><Trash2 size={12} />Delete</button>
          <button type="button" disabled={!lastPurchaseId} onClick={printRecord} className={`${satva.btnGhost} disabled:opacity-45`}><Printer size={12} />Print</button>
          <select value={state.gstTreatment} onChange={(e) => setState({ ...state, gstTreatment: e.target.value })} className="ml-1 h-7 border border-[#d5e0d6] bg-sageSoft px-2 text-[11px] font-semibold text-sageDark outline-none">
            <option>GST</option>
            <option>No GST</option>
          </select>
        </div>
      </header>

      <div className={contextOpen ? "relative grid min-h-[560px] lg:grid-cols-[minmax(0,1fr)_340px]" : "relative grid min-h-[560px]"}>
        <main className="min-w-0 px-3 pb-16 pt-3">
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 border-b border-[#e4d9c8] pb-3 md:grid-cols-12">
            <label className={`${hdrLabel} md:col-span-2`}>Series<input readOnly value="ELGIN" className={`${hdrInput} bg-[#f2ece0] font-mono text-muted`} /></label>
            <label className={`${hdrLabel} md:col-span-3`}>Voucher No<input value={state.invoiceNumber} onChange={(e) => setState({ ...state, invoiceNumber: e.target.value })} className={`${hdrInput} font-mono`} /></label>
            <label className={`${hdrLabel} md:col-span-3`}>Accounting Date<input type="date" value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value, invoiceDate: e.target.value })} className={hdrInput} /></label>
            <label className={`${hdrLabel} md:col-span-4`}>Godown<select value={state.locationId} onChange={(e) => setState({ ...state, locationId: e.target.value })} className={hdrInput}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>

            <label className={`${hdrLabel} md:col-span-4`}>Party Bill No<input value={state.partyBillNo} onChange={(e) => setState({ ...state, partyBillNo: e.target.value })} placeholder="Enter supplier bill no." className={`${hdrInput} placeholder:text-[#c5beb3]`} /></label>
            <label className={`${hdrLabel} md:col-span-3`}>Alternative Date<input type="date" value={state.alternativeDate} onChange={(e) => setState({ ...state, alternativeDate: e.target.value })} className={hdrInput} /></label>
            <label className={`${hdrLabel} md:col-span-5`}>Inventory A/C<input value={state.inventoryAccount} onChange={(e) => setState({ ...state, inventoryAccount: e.target.value })} className={`${hdrInput} bg-[#f2ece0] text-muted`} /></label>

            <label className={`${hdrLabel} md:col-span-5`}>Party / Supplier<select value={state.supplierId} onChange={(e) => setState({ ...state, supplierId: e.target.value })} className={hdrInput}>{suppliers.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
          </div>

          <div className="grid gap-2 border-b border-[#e4d9c8] py-3 md:grid-cols-[92px_minmax(0,1fr)_auto_auto] md:items-center">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Barcode [F4]</div>
            <input value={barcodeInput} onChange={(e) => setBarcodeInput(e.target.value)} onKeyDown={(event) => { if (event.key === "Enter") applyBarcode(); }} placeholder="Scan or enter product code / supplier item code / barcode…" className="h-[34px] min-w-0 border border-[#e4d9c8] bg-[#fbf8f1] px-3 font-mono text-[13px] text-ink outline-none placeholder:text-[#c5beb3] focus:border-sage focus:ring-1 focus:ring-sage/20" />
            <button type="button" onClick={applyBarcode} className="inline-flex h-[34px] items-center justify-center gap-2 bg-[#17452f] px-3 text-[13px] font-semibold text-white hover:bg-sageDark"><ScanLine size={15} />Scan</button>
            <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex h-[34px] items-center justify-center gap-2 border border-[#e4d9c8] bg-[#fbf8f1] px-3 text-[13px] font-semibold text-muted"><Paperclip size={15} />Attach Invoice</button>
          </div>

          <div className="mt-3 overflow-x-auto border border-[#e4d9c8] bg-[#fbf8f1]">
            <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
              <thead className="bg-[#f2ece4] text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                <tr>
                  <th className="w-10 px-2.5 py-2 font-semibold">Visual</th>
                  <th className="px-2.5 py-2 font-semibold">Product Code</th>
                  <th className="px-2.5 py-2 font-semibold">Supplier Item Code</th>
                  <th className="w-20 px-2.5 py-2 text-right font-semibold">Qty</th>
                  <th className="w-16 px-2.5 py-2 font-semibold">Unit</th>
                  <th className="w-24 px-2.5 py-2 text-right font-semibold">Rate</th>
                  <th className="w-14 px-2.5 py-2 text-right font-semibold">Disc%</th>
                  <th className="w-14 px-2.5 py-2 text-right font-semibold">GST%</th>
                  <th className="w-28 px-2.5 py-2 text-right font-semibold">Amount</th>
                  <th className="w-8 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.length ? rows.map((row) => (
                  <Fragment key={row.id}>
                  <tr onClick={() => selectRow(row.id)} className={`border-b border-[#e4d9c8] text-ink ${row.id === selectedRowId ? "bg-[#eaf1ea]" : "bg-[#fbf8f1] hover:bg-[#f4ecdd]"}`}>
                    <td className="px-2.5 py-2">
                      <span className="inline-flex h-6 w-6 items-center justify-center bg-sageSoft font-mono text-[11px] font-semibold text-sageDark">{row.marker}</span>
                    </td>
                    <td className="px-2.5 py-2">
                      <input value={row.appCode} onChange={(e) => updateRow(row.id, { appCode: e.target.value, masterStatus: row.productId ? row.masterStatus : "unmatched" })} onBlur={() => tryMatchRow(row.id)} className="w-full min-w-0 bg-transparent font-mono text-[13px] font-semibold outline-none" />
                      {row.masterStatus && row.masterStatus !== "linked" ? <button type="button" onClick={(event) => { event.stopPropagation(); openItemNudge(row); }} className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#b55218]">{row.masterStatus === "unmatched" ? "Item Master needed" : "Link pending"}</button> : null}
                    </td>
                    <td className="px-2.5 py-2"><input value={row.supplierItemCode || ""} onChange={(e) => updateRow(row.id, { supplierItemCode: e.target.value, masterStatus: row.productId ? row.masterStatus : "unmatched" })} onBlur={() => tryMatchRow(row.id)} placeholder="—" className="w-full min-w-0 bg-transparent font-mono text-[13px] text-muted outline-none placeholder:text-[#c5beb3]" /></td>
                    <td className="px-2.5 py-2"><input type="number" value={row.quantity} onChange={(e) => updateRow(row.id, { quantity: e.target.value })} className="w-full bg-transparent text-right font-mono text-[13px] font-semibold outline-none" /></td>
                    <td className="px-2.5 py-2"><input value={row.unit} onChange={(e) => updateRow(row.id, { unit: e.target.value })} className="w-full bg-transparent font-mono text-[13px] font-semibold outline-none" /></td>
                    <td className="px-2.5 py-2"><input type="number" value={row.rate} onChange={(e) => updateRow(row.id, { rate: e.target.value })} className="w-full bg-transparent text-right font-mono text-[13px] font-semibold outline-none" /></td>
                    <td className="px-2.5 py-2"><input type="number" value={row.discount} onChange={(e) => updateRow(row.id, { discount: e.target.value })} className="w-full bg-transparent text-right font-mono text-[13px] font-semibold outline-none" /></td>
                    <td className="px-2.5 py-2"><input type="number" value={row.gstRate} onChange={(e) => updateRow(row.id, { gstRate: e.target.value })} className="w-full bg-transparent text-right font-mono text-[13px] font-semibold outline-none" /></td>
                    <td className="px-2.5 py-2 text-right font-mono font-bold">{formatInr(lineNet(row))}</td>
                    <td className="px-2 py-2 text-right"><button type="button" onClick={(event) => { event.stopPropagation(); removeRow(row.id); }} className="text-[#c5beb3] hover:text-urgent"><X size={14} /></button></td>
                  </tr>
                  {itemNudgeRowId === row.id ? (
                    <tr className="border-b border-[#e4d9c8] bg-[#fffaf0]">
                      <td colSpan={10} className="px-3 py-2">
                        <div className="grid gap-2 text-[12px] text-muted">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p><span className="font-semibold text-ink">This item is not in Item Master.</span> Create it here, link an existing item, or keep it pending in draft.</p>
                            <button type="button" onClick={() => setItemNudgeRowId("")} className="font-semibold text-muted hover:text-urgent">Close</button>
                          </div>
                          <div className="grid gap-2 md:grid-cols-6">
                            <input value={itemNudgeDraft.item_name} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, item_name: event.target.value }))} className={`${ERP_INPUT} md:col-span-2`} placeholder="Item name / description" />
                            <select value={itemNudgeDraft.category} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, category: event.target.value }))} className={ERP_INPUT}>
                              {["Saree", "Fabric", "Lehenga", "Ghagra Set", "Suit", "Dupatta", "Blouse", "Component", "Other"].map((option) => <option key={option}>{option}</option>)}
                            </select>
                            <select value={itemNudgeDraft.item_type} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, item_type: event.target.value }))} className={ERP_INPUT}>
                              {["Raw", "Semi-finished", "Finished", "Service", "Material"].map((option) => <option key={option}>{option}</option>)}
                            </select>
                            <input value={itemNudgeDraft.fabric} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, fabric: event.target.value }))} className={ERP_INPUT} placeholder="Material" />
                            <input value={itemNudgeDraft.colour} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, colour: event.target.value }))} className={ERP_INPUT} placeholder="Colour" />
                            <input value={itemNudgeDraft.unit} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, unit: event.target.value }))} className={ERP_INPUT} placeholder="Unit" />
                            <input value={itemNudgeDraft.hsn_sac} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, hsn_sac: event.target.value }))} className={ERP_INPUT} placeholder="HSN/SAC" />
                            <input value={itemNudgeDraft.gst_rate} onChange={(event) => setItemNudgeDraft((current) => ({ ...current, gst_rate: event.target.value }))} className={ERP_INPUT} placeholder="GST %" />
                            <select value={linkExistingItemId} onChange={(event) => setLinkExistingItemId(event.target.value)} className={`${ERP_INPUT} md:col-span-2`}>
                              <option value="">Link existing Item Master…</option>
                              {s.itemMasters.map((item) => <option key={item.id} value={item.id}>{item.business_item_code || item.supplier_item_code || item.id} · {item.item_name}</option>)}
                            </select>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={() => { void createItemForRow(row.id); }} className="h-8 bg-sage px-3 text-[12px] font-semibold text-white hover:bg-sageDark">Create Item</button>
                            <button type="button" disabled={!linkExistingItemId} onClick={() => linkExistingItemToRow(row.id, linkExistingItemId)} className="h-8 border border-[#d8cdbc] bg-white px-3 text-[12px] font-semibold text-ink disabled:opacity-45">Link Existing</button>
                            <button type="button" onClick={() => skipItemForNow(row.id)} className="h-8 border border-[#d8cdbc] bg-[#fbf8f1] px-3 text-[12px] font-semibold text-muted">Skip for Now</button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                  </Fragment>
                )) : (
                  <tr><td colSpan={10} className="px-3 py-8 text-center text-sm font-semibold text-muted">Add a row to begin purchase entry.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-4 border border-t-0 border-[#e4d9c8] bg-[#fbf8f1] px-3 py-1.5 text-sm font-semibold text-muted">
            <button type="button" onClick={addRow} className="inline-flex items-center gap-2 text-[#17452f]">+ Add Row</button>
            <button type="button" onClick={copyRow} className="inline-flex items-center gap-2"><Copy size={14} />Copy Row</button>
          </div>

          <div className="mt-3 border-b border-[#e4d9c8]">
            <div className="flex flex-wrap gap-4 text-[13px] font-semibold text-muted">
              {[
                ["billing", "Billing Terms"],
                ["adjustment", "Adj Details"],
                ["lr", "LR Details"],
                ["other", "Other Details"],
                ["attachment", "Attachment"],
              ].map(([key, label]) => (
                <button key={key} type="button" onClick={() => setActiveDetailTab(key as typeof activeDetailTab)} className={`-mb-px border-b-2 pb-2 transition ${activeDetailTab === key ? "border-[#17452f] text-[#17452f]" : "border-transparent hover:text-sageDark"}`}>{label}</button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.9fr)]">
            <div className={activeDetailTab === "billing" ? "grid gap-3" : "hidden"}>
              <label className="flex items-center gap-3 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.reverseChargeApplicable} onChange={(e) => setState({ ...state, reverseChargeApplicable: e.target.checked })} className="h-4 w-4 border-[#e4d9c8]" />Reverse Charge Applicable</label>
              <label className="flex items-center gap-3 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.ignoreGst} onChange={(e) => setState({ ...state, ignoreGst: e.target.checked })} className="h-4 w-4 border-[#e4d9c8]" />Ignore GST Calculation</label>
              <label className="flex items-center gap-3 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.manualGst} onChange={(e) => setState({ ...state, manualGst: e.target.checked })} className="h-4 w-4 border-[#e4d9c8]" />Manual GST In Billing Terms</label>
              <button type="button" onClick={autoFillBilling} className="h-[34px] w-fit border border-[#e4d9c8] bg-[#fbf8f1] px-3 text-[13px] font-semibold text-muted">Auto Fill</button>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Shipping State<select value={state.shippingState} onChange={(e) => setState({ ...state, shippingState: e.target.value })} className="h-[34px] border border-[#e4d9c8] bg-[#fbf8f1] px-2.5 text-[13px] font-medium text-ink outline-none focus:border-sage"><option>Rajasthan</option><option>Delhi</option><option>Maharashtra</option><option>Gujarat</option></select></label>
                <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Reverse Charge<select value={state.reverseCharge} onChange={(e) => setState({ ...state, reverseCharge: e.target.value })} className="h-[34px] border border-[#e4d9c8] bg-[#fbf8f1] px-2.5 text-[13px] font-medium text-ink outline-none focus:border-sage"><option>No</option><option>Yes</option></select></label>
              </div>
            </div>

            {activeDetailTab === "other" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={hdrLabel}>Agent<input value={state.agent} onChange={(e) => setState({ ...state, agent: e.target.value })} placeholder="—" className={hdrInput} /></label>
                <label className={hdrLabel}>HSN<input value={state.hsn} onChange={(e) => setState({ ...state, hsn: e.target.value })} placeholder="—" className={`${hdrInput} font-mono`} /></label>
              </div>
            )}

            {(activeDetailTab === "adjustment" || activeDetailTab === "lr" || activeDetailTab === "attachment") && (
              <div className="min-h-[120px] rounded-md border border-[#e4d9c8] bg-[#fbf8f1] p-3 text-sm font-medium text-muted">
                {activeDetailTab === "attachment" && attachment ? (
                  <div className="grid gap-1.5">
                    <p className="font-semibold text-ink">Attached supplier invoice</p>
                    <p>{attachment.file_name || "Supplier invoice"}</p>
                    <p className="text-xs uppercase tracking-[0.12em]">Type: {attachment.media_type}</p>
                  </div>
                ) : activeDetailTab === "attachment" ? "No supplier invoice attached yet." : "No additional details added."}
              </div>
            )}

            <div className="grid gap-4">
              <div className="border border-[#e4d9c8] bg-[#f7f3ea]">
                <div className="grid grid-cols-[minmax(0,1fr)_120px_80px_120px] border-b border-[#e4d9c8] bg-[#e6dfd2] px-3 py-2 text-xs font-bold uppercase tracking-[0.08em] text-muted">
                  <span>Particulars</span><span>Note</span><span>%</span><span className="text-right">Amt</span>
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_120px_80px_120px] border-b border-[#e4d9c8] px-3 py-2 text-sm font-semibold text-ink">
                  <span>Freight Charges</span><span className="text-[#aca397]">—</span><span className="text-[#aca397]">—</span><input value={state.freight} onChange={(e) => setState({ ...state, freight: e.target.value })} className="bg-transparent text-right font-mono font-bold outline-none" />
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_120px_80px_120px] px-3 py-2 text-sm font-semibold text-[#aca397]">
                  <span>Add charge...</span><span>—</span><span>—</span><span className="text-right">—</span>
                </div>
              </div>
              <div className="grid gap-2 text-sm font-semibold text-muted">
                <div className="flex justify-between gap-3"><span>Total Qty</span><span className="font-mono text-ink">{totalQty} · PCS {pcsQty} · MTR {mtrQty}</span></div>
                <div className="flex justify-between gap-3"><span>Gross Total</span><span className="font-mono text-ink">{formatInr(grossTotal)}</span></div>
                <div className="flex justify-between gap-3"><span>Tax</span><span className="font-mono text-ink">{formatInr(taxTotal)}</span></div>
                <div className="flex justify-between gap-3"><span>Charges</span><span className="font-mono text-ink">{formatInr(chargesTotal)}</span></div>
                <div className="flex justify-between gap-3"><span>Round-off</span><input value={state.roundOff} onChange={(e) => setState({ ...state, roundOff: e.target.value })} className="w-24 bg-transparent text-right font-mono text-ink outline-none" /></div>
                <div className="mt-1 flex justify-between gap-3 border-t border-[#e4d9c8] pt-2.5 text-[13px] font-semibold text-[#17452f]"><span>Net Amount</span><span className="font-mono">{formatInr(netTotal)}</span></div>
              </div>
            </div>
          </div>
        </main>

        {contextOpen && (
          <aside className="absolute bottom-0 right-0 top-0 z-20 w-[min(340px,calc(100%-16px))] min-w-0 overflow-y-auto border-l border-[#e4d9c8] bg-[#fbf8f1] shadow-[0_12px_40px_rgba(33,30,25,0.14)] lg:static lg:w-auto lg:shadow-none">
            <div className="flex h-9 items-center justify-between border-b border-[#e4d9c8] px-3">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Item Details</h3>
              <button type="button" onClick={() => setContextOpen(false)} className="text-muted hover:text-urgent"><X size={15} /></button>
            </div>
            <div className="grid gap-3 p-3">
              {Math.abs(rateVariance) > 10 && <p className="border border-[#e8d5a0] bg-[#fbf6e8] px-2.5 py-1.5 text-[12px] font-medium text-[#8a6a28]">ⓘ Rate {rateVariance > 0 ? "+" : ""}{rateVariance.toFixed(1)}% vs last purchase</p>}
              <ItemDetailsContent product={selectedProduct} item={selectedItem} version={selectedVersion} unit={selectedUnit} location={selectedLocation} supplier={selectedSupplier} photo={selectedPhoto} marker={selectedRow?.marker || "IT"} code={selectedRow?.appCode || selectedRow?.barcode} onOpenForm={onOpenForm} onStatus={setStatus} />
            </div>
          </aside>
        )}
      </div>

      <footer className="sticky bottom-0 z-10 flex min-h-14 flex-wrap items-center gap-2 border-t border-[#e4d9c8] bg-[#fbf8f1]/95 px-3 py-2 backdrop-blur">
        <button type="button" onClick={clearDraft} className="h-10 border border-[#e4d9c8] bg-[#fbf8f1] px-5 text-sm font-bold text-muted">Cancel</button>
        <button type="button" onClick={saveDraft} className="h-10 border border-[#e4d9c8] bg-[#fbf8f1] px-5 text-[13px] font-medium text-ink">Save Draft</button>
        <button type="button" onClick={() => { void saveAndNew(); }} className="h-10 border border-[#e4d9c8] bg-[#fbf8f1] px-5 text-[13px] font-medium text-ink">Save & New</button>
        <p className="mx-auto hidden font-mono text-xs font-semibold text-[#c5beb3] md:block">DB No: 0 · User: {s.activeUser.name.toUpperCase()} · AWS On [F10]</p>
        <button type="button" disabled={saving} onClick={() => { void submit(); }} className="ml-auto h-9 bg-[#17452f] px-6 text-[13px] font-semibold text-white hover:bg-sageDark disabled:bg-muted">{saving ? "Submitting..." : "Submit"}</button>
        {lastPurchaseId && <button type="button" onClick={printRecord} className="h-10 border border-[#e4d9c8] bg-[#fbf8f1] px-4 text-sm font-bold text-muted"><Printer className="mr-2 inline" size={15} />Print</button>}
      </footer>
    </section>
  );
}

function rowNet(qty: string | number, rate: string | number, disc: string | number = 0, gst: string | number = 0) {
  const gross = Number(qty || 0) * Number(rate || 0);
  const taxable = gross - (gross * Number(disc || 0)) / 100;
  return taxable + (taxable * Number(gst || 0)) / 100;
}

type ReturnRow = { id: string; productId: string; itemCode: string; purchasedQty: number; returnQty: string; unit: string; rate: string; discount: string; gstRate: string };

function PurchaseReturnForm({ form: _form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const firstPurchase = s.purchases[0];
  const today = new Date().toISOString().slice(0, 10);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState("");
  const [detailTab, setDetailTab] = useState("billing");
  const [gst, setGst] = useState("GST");
  const [state, setState] = useState({
    purchaseId: firstPurchase?.id || "",
    accountingDate: today,
    alternativeDate: "",
    godownId: s.locations[0]?.id || "",
    inventoryAccount: "PURCHASE RETURN A/C",
    agent: "",
    hsn: "",
    reason: "Quality/quantity mismatch",
    shippingState: "",
    ignoreGst: false,
    manualGst: false,
  });
  const [rows, setRows] = useState<ReturnRow[]>([]);

  const loadFromPurchase = (purchaseId: string) => {
    const lines = s.purchaseLines.filter((line) => line.purchase_entry_id === purchaseId);
    const next: ReturnRow[] = lines.map((line, i) => ({
      id: `ret-${line.id}-${i}`,
      productId: line.product_id || "",
      itemCode: line.internal_code || line.supplier_code || line.product_id || "",
      purchasedQty: Number(line.quantity || 0),
      returnQty: "0",
      unit: line.unit || "pcs",
      rate: String(line.rate || 0),
      discount: "0",
      gstRate: String(line.gst_rate ?? 5),
    }));
    setRows(next);
    setSelectedRowId(next[0]?.id || "");
  };

  useEffect(() => {
    if (rows.length || !firstPurchase) return;
    loadFromPurchase(firstPurchase.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstPurchase?.id]);

  const selectedPurchase = s.purchases.find((p) => p.id === state.purchaseId) || firstPurchase;
  const supplier = s.parties.find((p) => p.id === selectedPurchase?.supplier_id) || null;
  const selectedRow = rows.find((r) => r.id === selectedRowId) || null;
  const selectedProduct = selectedRow ? s.products.find((p) => p.id === selectedRow.productId) || null : null;
  const selectedItem = selectedProduct?.item_master_id ? s.itemMasters.find((i) => i.id === selectedProduct.item_master_id) || null : null;
  const selectedPhoto = selectedProduct ? s.media.find((m) => m.product_id === selectedProduct.id && m.media_type === "image")?.media_url || null : null;

  const totalReturnQty = rows.reduce((sum, r) => sum + Number(r.returnQty || 0), 0);
  const grossTotal = rows.reduce((sum, r) => sum + rowNet(r.returnQty, r.rate, r.discount, 0), 0);
  const taxTotal = state.ignoreGst ? 0 : rows.reduce((sum, r) => sum + (rowNet(r.returnQty, r.rate, r.discount, r.gstRate) - rowNet(r.returnQty, r.rate, r.discount, 0)), 0);
  const netTotal = grossTotal + taxTotal;

  const updateRow = (id: string, patch: Partial<ReturnRow>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const submit = async () => {
    const valid = rows.filter((r) => r.productId && Number(r.returnQty) > 0);
    if (!state.purchaseId) { setStatus("Select the original purchase invoice."); return; }
    if (!valid.length) { setStatus("Enter a return quantity on at least one line."); return; }
    const over = valid.find((r) => Number(r.returnQty) > r.purchasedQty);
    if (over) { setStatus("Return quantity cannot exceed the purchased quantity."); return; }
    setSaving(true);
    setStatus("Posting purchase return(s)…");
    try {
      let count = 0;
      for (const r of valid) {
        await s.submitOperationalForm("purchase_return", { purchase_entry_id: state.purchaseId, item_code: r.itemCode, quantity: Number(r.returnQty), reason: state.reason });
        count += 1;
      }
      setStatus(`Purchase return posted for ${count} line(s) against ${selectedPurchase?.invoice_number || state.purchaseId}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post purchase return.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ErpShell>
      <RecordToolbar voucher={`Return · ${selectedPurchase?.invoice_number || "—"}`} saved={supplier?.name || "Select purchase"} gst={gst} onGstChange={setGst} onEdit={() => {}} onCopy={() => {}} />
      <ErpLayout
        contextOpen={contextOpen}
        context={<ContextPanel title="Original Invoice / Item" onClose={() => setContextOpen(false)}>
          <ContextHead marker={productMarker(selectedProduct?.title || "", 0)} photo={selectedPhoto} title={selectedProduct?.title || selectedItem?.item_name || "Select a line"} code={selectedRow?.itemCode} sub={supplier?.name} />
          <InfoGrid items={[
            ["Original Invoice", selectedPurchase?.invoice_number || "—"],
            ["Supplier", supplier?.name || "—"],
            ["Purchased Qty", selectedRow ? `${selectedRow.purchasedQty} ${selectedRow.unit}` : "—"],
            ["Available", selectedRow ? `${Math.max(0, selectedRow.purchasedQty - Number(selectedRow.returnQty || 0))} ${selectedRow.unit}` : "—"],
            ["Original Rate", selectedRow ? formatInr(Number(selectedRow.rate)) : "—"],
            ["GST", selectedRow ? `${selectedRow.gstRate}%` : "—"],
            ["Stock", `${selectedItem?.current_stock_quantity ?? 0} ${selectedRow?.unit || "pcs"}`],
            ["Last Rate", formatInr(selectedItem?.last_purchase_rate || 0)],
          ]} />
          {selectedRow && Number(selectedRow.returnQty) > selectedRow.purchasedQty && <ContextWarn>Return exceeds purchased quantity.</ContextWarn>}
          <ContextLinks>
            <ContextLink icon={<PackageCheck size={15} />} label="Open Item Details" disabled={!selectedItem} onClick={() => selectedItem && window.open(`/master?tab=items&item=${selectedItem.id}`, "_blank", "noopener,noreferrer")} />
            <ContextLink icon={<ExternalLink size={15} />} label="Open Supplier Details" disabled={!supplier} onClick={() => supplier && window.open(`/profiles/${supplier.id}`, "_blank", "noopener,noreferrer")} />
          </ContextLinks>
        </ContextPanel>}
      >
        <StatusLine status={status} />
        <HeaderGrid>
          <label className={`${ERP_LABEL} md:col-span-2`}>Series<input readOnly value="ELGIN" className={`${ERP_INPUT_RO} font-mono`} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Original Invoice No<select value={state.purchaseId} onChange={(e) => { setState({ ...state, purchaseId: e.target.value }); loadFromPurchase(e.target.value); }} className={ERP_INPUT}><option value="">Select purchase…</option>{s.purchases.map((p) => <option key={p.id} value={p.id}>{p.invoice_number || p.id}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Accounting Date<input type="date" value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value })} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Godown<select value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })} className={ERP_INPUT}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-5`}>Party / Supplier<input readOnly value={supplier?.name || "—"} className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Inventory A/C<input value={state.inventoryAccount} onChange={(e) => setState({ ...state, inventoryAccount: e.target.value })} className={`${ERP_INPUT_RO}`} /></label>
        </HeaderGrid>

        <LineTable minWidth={720} head={<>
          <th className="w-10 px-2.5 py-2 font-semibold">Visual</th>
          <th className="px-2.5 py-2 font-semibold">Product Code</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Return Qty</th>
          <th className="w-16 px-2.5 py-2 font-semibold">Unit</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Rate</th>
          <th className="w-14 px-2.5 py-2 text-right font-semibold">Disc%</th>
          <th className="w-14 px-2.5 py-2 text-right font-semibold">GST%</th>
          <th className="w-28 px-2.5 py-2 text-right font-semibold">Amount</th>
        </>}>
          {rows.length ? rows.map((r, i) => {
            const product = s.products.find((p) => p.id === r.productId);
            return (
              <tr key={r.id} onClick={() => { setSelectedRowId(r.id); setContextOpen(true); }} className={`border-b border-[#e4d9c8] text-ink ${r.id === selectedRowId ? "bg-[#ece4d6]" : "bg-[#fbf8f1] hover:bg-[#f4ecdd]"}`}>
                <td className="px-2.5 py-2"><span className="inline-flex h-6 w-6 items-center justify-center bg-sageSoft font-mono text-[11px] font-semibold text-sageDark">{productMarker(product?.title || "", i)}</span></td>
                <td className="px-2.5 py-2 font-mono text-[13px] font-semibold">{r.itemCode || product?.title || "—"}</td>
                <td className="px-2.5 py-2"><input type="number" value={r.returnQty} onChange={(e) => updateRow(r.id, { returnQty: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input value={r.unit} onChange={(e) => updateRow(r.id, { unit: e.target.value })} className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.rate} onChange={(e) => updateRow(r.id, { rate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.discount} onChange={(e) => updateRow(r.id, { discount: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.gstRate} onChange={(e) => updateRow(r.id, { gstRate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2 text-right font-mono font-bold">{formatInr(rowNet(r.returnQty, r.rate, r.discount, state.ignoreGst ? 0 : r.gstRate))}</td>
              </tr>
            );
          }) : <tr><td colSpan={8} className="px-3 py-8 text-center text-sm font-semibold text-muted">Select an original purchase invoice to load returnable items.</td></tr>}
        </LineTable>

        <DetailTabs tabs={[["billing", "Billing Terms"], ["other", "Other Details"], ["attachment", "Attachment"]]} active={detailTab} onChange={setDetailTab} />
        <div className="grid gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
          <div>
            {detailTab === "billing" && (
              <div className="grid gap-3">
                <label className="flex items-center gap-3 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.ignoreGst} onChange={(e) => setState({ ...state, ignoreGst: e.target.checked })} className="h-4 w-4" />Ignore GST Calculation</label>
                <label className="flex items-center gap-3 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.manualGst} onChange={(e) => setState({ ...state, manualGst: e.target.checked })} className="h-4 w-4" />Manual GST in Billing Terms</label>
                <label className={`${ERP_LABEL} max-w-xs`}>Shipping State<input value={state.shippingState} onChange={(e) => setState({ ...state, shippingState: e.target.value })} className={ERP_INPUT} /></label>
              </div>
            )}
            {detailTab === "other" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={ERP_LABEL}>Agent<input value={state.agent} onChange={(e) => setState({ ...state, agent: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>HSN<input value={state.hsn} onChange={(e) => setState({ ...state, hsn: e.target.value })} className={`${ERP_INPUT} font-mono`} /></label>
                <label className={ERP_LABEL}>Alternative Date<input type="date" value={state.alternativeDate} onChange={(e) => setState({ ...state, alternativeDate: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Return Reason<input value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} className={ERP_INPUT} /></label>
              </div>
            )}
            {detailTab === "attachment" && <p className="text-sm font-medium text-muted">Attach supporting documents from Item Details if a debit note reference is required.</p>}
          </div>
          <div className="grid gap-2 text-sm font-semibold text-muted">
            <div className="flex justify-between gap-3"><span>Total Return Qty</span><span className="font-mono text-ink">{totalReturnQty}</span></div>
            <div className="flex justify-between gap-3"><span>Gross Total</span><span className="font-mono text-ink">{formatInr(grossTotal)}</span></div>
            <div className="flex justify-between gap-3"><span>Tax</span><span className="font-mono text-ink">{formatInr(taxTotal)}</span></div>
            <div className="mt-1 flex justify-between gap-3 border-t border-[#e4d9c8] pt-2.5 text-[13px] font-semibold text-[#17452f]"><span>Net Amount</span><span className="font-mono">{formatInr(netTotal)}</span></div>
          </div>
        </div>
      </ErpLayout>
      <StickyFooter>
        {!contextOpen && <FooterButton onClick={() => setContextOpen(true)}>Context</FooterButton>}
        <FooterButton onClick={submit} tone="primary" disabled={saving}>{saving ? "Posting…" : "Post Purchase Return"}</FooterButton>
      </StickyFooter>
    </ErpShell>
  );
}

const JOB_STAGES = ["karigar", "tailor", "dyer", "finishing", "qc"] as const;
type IssueRow = { id: string; productId: string; itemCode: string; type: string; category: string; designJob: string; quantity: string; unit: string; jobRate: string; deliveryDays: string };

function JobIssueForm({ form: _form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const jobbers = s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type));
  const today = new Date().toISOString().slice(0, 10);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState("");
  const [detailTab, setDetailTab] = useState("other");
  const [barcode, setBarcode] = useState("");
  const [state, setState] = useState({
    partyId: jobbers[0]?.id || "",
    issueDate: today,
    dueDate: "",
    godownId: s.locations[0]?.id || "",
    inventoryAccount: "JOB WORK / PRODUCTION",
    instructions: "Work as discussed. Return with product photo and slip.",
    openingEntry: false,
    noIe: false,
    costRate: "0",
    saleOrder: "",
    givenBy: "",
    packedBy: "",
    checkedBy: "",
  });
  const makeRow = (productId = ""): IssueRow => {
    const product = productId ? s.products.find((p) => p.id === productId) : null;
    return { id: `ji-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, productId, itemCode: product ? getProductDisplayCode(product) || product.id : "", type: "karigar", category: product?.category || "", designJob: "", quantity: "1", unit: "pcs", jobRate: "0", deliveryDays: "" };
  };
  const [rows, setRows] = useState<IssueRow[]>([makeRow()]);

  const jobber = s.parties.find((p) => p.id === state.partyId) || null;
  const selectedRow = rows.find((r) => r.id === selectedRowId) || null;
  const selectedProduct = selectedRow ? s.products.find((p) => p.id === selectedRow.productId) || null : null;
  const selectedItem = selectedProduct?.item_master_id ? s.itemMasters.find((i) => i.id === selectedProduct.item_master_id) || null : null;
  const selectedPhoto = selectedProduct ? s.media.find((m) => m.product_id === selectedProduct.id && m.media_type === "image")?.media_url || null : null;
  const jobberOpenIssues = s.jobIssueSlips.filter((slip) => slip.issued_to_party_id === state.partyId).length;
  const totalQty = rows.reduce((sum, r) => sum + Number(r.quantity || 0), 0);

  const updateRow = (id: string, patch: Partial<IssueRow>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () => setRows((cur) => [...cur, makeRow()]);
  const copyRow = () => { if (!selectedRow) return; setRows((cur) => [...cur, { ...selectedRow, id: `ji-${Date.now()}` }]); };
  const removeRow = (id: string) => setRows((cur) => (cur.length > 1 ? cur.filter((r) => r.id !== id) : cur));

  const resolveByCode = (code: string) => {
    const v = code.trim().toLowerCase();
    if (!v) return null;
    return s.products.find((p) => [p.id, p.business_product_code, p.barcode_value, p.barcode, p.palki_sku, getProductDisplayCode(p)].some((x) => String(x || "").toLowerCase() === v)) || null;
  };
  const applyBarcode = () => {
    const product = resolveByCode(barcode);
    if (!product) { setStatus("No product match for that code."); return; }
    setRows((cur) => {
      const blank = cur.findIndex((r) => !r.productId);
      const row = makeRow(product.id);
      if (blank >= 0) { const next = [...cur]; next[blank] = row; setSelectedRowId(row.id); return next; }
      setSelectedRowId(row.id);
      return [...cur, row];
    });
    setBarcode("");
    setContextOpen(true);
  };

  const submit = async () => {
    const valid = rows.filter((r) => (r.productId || r.itemCode) && Number(r.quantity) > 0);
    if (!state.partyId) { setStatus("Select the external worker (jobber)."); return; }
    if (!valid.length) { setStatus("Add at least one product line to issue."); return; }
    setSaving(true);
    setStatus("Creating job issue…");
    try {
      const submission = await s.submitOperationalForm("job_issue", {
        party_id: state.partyId,
        stage: valid[0].type,
        expected_return_date: state.dueDate,
        instructions: state.instructions,
        work_type: valid[0].type,
        lines: valid.map((r) => ({ item_code: r.itemCode || r.productId, quantity: Number(r.quantity), unit: r.unit, rate: Number(r.jobRate || 0), line_notes: r.designJob || null })),
      });
      const primary = submission.primaryRecord as { slipNumber?: string };
      setStatus(`Job issue created: ${primary.slipNumber || "slip saved"} · ${valid.length} line(s).`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not create job issue.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ErpShell>
      <RecordToolbar voucher="Job Issue · New" saved={jobber?.name || "Select jobber"} onEdit={() => {}} onCopy={() => {}} onPrint={() => {}} printDisabled />
      <ErpLayout
        contextOpen={contextOpen}
        context={<ContextPanel title={selectedProduct ? "Item Details" : "Jobber Context"} onClose={() => setContextOpen(false)}>
          {selectedProduct ? (
            <>
              <ContextHead marker={productMarker(selectedProduct.title, 0)} photo={selectedPhoto} title={selectedProduct.title} code={selectedRow?.itemCode} sub={selectedItem?.category} />
              <InfoGrid items={[
                ["Category", selectedItem?.category || selectedProduct.category || "—"],
                ["Material", selectedItem?.fabric || selectedProduct.product_type || "—"],
                ["Design/Job", selectedRow?.designJob || "—"],
                ["Available", `${selectedItem?.current_stock_quantity ?? 0} ${selectedRow?.unit || "pcs"}`],
                ["Location", s.locations.find((l) => l.id === selectedProduct.current_location_id)?.name || "—"],
                ["Stage", selectedProduct.status || "—"],
              ]} />
              <ContextLinks><ContextLink icon={<PackageCheck size={15} />} label="Open Item Details" disabled={!selectedItem} onClick={() => selectedItem && window.open(`/master?tab=items&item=${selectedItem.id}`, "_blank", "noopener,noreferrer")} /></ContextLinks>
            </>
          ) : (
            <>
              <ContextHead marker={(jobber?.name || "JB").slice(0, 2).toUpperCase()} title={jobber?.name || "Select jobber"} sub={jobber?.party_type} />
              <InfoGrid items={[
                ["Open Issues", String(jobberOpenIssues)],
                ["Work Types", jobber?.party_type || "—"],
                ["Contact", jobber?.phone || "—"],
                ["Location", jobber?.location || "—"],
              ]} />
              {jobber && <ContextLinks><ContextLink icon={<ExternalLink size={15} />} label="Open Worker Details" onClick={() => window.open(`/profiles/${jobber.id}`, "_blank", "noopener,noreferrer")} /></ContextLinks>}
            </>
          )}
        </ContextPanel>}
      >
        <StatusLine status={status} />
        <HeaderGrid>
          <label className={`${ERP_LABEL} md:col-span-2`}>Series<input readOnly value="ELGIN" className={`${ERP_INPUT_RO} font-mono`} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Issue No<input readOnly value="Auto" className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Issue Date<input type="date" value={state.issueDate} onChange={(e) => setState({ ...state, issueDate: e.target.value })} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Jobber / External Worker<select value={state.partyId} onChange={(e) => setState({ ...state, partyId: e.target.value })} className={ERP_INPUT}><option value="">Select worker…</option>{jobbers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Godown<select value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })} className={ERP_INPUT}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Inventory A/C<input value={state.inventoryAccount} onChange={(e) => setState({ ...state, inventoryAccount: e.target.value })} className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Expected Return<input type="date" value={state.dueDate} onChange={(e) => setState({ ...state, dueDate: e.target.value })} className={ERP_INPUT} /></label>
        </HeaderGrid>

        <div className="grid gap-2 border-b border-[#e4d9c8] py-3 md:grid-cols-[92px_minmax(0,1fr)_auto] md:items-center">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Barcode [F4]</div>
          <input value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") applyBarcode(); }} placeholder="Scan / enter product code to add a line…" className="h-[34px] min-w-0 border border-[#e4d9c8] bg-[#fbf8f1] px-3 font-mono text-[13px] text-ink outline-none placeholder:text-[#c5beb3] focus:border-sage focus:ring-1 focus:ring-sage/20" />
          <button type="button" onClick={applyBarcode} className="inline-flex h-[34px] items-center justify-center gap-2 bg-[#17452f] px-3 text-[13px] font-semibold text-white hover:bg-sageDark"><ScanLine size={15} />Scan</button>
        </div>

        <LineTable minWidth={860} head={<>
          <th className="w-10 px-2.5 py-2 font-semibold">Visual</th>
          <th className="px-2.5 py-2 font-semibold">Product Code</th>
          <th className="w-24 px-2.5 py-2 font-semibold">Type</th>
          <th className="px-2.5 py-2 font-semibold">Category</th>
          <th className="px-2.5 py-2 font-semibold">Design / Job</th>
          <th className="w-20 px-2.5 py-2 text-right font-semibold">Qty</th>
          <th className="w-16 px-2.5 py-2 font-semibold">Unit</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Job Rate</th>
          <th className="w-16 px-2.5 py-2 text-right font-semibold">Dlv</th>
          <th className="w-8 px-2 py-2" />
        </>}>
          {rows.map((r, i) => {
            const product = s.products.find((p) => p.id === r.productId);
            return (
              <tr key={r.id} onClick={() => { setSelectedRowId(r.id); setContextOpen(true); }} className={`border-b border-[#e4d9c8] text-ink ${r.id === selectedRowId ? "bg-[#ece4d6]" : "bg-[#fbf8f1] hover:bg-[#f4ecdd]"}`}>
                <td className="px-2.5 py-2"><span className="inline-flex h-6 w-6 items-center justify-center bg-sageSoft font-mono text-[11px] font-semibold text-sageDark">{productMarker(product?.title || "", i)}</span></td>
                <td className="px-2.5 py-2"><select value={r.productId} onChange={(e) => { const p = s.products.find((x) => x.id === e.target.value); updateRow(r.id, { productId: e.target.value, itemCode: p ? getProductDisplayCode(p) || p.id : "", category: p?.category || r.category }); }} className={ERP_CELL}><option value="">Select…</option>{s.products.map((p) => <option key={p.id} value={p.id}>{getProductDisplayCode(p) || p.id} · {p.title}</option>)}</select></td>
                <td className="px-2.5 py-2"><select value={r.type} onChange={(e) => updateRow(r.id, { type: e.target.value })} className={ERP_CELL}>{JOB_STAGES.map((v) => <option key={v} value={v}>{v}</option>)}</select></td>
                <td className="px-2.5 py-2"><input value={r.category} onChange={(e) => updateRow(r.id, { category: e.target.value })} className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input value={r.designJob} onChange={(e) => updateRow(r.id, { designJob: e.target.value })} placeholder="—" className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.quantity} onChange={(e) => updateRow(r.id, { quantity: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input value={r.unit} onChange={(e) => updateRow(r.id, { unit: e.target.value })} className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.jobRate} onChange={(e) => updateRow(r.id, { jobRate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input value={r.deliveryDays} onChange={(e) => updateRow(r.id, { deliveryDays: e.target.value })} placeholder="—" className={ERP_CELL_NUM} /></td>
                <td className="px-2 py-2 text-right"><button type="button" onClick={(e) => { e.stopPropagation(); removeRow(r.id); }} className="text-[#c5beb3] hover:text-urgent"><X size={14} /></button></td>
              </tr>
            );
          })}
        </LineTable>
        <TableActions onAdd={addRow} onCopy={copyRow} />

        <DetailTabs tabs={[["other", "Other Details"], ["attachment", "Attachment"]]} active={detailTab} onChange={setDetailTab} />
        <div className="grid gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(220px,0.5fr)]">
          <div>
            {detailTab === "other" && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.openingEntry} onChange={(e) => setState({ ...state, openingEntry: e.target.checked })} className="h-4 w-4" />Opening Entry (no stock effect)</label>
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.noIe} onChange={(e) => setState({ ...state, noIe: e.target.checked })} className="h-4 w-4" />No IE</label>
                <label className={ERP_LABEL}>Cost Rate<input type="number" value={state.costRate} onChange={(e) => setState({ ...state, costRate: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Sale Order<input value={state.saleOrder} onChange={(e) => setState({ ...state, saleOrder: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Given By / Sales Person<input value={state.givenBy} onChange={(e) => setState({ ...state, givenBy: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Packed By<input value={state.packedBy} onChange={(e) => setState({ ...state, packedBy: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Checked By<input value={state.checkedBy} onChange={(e) => setState({ ...state, checkedBy: e.target.value })} className={ERP_INPUT} /></label>
                <label className={`${ERP_LABEL} sm:col-span-2`}>Remarks / Instructions<input value={state.instructions} onChange={(e) => setState({ ...state, instructions: e.target.value })} className={ERP_INPUT} /></label>
              </div>
            )}
            {detailTab === "attachment" && <p className="text-sm font-medium text-muted">Reference photos attach from the Item Details for this job.</p>}
          </div>
          <div className="grid gap-2 text-sm font-semibold text-muted">
            <div className="flex justify-between gap-3"><span>Total Issue Qty</span><span className="font-mono text-ink">{totalQty}</span></div>
            <div className="flex justify-between gap-3"><span>Lines</span><span className="font-mono text-ink">{rows.length}</span></div>
          </div>
        </div>
      </ErpLayout>
      <StickyFooter>
        {!contextOpen && <FooterButton onClick={() => setContextOpen(true)}>Context</FooterButton>}
        <FooterButton onClick={submit} tone="primary" disabled={saving}>{saving ? "Creating…" : "Create Job Issue"}</FooterButton>
      </StickyFooter>
    </ErpShell>
  );
}

type ReceiveRow = { id: string; itemName: string; issuedQty: number; unit: string; receivedQty: string; cut: string; rate: string };

function JobReceiveForm({ form: _form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const firstSlip = s.jobIssueSlips[0];
  const today = new Date().toISOString().slice(0, 10);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [detailTab, setDetailTab] = useState("advanced");
  const [state, setState] = useState({
    issueSlipId: firstSlip?.id || "",
    accountingDate: today,
    locationId: s.locations[0]?.id || "",
    jobAccount: "JOB CHARGES A/C",
    partyChallanNo: "",
    qc: "accepted",
    quotedRate: "0",
    agreedRate: "0",
    notes: "",
    allowOnAccount: false,
    plainMaterial: false,
    updateRates: false,
    outputCategory: "saree",
  });

  const rowsFromSlip = (slipId: string): ReceiveRow[] => {
    const slip = s.jobIssueSlips.find((x) => x.id === slipId);
    if (!slip) return [];
    const items = slip.line_items && slip.line_items.length ? slip.line_items : null;
    if (items) return items.map((li, i) => ({ id: `jr-${li.id}-${i}`, itemName: li.item_name, issuedQty: Number(li.quantity_issued || 0), unit: li.unit || "pcs", receivedQty: String(li.quantity_issued || 0), cut: "0", rate: "0" }));
    const product = s.products.find((p) => p.id === slip.product_id);
    return [{ id: `jr-${slip.id}`, itemName: product?.title || slip.product_id, issuedQty: Number(slip.quantity || 0), unit: "pcs", receivedQty: String(slip.quantity || 0), cut: "0", rate: "0" }];
  };
  const [rows, setRows] = useState<ReceiveRow[]>(() => rowsFromSlip(firstSlip?.id || ""));

  const selectedSlip = s.jobIssueSlips.find((x) => x.id === state.issueSlipId) || firstSlip;
  const jobber = s.parties.find((p) => p.id === selectedSlip?.issued_to_party_id) || null;
  const totalIssued = rows.reduce((sum, r) => sum + r.issuedQty, 0);
  const totalReceived = rows.reduce((sum, r) => sum + Number(r.receivedQty || 0), 0);
  const totalCut = rows.reduce((sum, r) => sum + Number(r.cut || 0), 0);
  const balance = totalIssued - totalReceived - totalCut;
  const netAmount = rows.reduce((sum, r) => sum + Number(r.receivedQty || 0) * Number(r.rate || 0), 0);

  const updateRow = (id: string, patch: Partial<ReceiveRow>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const submit = async () => {
    if (!state.issueSlipId) { setStatus("Select the linked Job Issue to receive against."); return; }
    if (totalReceived <= 0) { setStatus("Enter received quantity for at least one issued line."); return; }
    setSaving(true);
    setStatus("Posting job receive…");
    try {
      const submission = await s.submitOperationalForm("job_receive", {
        issue_slip_id: state.issueSlipId,
        output_title: rows[0]?.itemName || "Received work",
        output_category: state.outputCategory,
        received_location_id: state.locationId,
        quantity_received: totalReceived,
        quantity_rejected: totalCut,
        karigar_quoted_rate: Number(state.quotedRate),
        owner_agreed_rate: Number(state.agreedRate),
        quality_status: state.qc,
        notes: state.notes,
      });
      const primary = submission.primaryRecord as { receiveId?: string };
      setStatus(`Job receive posted: ${primary.receiveId || "received"} · ${totalReceived} received, ${totalCut} wastage.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not receive work.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ErpShell>
      <RecordToolbar voucher={`Receive · ${selectedSlip?.slip_number || "—"}`} saved={jobber?.name || "Select Job Issue"} onEdit={() => {}} onPrint={() => {}} printDisabled />
      <ErpLayout
        contextOpen={contextOpen}
        context={<ContextPanel title="Job Issue / Jobber" onClose={() => setContextOpen(false)}>
          <ContextHead marker={(jobber?.name || "JB").slice(0, 2).toUpperCase()} title={jobber?.name || "Select jobber"} code={selectedSlip?.slip_number} sub={selectedSlip?.work_type} />
          <InfoGrid items={[
            ["Linked Job Issue", selectedSlip?.slip_number || "—"],
            ["Issued Qty", String(totalIssued)],
            ["Received", String(totalReceived)],
            ["Balance", String(balance)],
            ["Due Date", selectedSlip?.expected_return_date || "—"],
            ["Wastage/Cut", String(totalCut)],
          ]} />
          {balance < 0 && <ContextWarn>Received + wastage exceeds issued quantity.</ContextWarn>}
          {balance > 0 && totalReceived > 0 && <ContextWarn>Partial receive: {balance} still with the jobber.</ContextWarn>}
          <ContextLinks>
            <ContextLink icon={<FileText size={15} />} label="Open Job Issue slip" disabled={!selectedSlip} onClick={() => selectedSlip && window.open(`/production/job-issue?slip=${selectedSlip.id}`, "_blank", "noopener,noreferrer")} />
            <ContextLink icon={<ExternalLink size={15} />} label="Open Worker Details" disabled={!jobber} onClick={() => jobber && window.open(`/profiles/${jobber.id}`, "_blank", "noopener,noreferrer")} />
          </ContextLinks>
        </ContextPanel>}
      >
        <StatusLine status={status} />
        <HeaderGrid>
          <label className={`${ERP_LABEL} md:col-span-2`}>Series<input readOnly value="ELGIN" className={`${ERP_INPUT_RO} font-mono`} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Receive No<input readOnly value="Auto" className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Accounting Date<input type="date" value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value })} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Linked Job Issue<select value={state.issueSlipId} onChange={(e) => { setState({ ...state, issueSlipId: e.target.value }); setRows(rowsFromSlip(e.target.value)); }} className={ERP_INPUT}><option value="">Find Job Issue…</option>{s.jobIssueSlips.map((x) => <option key={x.id} value={x.id}>{x.slip_number}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Jobber<input readOnly value={jobber?.name || "—"} className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Destination Godown<select value={state.locationId} onChange={(e) => setState({ ...state, locationId: e.target.value })} className={ERP_INPUT}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Job A/C<input value={state.jobAccount} onChange={(e) => setState({ ...state, jobAccount: e.target.value })} className={ERP_INPUT_RO} /></label>
        </HeaderGrid>

        <LineTable minWidth={780} head={<>
          <th className="px-2.5 py-2 font-semibold">Issued Item</th>
          <th className="w-20 px-2.5 py-2 text-right font-semibold">Issued</th>
          <th className="w-16 px-2.5 py-2 font-semibold">Unit</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Received</th>
          <th className="w-20 px-2.5 py-2 text-right font-semibold">Cut</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Rate</th>
          <th className="w-28 px-2.5 py-2 text-right font-semibold">Amount</th>
          <th className="w-20 px-2.5 py-2 text-right font-semibold">Balance</th>
        </>}>
          {rows.length ? rows.map((r) => {
            const bal = r.issuedQty - Number(r.receivedQty || 0) - Number(r.cut || 0);
            return (
              <tr key={r.id} className="border-b border-[#e4d9c8] bg-[#fbf8f1] text-ink">
                <td className="px-2.5 py-2 text-[13px] font-semibold">{r.itemName}</td>
                <td className="px-2.5 py-2 text-right font-mono">{r.issuedQty}</td>
                <td className="px-2.5 py-2"><input value={r.unit} onChange={(e) => updateRow(r.id, { unit: e.target.value })} className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.receivedQty} onChange={(e) => updateRow(r.id, { receivedQty: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.cut} onChange={(e) => updateRow(r.id, { cut: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.rate} onChange={(e) => updateRow(r.id, { rate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2 text-right font-mono font-bold">{formatInr(Number(r.receivedQty || 0) * Number(r.rate || 0))}</td>
                <td className={`px-2.5 py-2 text-right font-mono ${bal < 0 ? "text-urgent" : ""}`}>{bal}</td>
              </tr>
            );
          }) : <tr><td colSpan={8} className="px-3 py-8 text-center text-sm font-semibold text-muted">Select a linked Job Issue to load issued items.</td></tr>}
        </LineTable>

        <DetailTabs tabs={[["advanced", "Receive Details"], ["billing", "Charges / TDS"], ["attachment", "Attachment"]]} active={detailTab} onChange={setDetailTab} />
        <div className="grid gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(240px,0.6fr)]">
          <div>
            {detailTab === "advanced" && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className={ERP_LABEL}>QC Result<select value={state.qc} onChange={(e) => setState({ ...state, qc: e.target.value })} className={ERP_INPUT}><option value="accepted">Accepted</option><option value="needs_correction">Needs correction</option><option value="partial">Partial receive</option><option value="rework">Rework required</option></select></label>
                <label className={ERP_LABEL}>Party Chl No<input value={state.partyChallanNo} onChange={(e) => setState({ ...state, partyChallanNo: e.target.value })} className={ERP_INPUT} /></label>
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.allowOnAccount} onChange={(e) => setState({ ...state, allowOnAccount: e.target.checked })} className="h-4 w-4" />Allow On A/C Entry</label>
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.plainMaterial} onChange={(e) => setState({ ...state, plainMaterial: e.target.checked })} className="h-4 w-4" />Plain Material Rcv</label>
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.updateRates} onChange={(e) => setState({ ...state, updateRates: e.target.checked })} className="h-4 w-4" />Update Rates + Item Master</label>
                <label className={`${ERP_LABEL} sm:col-span-2 lg:col-span-3`}>Notes<input value={state.notes} onChange={(e) => setState({ ...state, notes: e.target.value })} className={ERP_INPUT} /></label>
              </div>
            )}
            {detailTab === "billing" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={ERP_LABEL}>Jobber Quoted Rate<input type="number" value={state.quotedRate} onChange={(e) => setState({ ...state, quotedRate: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Owner Agreed Rate<input type="number" value={state.agreedRate} onChange={(e) => setState({ ...state, agreedRate: e.target.value })} className={ERP_INPUT} /></label>
              </div>
            )}
            {detailTab === "attachment" && <p className="text-sm font-medium text-muted">Returned slip / product photos attach against the item version.</p>}
          </div>
          <div className="grid gap-2 text-sm font-semibold text-muted">
            <div className="flex justify-between gap-3"><span>Total Received</span><span className="font-mono text-ink">{totalReceived}</span></div>
            <div className="flex justify-between gap-3"><span>Wastage / Cut</span><span className="font-mono text-ink">{totalCut}</span></div>
            <div className="flex justify-between gap-3"><span>Balance</span><span className={`font-mono ${balance < 0 ? "text-urgent" : "text-ink"}`}>{balance}</span></div>
            <div className="mt-1 flex justify-between gap-3 border-t border-[#e4d9c8] pt-2.5 text-[13px] font-semibold text-[#17452f]"><span>Job Charges</span><span className="font-mono">{formatInr(netAmount)}</span></div>
          </div>
        </div>
      </ErpLayout>
      <StickyFooter>
        {!contextOpen && <FooterButton onClick={() => setContextOpen(true)}>Context</FooterButton>}
        <FooterButton onClick={submit} tone="primary" disabled={saving}>{saving ? "Posting…" : "Confirm Receipt"}</FooterButton>
      </StickyFooter>
    </ErpShell>
  );
}

type TransferRow = { id: string; productId: string; itemCode: string; quantity: string; unit: string; rate: string; fromLocationId?: string | null };

function GodownTransferForm({ form: _form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const firstProduct = s.products[0];
  const defaultFrom = firstProduct?.current_location_id || s.locations[0]?.id || "";
  const defaultTo = s.locations.find((l) => l.id !== defaultFrom)?.id || s.locations[0]?.id || "";
  const today = new Date().toISOString().slice(0, 10);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState("");
  const [detailTab, setDetailTab] = useState("other");
  const [barcode, setBarcode] = useState("");
  const [state, setState] = useState({ transferDate: today, fromLocationId: defaultFrom, toLocationId: defaultTo, reason: "Operational godown transfer", orderNo: "", sender: "", receiver: "" });
  const makeRow = (productId = ""): TransferRow => {
    const product = productId ? s.products.find((p) => p.id === productId) : null;
    const item = product?.item_master_id ? s.itemMasters.find((entry) => entry.id === product.item_master_id) : null;
    const version = product ? s.getCurrentProductVersion(product.id) : null;
    return {
      id: `gt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      productId,
      itemCode: product ? getProductDisplayCode(product) || product.id : "",
      quantity: "1",
      unit: item?.default_unit || version?.unit || "pcs",
      rate: String(item?.last_purchase_rate || item?.default_rate || 0),
      fromLocationId: product?.current_location_id || null,
    };
  };
  const [rows, setRows] = useState<TransferRow[]>([makeRow()]);

  const selectedRow = rows.find((r) => r.id === selectedRowId) || null;
  const selectedProduct = selectedRow ? s.products.find((p) => p.id === selectedRow.productId) || null : null;
  const selectedItem = selectedProduct?.item_master_id ? s.itemMasters.find((i) => i.id === selectedProduct.item_master_id) || null : null;
  const selectedPhoto = selectedProduct ? s.media.find((m) => m.product_id === selectedProduct.id && m.media_type === "image")?.media_url || null : null;
  const fromName = s.locations.find((l) => l.id === state.fromLocationId)?.name || "Current";
  const toName = s.locations.find((l) => l.id === state.toLocationId)?.name || "—";
  const totalQty = rows.reduce((sum, r) => sum + Number(r.quantity || 0), 0);
  const totalAmount = rows.reduce((sum, r) => sum + Number(r.quantity || 0) * Number(r.rate || 0), 0);

  const updateRow = (id: string, patch: Partial<TransferRow>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () => setRows((cur) => [...cur, makeRow()]);
  const removeRow = (id: string) => setRows((cur) => (cur.length > 1 ? cur.filter((r) => r.id !== id) : cur));

  const resolveByCode = (code: string) => {
    const v = code.trim().toLowerCase();
    if (!v) return null;
    return s.products.find((p) => {
      const item = p.item_master_id ? s.itemMasters.find((entry) => entry.id === p.item_master_id) : null;
      return [p.id, p.business_product_code, p.barcode_value, p.barcode, p.palki_sku, p.supplier_item_code, getProductDisplayCode(p), item?.id, item?.business_item_code, item?.barcode, item?.supplier_item_code]
        .some((x) => String(x || "").toLowerCase() === v);
    }) || null;
  };
  const applyBarcode = () => {
    if (!barcode.trim()) { setStatus("Scan or enter a product code, barcode, or supplier item code."); return; }
    const product = resolveByCode(barcode);
    if (!product) { setStatus("No product match for that code."); return; }
    const productSource = product.current_location_id || "";
    const existingSource = rows.find((r) => r.productId)?.fromLocationId || "";
    if (existingSource && productSource && existingSource !== productSource) {
      setStatus("Scanned items have different source godowns. Finish the current transfer or start a separate transfer for this item.");
      return;
    }
    if (productSource) setState((cur) => ({ ...cur, fromLocationId: productSource || cur.fromLocationId }));
    setRows((cur) => {
      const blank = cur.findIndex((r) => !r.productId);
      const row = makeRow(product.id);
      if (blank >= 0) { const next = [...cur]; next[blank] = row; setSelectedRowId(row.id); return next; }
      setSelectedRowId(row.id);
      return [...cur, row];
    });
    setBarcode("");
    setContextOpen(true);
    setStatus(`Added ${product.title}. ${productSource ? "Source godown auto-filled." : "Source godown is unknown."}`);
  };

  const submit = async () => {
    const valid = rows.filter((r) => (r.productId || r.itemCode) && Number(r.quantity) > 0);
    if (!state.toLocationId) { setStatus("Select the destination godown."); return; }
    if (state.toLocationId === state.fromLocationId) { setStatus("Source and destination godown must differ."); return; }
    if (!valid.length) { setStatus("Add at least one product line to transfer."); return; }
    setSaving(true);
    setStatus("Recording inventory movement(s)…");
    try {
      let count = 0;
      for (const r of valid) {
        await s.submitOperationalForm("godown_transfer", { item_code: r.itemCode || r.productId, from_location_id: r.fromLocationId || state.fromLocationId || null, to_location_id: state.toLocationId, quantity: Number(r.quantity), reason: state.reason });
        count += 1;
      }
      setStatus(`Godown transfer recorded: ${count} movement(s) from ${fromName} to ${toName}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not record godown transfer.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ErpShell>
      <RecordToolbar voucher="Godown Transfer · New" saved={`${fromName} → ${toName}`} onEdit={() => {}} onPrint={() => {}} printDisabled />
      <ErpLayout
        contextOpen={contextOpen}
        context={<ContextPanel title="Stock / Location" onClose={() => setContextOpen(false)}>
          <ContextHead marker={productMarker(selectedProduct?.title || "", 0)} photo={selectedPhoto} title={selectedProduct?.title || "Select a line"} code={selectedRow?.itemCode} sub={selectedItem?.category} />
          <InfoGrid items={[
            ["Current Godown", s.locations.find((l) => l.id === selectedProduct?.current_location_id)?.name || fromName],
            ["Available", `${selectedItem?.current_stock_quantity ?? 0} ${selectedRow?.unit || "pcs"}`],
            ["Destination", toName],
            ["Transfer Qty", selectedRow ? `${selectedRow.quantity} ${selectedRow.unit}` : "—"],
          ]} />
          {selectedRow && selectedItem?.current_stock_quantity != null && Number(selectedRow.quantity) > selectedItem.current_stock_quantity && <ContextWarn>Transfer quantity exceeds available stock.</ContextWarn>}
          <ContextLinks><ContextLink icon={<PackageCheck size={15} />} label="Open Item Details" disabled={!selectedItem} onClick={() => selectedItem && window.open(`/master?tab=items&item=${selectedItem.id}`, "_blank", "noopener,noreferrer")} /></ContextLinks>
        </ContextPanel>}
      >
        <StatusLine status={status} />
        <HeaderGrid>
          <label className={`${ERP_LABEL} md:col-span-2`}>Series<input readOnly value="ELGIN" className={`${ERP_INPUT_RO} font-mono`} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Transfer No<input readOnly value="Auto" className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Transfer Date<input type="date" value={state.transferDate} onChange={(e) => setState({ ...state, transferDate: e.target.value })} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Source Godown<select value={state.fromLocationId} onChange={(e) => setState({ ...state, fromLocationId: e.target.value })} className={ERP_INPUT}><option value="">Current / unknown</option>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-6`}>Destination Godown<select value={state.toLocationId} onChange={(e) => setState({ ...state, toLocationId: e.target.value })} className={ERP_INPUT}><option value="">Select…</option>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        </HeaderGrid>

        <div className="grid gap-2 border-b border-[#e4d9c8] py-3 md:grid-cols-[92px_minmax(0,1fr)_auto] md:items-center">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Barcode [F4]</div>
          <input value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") applyBarcode(); }} placeholder="Scan / enter product code to add a line…" className="h-[34px] min-w-0 border border-[#e4d9c8] bg-[#fbf8f1] px-3 font-mono text-[13px] text-ink outline-none placeholder:text-[#c5beb3] focus:border-sage focus:ring-1 focus:ring-sage/20" />
          <button type="button" onClick={applyBarcode} className="inline-flex h-[34px] items-center justify-center gap-2 bg-[#17452f] px-3 text-[13px] font-semibold text-white hover:bg-sageDark"><ScanLine size={15} />Scan</button>
        </div>

        <LineTable minWidth={760} head={<>
          <th className="w-10 px-2.5 py-2 font-semibold">Visual</th>
          <th className="px-2.5 py-2 font-semibold">Product Code</th>
          <th className="px-2.5 py-2 font-semibold">Item</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Qty</th>
          <th className="w-16 px-2.5 py-2 font-semibold">Unit</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Rate</th>
          <th className="w-28 px-2.5 py-2 text-right font-semibold">Amount</th>
          <th className="w-8 px-2 py-2" />
        </>}>
          {rows.map((r, i) => {
            const product = s.products.find((p) => p.id === r.productId);
            return (
              <tr key={r.id} onClick={() => { setSelectedRowId(r.id); setContextOpen(true); }} className={`border-b border-[#e4d9c8] text-ink ${r.id === selectedRowId ? "bg-[#ece4d6]" : "bg-[#fbf8f1] hover:bg-[#f4ecdd]"}`}>
                <td className="px-2.5 py-2"><span className="inline-flex h-6 w-6 items-center justify-center bg-sageSoft font-mono text-[11px] font-semibold text-sageDark">{productMarker(product?.title || "", i)}</span></td>
                <td className="px-2.5 py-2"><select value={r.productId} onChange={(e) => { const p = s.products.find((x) => x.id === e.target.value); updateRow(r.id, { productId: e.target.value, itemCode: p ? getProductDisplayCode(p) || p.id : "", fromLocationId: p?.current_location_id || null }); }} className={ERP_CELL}><option value="">Select…</option>{s.products.map((p) => <option key={p.id} value={p.id}>{getProductDisplayCode(p) || p.id} · {p.title}</option>)}</select></td>
                <td className="px-2.5 py-2"><span className="block truncate text-[13px] font-semibold">{product?.title || "—"}</span></td>
                <td className="px-2.5 py-2"><input type="number" value={r.quantity} onChange={(e) => updateRow(r.id, { quantity: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input value={r.unit} onChange={(e) => updateRow(r.id, { unit: e.target.value })} className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.rate} onChange={(e) => updateRow(r.id, { rate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2 text-right font-mono font-bold">{formatInr(Number(r.quantity || 0) * Number(r.rate || 0))}</td>
                <td className="px-2 py-2 text-right"><button type="button" onClick={(e) => { e.stopPropagation(); removeRow(r.id); }} className="text-[#c5beb3] hover:text-urgent"><X size={14} /></button></td>
              </tr>
            );
          })}
        </LineTable>
        <TableActions onAdd={addRow} />

        <DetailTabs tabs={[["other", "Other Details"]]} active={detailTab} onChange={setDetailTab} />
        <div className="grid gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(220px,0.5fr)]">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className={`${ERP_LABEL} sm:col-span-2`}>Remarks<input value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} className={ERP_INPUT} /></label>
            <label className={ERP_LABEL}>Linked Order / Job<input value={state.orderNo} onChange={(e) => setState({ ...state, orderNo: e.target.value })} placeholder="—" className={ERP_INPUT} /></label>
            <label className={ERP_LABEL}>Sender<input value={state.sender} onChange={(e) => setState({ ...state, sender: e.target.value })} className={ERP_INPUT} /></label>
            <label className={ERP_LABEL}>Receiver<input value={state.receiver} onChange={(e) => setState({ ...state, receiver: e.target.value })} className={ERP_INPUT} /></label>
          </div>
          <div className="grid gap-2 text-sm font-semibold text-muted">
            <div className="flex justify-between gap-3"><span>Total Qty</span><span className="font-mono text-ink">{totalQty}</span></div>
            <div className="flex justify-between gap-3 border-t border-[#e4d9c8] pt-2.5"><span>Total Value</span><span className="font-mono text-ink">{formatInr(totalAmount)}</span></div>
          </div>
        </div>
      </ErpLayout>
      <StickyFooter>
        {!contextOpen && <FooterButton onClick={() => setContextOpen(true)}>Context</FooterButton>}
        <FooterButton onClick={submit} tone="primary" disabled={saving}>{saving ? "Recording…" : "Record Godown Transfer"}</FooterButton>
      </StickyFooter>
    </ErpShell>
  );
}

type SaleRow = { id: string; productId: string; itemCode: string; quantity: string; unit: string; rate: string; discount: string; gstRate: string; hsn: string };

function SalesInvoiceForm({ form: _form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const today = new Date().toISOString().slice(0, 10);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState("");
  const [detailTab, setDetailTab] = useState("payment");
  const [barcode, setBarcode] = useState("");
  const [state, setState] = useState({
    customerName: "Walk-in Customer",
    customerPhone: "",
    saleDate: today,
    godownId: s.locations[0]?.id || "",
    salesAccount: "SALES A/C",
    agent: "",
    shippingState: "",
    paymentMode: "cash",
    payment: "0",
    autoReceipt: false,
    eWayBill: false,
  });
  const makeRow = (productId = ""): SaleRow => {
    const product = productId ? s.products.find((p) => p.id === productId) : null;
    const unit = product ? s.inventoryUnits.find((u) => u.product_id === product.id) : null;
    const im = product?.item_master_id ? s.itemMasters.find((i) => i.id === product.item_master_id) : null;
    return { id: `si-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, productId, itemCode: product ? getProductDisplayCode(product) || product.id : "", quantity: "1", unit: "pcs", rate: String(unit?.selling_price || 0), discount: "0", gstRate: "5", hsn: im?.hsn_sac || "6214" };
  };
  const [rows, setRows] = useState<SaleRow[]>([makeRow(s.products.find((p) => p.status !== "sold")?.id || s.products[0]?.id || "")]);

  const customerPassport = s.customerPassports.find((c) => c.primary_phone && c.primary_phone === state.customerPhone) || null;
  const selectedRow = rows.find((r) => r.id === selectedRowId) || null;
  const selectedProduct = selectedRow ? s.products.find((p) => p.id === selectedRow.productId) || null : null;
  const selectedItem = selectedProduct?.item_master_id ? s.itemMasters.find((i) => i.id === selectedProduct.item_master_id) || null : null;
  const selectedPhoto = selectedProduct ? s.media.find((m) => m.product_id === selectedProduct.id && m.media_type === "image")?.media_url || null : null;

  const totalQty = rows.reduce((sum, r) => sum + Number(r.quantity || 0), 0);
  const grossTotal = rows.reduce((sum, r) => sum + Number(r.quantity || 0) * Number(r.rate || 0), 0);
  const discountTotal = rows.reduce((sum, r) => sum + (Number(r.quantity || 0) * Number(r.rate || 0) * Number(r.discount || 0)) / 100, 0);
  const taxTotal = rows.reduce((sum, r) => sum + (rowNet(r.quantity, r.rate, r.discount, r.gstRate) - rowNet(r.quantity, r.rate, r.discount, 0)), 0);
  const payable = grossTotal - discountTotal + taxTotal;

  const updateRow = (id: string, patch: Partial<SaleRow>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () => setRows((cur) => [...cur, makeRow()]);
  const removeRow = (id: string) => setRows((cur) => (cur.length > 1 ? cur.filter((r) => r.id !== id) : cur));

  const resolveByCode = (code: string) => {
    const v = code.trim().toLowerCase();
    if (!v) return null;
    return s.products.find((p) => [p.id, p.business_product_code, p.barcode_value, p.barcode, p.palki_sku, getProductDisplayCode(p)].some((x) => String(x || "").toLowerCase() === v)) || null;
  };
  const applyBarcode = () => {
    const product = resolveByCode(barcode);
    if (!product) { setStatus("No sellable product match for that code."); return; }
    setRows((cur) => {
      const blank = cur.findIndex((r) => !r.productId);
      const row = makeRow(product.id);
      if (blank >= 0) { const next = [...cur]; next[blank] = row; setSelectedRowId(row.id); return next; }
      setSelectedRowId(row.id);
      return [...cur, row];
    });
    setBarcode("");
    setContextOpen(true);
  };

  const submit = async () => {
    const valid = rows.filter((r) => r.productId && Number(r.quantity) > 0);
    if (!valid.length) { setStatus("Add at least one sellable product line."); return; }
    setSaving(true);
    setStatus("Completing checkout…");
    try {
      const submission = await s.submitOperationalForm("sales_invoice", {
        customer_name: state.customerName,
        customer_phone: state.customerPhone,
        sale_channel: "retail",
        lines: valid.map((r) => ({ product_id: r.productId, quantity: Number(r.quantity), rate: Number(r.rate), discount: Number(r.discount), hsn_code: r.hsn, gst_rate: Number(r.gstRate) })),
        payment_amount: Number(state.payment) || payable,
        payment_mode: state.paymentMode,
      });
      const primary = submission.primaryRecord as { invoiceNumber?: string };
      setStatus(`Sales invoice recorded: ${primary.invoiceNumber || "invoice saved"} · ${valid.length} line(s).`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not record sale.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ErpShell>
      <RecordToolbar voucher="Sales Invoice · New" saved={state.customerName || "Walk-in Customer"} gst="GST" onGstChange={() => {}} onEdit={() => {}} onPrint={() => {}} printDisabled />
      <ErpLayout
        contextOpen={contextOpen}
        context={<ContextPanel title={selectedProduct ? "Item Details" : "Customer Details"} onClose={() => setContextOpen(false)}>
          {selectedProduct ? (
            <>
              <ContextHead marker={productMarker(selectedProduct.title, 0)} photo={selectedPhoto} title={selectedProduct.title} code={selectedRow?.itemCode} sub={selectedItem?.category} />
              <InfoGrid items={[
                ["Sale Ready", selectedProduct.status === "ready_for_sale" || selectedProduct.status === "in_stock" ? "Yes" : selectedProduct.status || "—"],
                ["Category", selectedItem?.category || selectedProduct.category || "—"],
                ["Colour/Material", [selectedProduct.color_note, selectedItem?.fabric].filter(Boolean).join(" · ") || "—"],
                ["Sale Rate", selectedRow ? formatInr(Number(selectedRow.rate)) : "—"],
                ["GST", selectedRow ? `${selectedRow.gstRate}%` : "—"],
                ["Location", s.locations.find((l) => l.id === selectedProduct.current_location_id)?.name || "—"],
              ]} />
              {selectedProduct.status === "sold" && <ContextWarn>This product is already marked sold.</ContextWarn>}
              <ContextLinks><ContextLink icon={<PackageCheck size={15} />} label="Open Item Details" disabled={!selectedItem} onClick={() => selectedItem && window.open(`/master?tab=items&item=${selectedItem.id}`, "_blank", "noopener,noreferrer")} /></ContextLinks>
            </>
          ) : (
            <>
              <ContextHead marker={(state.customerName || "WI").slice(0, 2).toUpperCase()} title={state.customerName || "Walk-in Customer"} sub={state.customerPhone} />
              <InfoGrid items={[
                ["Contact", state.customerPhone || "—"],
                ["Status", customerPassport?.status || "Walk-in"],
                ["Preferred", (customerPassport?.preferred_categories || []).join(", ") || "—"],
                ["Budget", customerPassport?.preferred_budget_max ? formatInr(customerPassport.preferred_budget_max) : "—"],
              ]} />
              {customerPassport && <ContextLinks><ContextLink icon={<ExternalLink size={15} />} label="Open Customer Details" onClick={() => window.open(`/customers/${customerPassport.id}`, "_blank", "noopener,noreferrer")} /></ContextLinks>}
            </>
          )}
        </ContextPanel>}
      >
        <StatusLine status={status} />
        <HeaderGrid>
          <label className={`${ERP_LABEL} md:col-span-2`}>Series<input readOnly value="ELGIN" className={`${ERP_INPUT_RO} font-mono`} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Invoice No<input readOnly value="Auto" className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Accounting Date<input type="date" value={state.saleDate} onChange={(e) => setState({ ...state, saleDate: e.target.value })} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Customer / Party<input value={state.customerName} onChange={(e) => setState({ ...state, customerName: e.target.value })} onFocus={() => { setSelectedRowId(""); setContextOpen(true); }} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Mobile<input value={state.customerPhone} onChange={(e) => setState({ ...state, customerPhone: e.target.value })} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Godown<select value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })} className={ERP_INPUT}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Sales A/C<input value={state.salesAccount} onChange={(e) => setState({ ...state, salesAccount: e.target.value })} className={ERP_INPUT_RO} /></label>
        </HeaderGrid>

        <div className="grid gap-2 border-b border-[#e4d9c8] py-3 md:grid-cols-[92px_minmax(0,1fr)_auto] md:items-center">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">Barcode [F4]</div>
          <input value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") applyBarcode(); }} placeholder="Scan / enter product code to add a line…" className="h-[34px] min-w-0 border border-[#e4d9c8] bg-[#fbf8f1] px-3 font-mono text-[13px] text-ink outline-none placeholder:text-[#c5beb3] focus:border-sage focus:ring-1 focus:ring-sage/20" />
          <button type="button" onClick={applyBarcode} className="inline-flex h-[34px] items-center justify-center gap-2 bg-[#17452f] px-3 text-[13px] font-semibold text-white hover:bg-sageDark"><ScanLine size={15} />Scan</button>
        </div>

        <LineTable minWidth={760} head={<>
          <th className="w-10 px-2.5 py-2 font-semibold">Visual</th>
          <th className="px-2.5 py-2 font-semibold">Product Code</th>
          <th className="w-20 px-2.5 py-2 text-right font-semibold">Qty</th>
          <th className="w-16 px-2.5 py-2 font-semibold">Unit</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Sale Rate</th>
          <th className="w-14 px-2.5 py-2 text-right font-semibold">Disc%</th>
          <th className="w-14 px-2.5 py-2 text-right font-semibold">GST%</th>
          <th className="w-28 px-2.5 py-2 text-right font-semibold">Amount</th>
          <th className="w-8 px-2 py-2" />
        </>}>
          {rows.map((r, i) => {
            const product = s.products.find((p) => p.id === r.productId);
            return (
              <tr key={r.id} onClick={() => { setSelectedRowId(r.id); setContextOpen(true); }} className={`border-b border-[#e4d9c8] text-ink ${r.id === selectedRowId ? "bg-[#ece4d6]" : "bg-[#fbf8f1] hover:bg-[#f4ecdd]"}`}>
                <td className="px-2.5 py-2"><span className="inline-flex h-6 w-6 items-center justify-center bg-sageSoft font-mono text-[11px] font-semibold text-sageDark">{productMarker(product?.title || "", i)}</span></td>
                <td className="px-2.5 py-2"><select value={r.productId} onChange={(e) => { const p = s.products.find((x) => x.id === e.target.value); const nr = makeRow(e.target.value); updateRow(r.id, { productId: e.target.value, itemCode: p ? getProductDisplayCode(p) || p.id : "", rate: nr.rate, hsn: nr.hsn, gstRate: nr.gstRate }); }} className={ERP_CELL}><option value="">Select…</option>{s.products.map((p) => <option key={p.id} value={p.id}>{getProductDisplayCode(p) || p.id} · {p.title}</option>)}</select></td>
                <td className="px-2.5 py-2"><input type="number" value={r.quantity} onChange={(e) => updateRow(r.id, { quantity: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input value={r.unit} onChange={(e) => updateRow(r.id, { unit: e.target.value })} className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.rate} onChange={(e) => updateRow(r.id, { rate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.discount} onChange={(e) => updateRow(r.id, { discount: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.gstRate} onChange={(e) => updateRow(r.id, { gstRate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2 text-right font-mono font-bold">{formatInr(rowNet(r.quantity, r.rate, r.discount, r.gstRate))}</td>
                <td className="px-2 py-2 text-right"><button type="button" onClick={(e) => { e.stopPropagation(); removeRow(r.id); }} className="text-[#c5beb3] hover:text-urgent"><X size={14} /></button></td>
              </tr>
            );
          })}
        </LineTable>
        <TableActions onAdd={addRow} />

        <DetailTabs tabs={[["payment", "Billing / Payment"], ["other", "Other Details"], ["attachment", "Attachment"]]} active={detailTab} onChange={setDetailTab} />
        <div className="grid gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(260px,0.7fr)]">
          <div>
            {detailTab === "payment" && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className={ERP_LABEL}>Payment Mode<input value={state.paymentMode} onChange={(e) => setState({ ...state, paymentMode: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Payment Amount<input type="number" value={state.payment} onChange={(e) => setState({ ...state, payment: e.target.value })} placeholder={String(Math.round(payable))} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Shipping State<input value={state.shippingState} onChange={(e) => setState({ ...state, shippingState: e.target.value })} className={ERP_INPUT} /></label>
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.autoReceipt} onChange={(e) => setState({ ...state, autoReceipt: e.target.checked })} className="h-4 w-4" />Auto Receipt</label>
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink"><input type="checkbox" checked={state.eWayBill} onChange={(e) => setState({ ...state, eWayBill: e.target.checked })} className="h-4 w-4" />E-Way Bill</label>
              </div>
            )}
            {detailTab === "other" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={ERP_LABEL}>Agent<input value={state.agent} onChange={(e) => setState({ ...state, agent: e.target.value })} className={ERP_INPUT} /></label>
              </div>
            )}
            {detailTab === "attachment" && <p className="text-sm font-medium text-muted">Attach delivery or e-invoice documents after posting.</p>}
          </div>
          <div className="grid gap-2 text-sm font-semibold text-muted">
            <div className="flex justify-between gap-3"><span>Total Qty</span><span className="font-mono text-ink">{totalQty}</span></div>
            <div className="flex justify-between gap-3"><span>Gross</span><span className="font-mono text-ink">{formatInr(grossTotal)}</span></div>
            <div className="flex justify-between gap-3"><span>Discount</span><span className="font-mono text-ink">{formatInr(discountTotal)}</span></div>
            <div className="flex justify-between gap-3"><span>Tax</span><span className="font-mono text-ink">{formatInr(taxTotal)}</span></div>
            <div className="mt-1 flex justify-between gap-3 border-t border-[#e4d9c8] pt-2.5 text-[13px] font-semibold text-[#17452f]"><span>Payable</span><span className="font-mono">{formatInr(payable)}</span></div>
          </div>
        </div>
      </ErpLayout>
      <StickyFooter>
        {!contextOpen && <FooterButton onClick={() => setContextOpen(true)}>Context</FooterButton>}
        <FooterButton onClick={submit} tone="primary" disabled={saving}>{saving ? "Posting…" : "Complete Checkout"}</FooterButton>
      </StickyFooter>
    </ErpShell>
  );
}

type SalesReturnRow = { id: string; productId: string; itemCode: string; soldQty: number; returnQty: string; unit: string; rate: string; gstRate: string };

function SalesReturnForm({ form: _form }: { form: OperationalFormDefinition }) {
  const s = useOSStore();
  const firstSale = s.saleEntries[0];
  const today = new Date().toISOString().slice(0, 10);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState("");
  const [detailTab, setDetailTab] = useState("return");
  const [gst, setGst] = useState("GST");
  const [state, setState] = useState({
    saleId: firstSale?.id || "",
    accountingDate: today,
    godownId: s.locations[0]?.id || "",
    inventoryAccount: "SALES RETURN A/C",
    reason: "Customer return",
    condition: "saleable",
    refund: "0",
  });

  const rowsFromSale = (saleId: string): SalesReturnRow[] => {
    const lines = s.saleLines.filter((line) => line.sale_entry_id === saleId);
    return lines.map((line, i) => {
      const product = s.products.find((p) => p.id === line.product_id);
      return { id: `sr-${line.id}-${i}`, productId: line.product_id, itemCode: product ? getProductDisplayCode(product) || product.id : line.product_id, soldQty: Number(line.quantity || 0), returnQty: "0", unit: line.unit || "pcs", rate: String(line.selling_price || 0), gstRate: String(line.gst_rate ?? 5) };
    });
  };
  const [rows, setRows] = useState<SalesReturnRow[]>(() => rowsFromSale(firstSale?.id || ""));

  const selectedSale = s.saleEntries.find((x) => x.id === state.saleId) || firstSale;
  const customer = selectedSale?.customer_name || "Walk-in Customer";
  const selectedRow = rows.find((r) => r.id === selectedRowId) || null;
  const selectedProduct = selectedRow ? s.products.find((p) => p.id === selectedRow.productId) || null : null;
  const selectedItem = selectedProduct?.item_master_id ? s.itemMasters.find((i) => i.id === selectedProduct.item_master_id) || null : null;
  const selectedPhoto = selectedProduct ? s.media.find((m) => m.product_id === selectedProduct.id && m.media_type === "image")?.media_url || null : null;

  const totalReturnQty = rows.reduce((sum, r) => sum + Number(r.returnQty || 0), 0);
  const grossTotal = rows.reduce((sum, r) => sum + Number(r.returnQty || 0) * Number(r.rate || 0), 0);
  const taxTotal = rows.reduce((sum, r) => sum + (rowNet(r.returnQty, r.rate, 0, r.gstRate) - rowNet(r.returnQty, r.rate, 0, 0)), 0);
  const netTotal = grossTotal + taxTotal;

  const updateRow = (id: string, patch: Partial<SalesReturnRow>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const submit = async () => {
    const valid = rows.filter((r) => r.productId && Number(r.returnQty) > 0);
    if (!state.saleId) { setStatus("Select the original sales invoice."); return; }
    if (!valid.length) { setStatus("Enter a return quantity on at least one line."); return; }
    const over = valid.find((r) => Number(r.returnQty) > r.soldQty);
    if (over) { setStatus("Return quantity cannot exceed the sold quantity."); return; }
    setSaving(true);
    setStatus("Posting sales return(s)…");
    try {
      let count = 0;
      for (const r of valid) {
        const refundShare = Number(state.refund) ? Number(state.refund) / valid.length : Number(r.returnQty) * Number(r.rate);
        await s.submitOperationalForm("sales_return", { sale_id: state.saleId, product_id: r.productId, reason: state.reason, condition: state.condition, refund_amount: refundShare });
        count += 1;
      }
      setStatus(`Sales return posted for ${count} line(s) against ${selectedSale?.invoice_number || state.saleId}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post sales return.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ErpShell>
      <RecordToolbar voucher={`Sales Return · ${selectedSale?.invoice_number || "—"}`} saved={customer} gst={gst} onGstChange={setGst} onEdit={() => {}} onCopy={() => {}} />
      <ErpLayout
        contextOpen={contextOpen}
        context={<ContextPanel title="Original Sale / Product" onClose={() => setContextOpen(false)}>
          <ContextHead marker={productMarker(selectedProduct?.title || "", 0)} photo={selectedPhoto} title={selectedProduct?.title || "Select a line"} code={selectedRow?.itemCode} sub={customer} />
          <InfoGrid items={[
            ["Original Invoice", selectedSale?.invoice_number || "—"],
            ["Customer", customer],
            ["Sold Qty", selectedRow ? `${selectedRow.soldQty} ${selectedRow.unit}` : "—"],
            ["Returnable", selectedRow ? `${Math.max(0, selectedRow.soldQty - Number(selectedRow.returnQty || 0))} ${selectedRow.unit}` : "—"],
            ["Sold Rate", selectedRow ? formatInr(Number(selectedRow.rate)) : "—"],
            ["GST", selectedRow ? `${selectedRow.gstRate}%` : "—"],
            ["Invoice Value", selectedSale ? formatInr(selectedSale.total || 0) : "—"],
            ["Destination", s.locations.find((l) => l.id === state.godownId)?.name || "—"],
          ]} />
          {selectedRow && Number(selectedRow.returnQty) > selectedRow.soldQty && <ContextWarn>Return exceeds sold quantity.</ContextWarn>}
          <ContextLinks>
            <ContextLink icon={<PackageCheck size={15} />} label="Open Item Details" disabled={!selectedItem} onClick={() => selectedItem && window.open(`/master?tab=items&item=${selectedItem.id}`, "_blank", "noopener,noreferrer")} />
            <ContextLink icon={<FileText size={15} />} label="Open original invoice" disabled={!selectedSale} onClick={() => selectedSale && window.open(`/print/sale-invoice/${selectedSale.id}`, "_blank", "noopener,noreferrer")} />
          </ContextLinks>
        </ContextPanel>}
      >
        <StatusLine status={status} />
        <HeaderGrid>
          <label className={`${ERP_LABEL} md:col-span-2`}>Series<input readOnly value="ELGIN" className={`${ERP_INPUT_RO} font-mono`} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Return No<input readOnly value="Auto" className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Accounting Date<input type="date" value={state.accountingDate} onChange={(e) => setState({ ...state, accountingDate: e.target.value })} className={ERP_INPUT} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Original Sales Invoice<select value={state.saleId} onChange={(e) => { setState({ ...state, saleId: e.target.value }); setRows(rowsFromSale(e.target.value)); }} className={ERP_INPUT}><option value="">Select invoice…</option>{s.saleEntries.map((x) => <option key={x.id} value={x.id}>{x.invoice_number || x.id}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-5`}>Customer<input readOnly value={customer} className={ERP_INPUT_RO} /></label>
          <label className={`${ERP_LABEL} md:col-span-4`}>Return Destination Godown<select value={state.godownId} onChange={(e) => setState({ ...state, godownId: e.target.value })} className={ERP_INPUT}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label className={`${ERP_LABEL} md:col-span-3`}>Inventory A/C<input value={state.inventoryAccount} onChange={(e) => setState({ ...state, inventoryAccount: e.target.value })} className={ERP_INPUT_RO} /></label>
        </HeaderGrid>

        <LineTable minWidth={720} head={<>
          <th className="w-10 px-2.5 py-2 font-semibold">Visual</th>
          <th className="px-2.5 py-2 font-semibold">Product Code</th>
          <th className="w-20 px-2.5 py-2 text-right font-semibold">Sold</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Return Qty</th>
          <th className="w-16 px-2.5 py-2 font-semibold">Unit</th>
          <th className="w-24 px-2.5 py-2 text-right font-semibold">Rate</th>
          <th className="w-14 px-2.5 py-2 text-right font-semibold">GST%</th>
          <th className="w-28 px-2.5 py-2 text-right font-semibold">Amount</th>
        </>}>
          {rows.length ? rows.map((r, i) => {
            const product = s.products.find((p) => p.id === r.productId);
            return (
              <tr key={r.id} onClick={() => { setSelectedRowId(r.id); setContextOpen(true); }} className={`border-b border-[#e4d9c8] text-ink ${r.id === selectedRowId ? "bg-[#ece4d6]" : "bg-[#fbf8f1] hover:bg-[#f4ecdd]"}`}>
                <td className="px-2.5 py-2"><span className="inline-flex h-6 w-6 items-center justify-center bg-sageSoft font-mono text-[11px] font-semibold text-sageDark">{productMarker(product?.title || "", i)}</span></td>
                <td className="px-2.5 py-2 font-mono text-[13px] font-semibold">{r.itemCode || product?.title || "—"}</td>
                <td className="px-2.5 py-2 text-right font-mono">{r.soldQty}</td>
                <td className="px-2.5 py-2"><input type="number" value={r.returnQty} onChange={(e) => updateRow(r.id, { returnQty: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input value={r.unit} onChange={(e) => updateRow(r.id, { unit: e.target.value })} className={ERP_CELL} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.rate} onChange={(e) => updateRow(r.id, { rate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2"><input type="number" value={r.gstRate} onChange={(e) => updateRow(r.id, { gstRate: e.target.value })} className={ERP_CELL_NUM} /></td>
                <td className="px-2.5 py-2 text-right font-mono font-bold">{formatInr(rowNet(r.returnQty, r.rate, 0, r.gstRate))}</td>
              </tr>
            );
          }) : <tr><td colSpan={8} className="px-3 py-8 text-center text-sm font-semibold text-muted">Select an original sales invoice to load returnable lines.</td></tr>}
        </LineTable>

        <DetailTabs tabs={[["return", "Return Details"], ["attachment", "Attachment"]]} active={detailTab} onChange={setDetailTab} />
        <div className="grid gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_minmax(260px,0.7fr)]">
          <div>
            {detailTab === "return" && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className={ERP_LABEL}>Return Reason<input value={state.reason} onChange={(e) => setState({ ...state, reason: e.target.value })} className={ERP_INPUT} /></label>
                <label className={ERP_LABEL}>Condition<select value={state.condition} onChange={(e) => setState({ ...state, condition: e.target.value })} className={ERP_INPUT}><option value="saleable">Saleable</option><option value="damaged">Damaged</option><option value="rework">Rework required</option></select></label>
                <label className={ERP_LABEL}>Refund / Credit Amount<input type="number" value={state.refund} onChange={(e) => setState({ ...state, refund: e.target.value })} placeholder={String(Math.round(netTotal))} className={ERP_INPUT} /></label>
              </div>
            )}
            {detailTab === "attachment" && <p className="text-sm font-medium text-muted">Attach product condition photos to the Item Details after posting.</p>}
          </div>
          <div className="grid gap-2 text-sm font-semibold text-muted">
            <div className="flex justify-between gap-3"><span>Total Return Qty</span><span className="font-mono text-ink">{totalReturnQty}</span></div>
            <div className="flex justify-between gap-3"><span>Gross Total</span><span className="font-mono text-ink">{formatInr(grossTotal)}</span></div>
            <div className="flex justify-between gap-3"><span>Tax</span><span className="font-mono text-ink">{formatInr(taxTotal)}</span></div>
            <div className="mt-1 flex justify-between gap-3 border-t border-[#e4d9c8] pt-2.5 text-[13px] font-semibold text-[#17452f]"><span>Net Credit</span><span className="font-mono">{formatInr(netTotal)}</span></div>
          </div>
        </div>
      </ErpLayout>
      <StickyFooter>
        {!contextOpen && <FooterButton onClick={() => setContextOpen(true)}>Context</FooterButton>}
        <FooterButton onClick={submit} tone="primary" disabled={saving}>{saving ? "Posting…" : "Post Sales Return"}</FooterButton>
      </StickyFooter>
    </ErpShell>
  );
}

function WorkspaceTabContent({ tab, onOpenForm }: { tab: WorkspaceTab; onOpenForm: OpenWorkerForm }) {
  const form = getWorkerForm(tab.formKey);
  if (!form) return null;
  if (tab.formKey === "purchase_entry") return <PurchaseInvoiceForm form={form} onOpenForm={onOpenForm} />;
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

type MobileWorkerFlow = "home" | "item_search" | "item_details" | "godown_transfer" | "purchase_entry" | "purchase_return" | "job_issue" | "job_receive" | "sales_invoice" | "sales_return";
type MobileDockFlow = Exclude<MobileWorkerFlow, "home" | "item_search" | "item_details">;
type MobileTransferStep = "destination" | "items" | "review" | "done";
type MobileTransferLine = {
  id: string;
  itemId: string;
  productId: string;
  title: string;
  itemCode: string;
  fromLocationId: string | null;
  quantity: string;
  unit: string;
  rate: string;
};

function productForItem(store: ReturnType<typeof useOSStore>, item?: ItemMaster | null) {
  if (!item) return null;
  return store.products.find((product) => product.item_master_id === item.id) || null;
}

function itemSearchText(item: ItemMaster, product?: Product | null) {
  return [
    item.item_name,
    item.business_item_code,
    item.barcode,
    item.supplier_item_code,
    item.category,
    item.item_type,
    item.fabric,
    item.colour,
    item.occasion,
    product?.id,
    product?.business_product_code,
    product?.barcode_value,
    product?.barcode,
  ].filter(Boolean).join(" ").toLowerCase();
}

function itemOperationalCode(item: ItemMaster, product?: Product | null) {
  return product ? getProductDisplayCode(product) || product.barcode_value || product.barcode || product.id : item.barcode || item.business_item_code || item.supplier_item_code || item.id;
}

function MobileShell({ title, children, back }: { title: string; children: React.ReactNode; back?: () => void }) {
  return (
    <div className="grid gap-3">
      <header className="mb-3 flex items-center gap-2 border-b border-[#e4d9c8] pb-2">
        {back && <button type="button" onClick={back} className="h-9 border border-[#d8cdbc] bg-white px-3 text-sm font-semibold text-ink">Back</button>}
        <h1 className="text-base font-semibold text-ink">{title}</h1>
      </header>
      {children}
    </div>
  );
}

const MOBILE_DOCK_ITEMS: Array<{ flow: MobileDockFlow; label: string; Icon: typeof FileText }> = [
  { flow: "purchase_entry", label: "Purchase", Icon: ReceiptText },
  { flow: "purchase_return", label: "Return", Icon: RotateCcw },
  { flow: "job_issue", label: "Issue", Icon: ClipboardList },
  { flow: "job_receive", label: "Receive", Icon: ClipboardCheck },
  { flow: "godown_transfer", label: "Transfer", Icon: ArrowLeftRight },
  { flow: "sales_invoice", label: "Sale", Icon: ShoppingBag },
  { flow: "sales_return", label: "Sale Return", Icon: RotateCcw },
];

function isMobileDockFlow(flow: MobileWorkerFlow): flow is MobileDockFlow {
  return !["home", "item_search", "item_details"].includes(flow);
}

function MobileField({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="grid gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{label}{children}</label>;
}

function MobileInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`h-11 border border-[#d8cdbc] bg-white px-3 text-[15px] font-medium text-ink outline-none focus:border-sage ${props.className || ""}`} />;
}

function MobileSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`h-11 border border-[#d8cdbc] bg-white px-3 text-[15px] font-medium text-ink outline-none focus:border-sage ${props.className || ""}`} />;
}

function MobilePrimaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { children: React.ReactNode }) {
  return <button {...props} className={`h-11 bg-sage px-4 text-sm font-semibold text-white disabled:opacity-45 ${props.className || ""}`}>{props.children}</button>;
}

function MobileSecondaryButton(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { children: React.ReactNode }) {
  return <button {...props} className={`h-11 border border-[#d8cdbc] bg-white px-4 text-sm font-semibold text-ink disabled:opacity-45 ${props.className || ""}`}>{props.children}</button>;
}

function MobileStepHeader({ steps, active }: { steps: string[]; active: number }) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-1">
        {steps.map((step, index) => (
          <Fragment key={step}>
            <span className={`flex h-7 w-7 items-center justify-center rounded-full border text-[11px] font-semibold ${index <= active ? "border-sage bg-sage text-white" : "border-[#d8cdbc] bg-white text-muted"}`}>{index + 1}</span>
            {index < steps.length - 1 && <span className={`h-px flex-1 ${index < active ? "bg-sage" : "bg-[#d8cdbc]"}`} />}
          </Fragment>
        ))}
      </div>
      <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{steps[active]}</p>
    </div>
  );
}

function MobileScanInput({
  code,
  onCodeChange,
  onSubmit,
  placeholder = "Barcode, internal code, supplier code...",
  buttonLabel = "Find",
}: {
  code: string;
  onCodeChange: (value: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  buttonLabel?: string;
}) {
  return (
    <MobileField label="Scan / enter item code">
      <div className="flex gap-2">
        <MobileInput
          value={code}
          onChange={(event) => onCodeChange(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") onSubmit(); }}
          placeholder={placeholder}
          className="min-w-0 flex-1"
        />
        <MobileSecondaryButton type="button" onClick={onSubmit}><ScanLine size={16} />{buttonLabel}</MobileSecondaryButton>
      </div>
    </MobileField>
  );
}

function PhoneWorkerChrome({
  activeFlow,
  code,
  onCodeChange,
  onScan,
  onOpenFlow,
  draftFlows,
  children,
}: {
  activeFlow: MobileWorkerFlow;
  code: string;
  onCodeChange: (value: string) => void;
  onScan: () => void;
  onOpenFlow: (flow: MobileDockFlow) => void;
  draftFlows: Set<MobileDockFlow>;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[calc(100vh-220px)] flex-col bg-paper">
      <header className="border-b border-[#e4d9c8] bg-card px-3 py-2">
        <p className="text-[15px] font-semibold text-ink">Satvaseekr</p>
        <p className="text-[11px] font-medium text-muted">Worker OS</p>
      </header>
      <section className="border-b border-[#e4d9c8] bg-paper px-3 py-3">
        <MobileScanInput code={code} onCodeChange={onCodeChange} onSubmit={onScan} placeholder="Scan barcode or enter item code..." buttonLabel="Scan" />
      </section>
      <main className="min-h-0 flex-1 overflow-y-auto px-3 py-3 pb-24">{children}</main>
      <nav className="sticky bottom-0 z-20 border-t border-[#e4d9c8] bg-card px-2 py-2">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {MOBILE_DOCK_ITEMS.map(({ flow, label, Icon }) => {
            const active = activeFlow === flow;
            return (
              <button
                key={flow}
                type="button"
                onClick={() => onOpenFlow(flow)}
                className={`relative grid min-w-[68px] justify-items-center gap-1 border px-2 py-1.5 text-[10px] font-semibold ${active ? "border-sage bg-sageSoft text-sageDark" : "border-[#d8cdbc] bg-white text-muted"}`}
              >
                {draftFlows.has(flow) && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-brass" />}
                <Icon size={16} />
                <span className="whitespace-nowrap">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function MobileItemCard({ item, product, selected, onClick }: { item: ItemMaster; product?: Product | null; selected?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`grid w-full grid-cols-[44px_minmax(0,1fr)] gap-3 border p-2.5 text-left ${selected ? "border-sage bg-sageSoft" : "border-[#e4d9c8] bg-white"}`}>
      <span className="flex h-11 w-11 items-center justify-center bg-[#f0eadd] font-mono text-sm font-semibold text-sageDark">{productMarker(item.item_name, 0)}</span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-ink">{item.item_name}</span>
        <span className="block truncate font-mono text-[12px] text-muted">{itemOperationalCode(item, product)}</span>
        <span className="mt-1 block truncate text-[12px] text-muted">{item.category} · {item.current_stock_quantity ?? 0} {item.default_unit || "pcs"}</span>
      </span>
    </button>
  );
}

function PhonePreviewFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[calc(100vh-180px)] bg-[#f0eadd]/50 px-2 py-4">
      <div className="mx-auto min-h-[calc(100vh-220px)] w-full max-w-[390px] overflow-hidden border border-[#d8cdbc] bg-paper shadow-[0_10px_24px_rgba(33,30,25,0.08)]">
        {children}
      </div>
    </div>
  );
}

function MobileWorkerWorkspace() {
  const s = useOSStore();
  const [flow, setFlow] = useState<MobileWorkerFlow>("home");
  const [code, setCode] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [qty, setQty] = useState("1");
  const [rate, setRate] = useState("0");
  const [supplierId, setSupplierId] = useState(s.parties.find((party) => party.party_type === "supplier")?.id || "");
  const [customerName, setCustomerName] = useState("Walk-in customer");
  const [customerPhone, setCustomerPhone] = useState("");
  const [toLocationId, setToLocationId] = useState(s.locations[1]?.id || s.locations[0]?.id || "");
  const [workerId, setWorkerId] = useState(s.parties.find((party) => ["karigar", "tailor", "dyer", "finisher"].includes(String(party.party_type)))?.id || s.parties[0]?.id || "");
  const [workType, setWorkType] = useState("karigar_work");
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [issueSlipId, setIssueSlipId] = useState(s.jobIssueSlips[0]?.id || "");
  const [newItemName, setNewItemName] = useState("");
  const [transferStep, setTransferStep] = useState<MobileTransferStep>("destination");
  const [transferLines, setTransferLines] = useState<MobileTransferLine[]>([]);

  const selectedItem = selectedItemId ? s.itemMasters.find((item) => item.id === selectedItemId) || null : null;
  const selectedProduct = productForItem(s, selectedItem);
  const query = code.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query) return [];
    return s.itemMasters.filter((item) => itemSearchText(item, productForItem(s, item)).includes(query)).slice(0, 12);
  }, [query, s]);

  const selectItem = (item: ItemMaster) => {
    setSelectedItemId(item.id);
    setCode(itemOperationalCode(item, productForItem(s, item)) || item.item_name);
    setStatus("");
  };

  const exactItemMatch = (value: string) => {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return null;
    return s.itemMasters.find((item) => {
      const product = productForItem(s, item);
      return [
        item.id,
        item.item_name,
        item.business_item_code,
        item.barcode,
        item.supplier_item_code,
        product?.id,
        product?.business_product_code,
        product?.barcode_value,
        product?.barcode,
        product ? getProductDisplayCode(product) : null,
      ].some((entry) => String(entry || "").toLowerCase() === normalized);
    }) || null;
  };

  const addTransferItem = (item: ItemMaster) => {
    const product = productForItem(s, item);
    if (!product) {
      setStatus("This item has no linked stock record yet. Complete stock setup from Laptop mode before transfer.");
      return;
    }
    const existing = transferLines.find((line) => line.productId === product.id);
    if (existing) {
      setTransferLines((current) => current.map((line) => line.id === existing.id ? { ...line, quantity: String(Number(line.quantity || 0) + 1) } : line));
      setStatus(`Updated quantity for ${item.item_name}.`);
      return;
    }
    setTransferLines((current) => [...current, {
      id: `mobile-transfer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      itemId: item.id,
      productId: product.id,
      title: item.item_name || product.title,
      itemCode: itemOperationalCode(item, product),
      fromLocationId: product.current_location_id || null,
      quantity: "1",
      unit: item.default_unit || "pcs",
      rate: String(item.last_purchase_rate || item.default_rate || 0),
    }]);
    setSelectedItemId(item.id);
    setCode("");
    setStatus(`Added ${item.item_name}. Source godown was detected from current stock.`);
  };

  const updateTransferLine = (id: string, patch: Partial<MobileTransferLine>) => {
    setTransferLines((current) => current.map((line) => line.id === id ? { ...line, ...patch } : line));
  };

  const removeTransferLine = (id: string) => {
    setTransferLines((current) => current.filter((line) => line.id !== id));
  };

  const createItemFromSearch = () => {
    const name = newItemName.trim() || code.trim();
    if (!name) {
      setStatus("Enter an item name or code first.");
      return;
    }
    const created = s.createItemMaster({
      item_name: name,
      supplier_id: supplierId || null,
      supplier_item_code: code.trim() || null,
      category: "Uncategorised",
      item_type: "Raw",
      inventory_class: "raw",
      default_unit: "pcs",
      current_stock_quantity: 0,
    });
    if (created) {
      setSelectedItemId(created.id);
      setStatus("Item record created. Complete stock setup from Laptop mode before posting operational entries.");
    }
  };

  const ensureProduct = () => {
    if (!selectedItem) {
      setStatus("Scan or select an item first.");
      return null;
    }
    if (!selectedProduct) {
      setStatus("This item has no linked stock record yet. Complete stock setup from Laptop mode before posting this entry.");
      return null;
    }
    return selectedProduct;
  };

  const submitTransfer = async () => {
    if (!toLocationId) {
      setStatus("Choose a destination godown first.");
      setTransferStep("destination");
      return;
    }
    const lines = transferLines.length ? transferLines : selectedItem && selectedProduct ? [{
      id: `mobile-transfer-${selectedItem.id}`,
      itemId: selectedItem.id,
      productId: selectedProduct.id,
      title: selectedItem.item_name,
      itemCode: itemOperationalCode(selectedItem, selectedProduct),
      fromLocationId: selectedProduct.current_location_id || null,
      quantity: qty,
      unit: selectedItem.default_unit || "pcs",
      rate: String(selectedItem.last_purchase_rate || selectedItem.default_rate || 0),
    }] : [];
    const validLines = lines.filter((line) => line.productId && Number(line.quantity) > 0);
    if (!validLines.length) {
      setStatus("Add at least one item before posting the transfer.");
      setTransferStep("items");
      return;
    }
    setSaving(true);
    try {
      for (const line of validLines) {
        await s.submitOperationalForm("godown_transfer" as OperationalFormKey, {
          item_code: line.itemCode || line.productId,
          from_location_id: line.fromLocationId || null,
          to_location_id: toLocationId,
          quantity: Number(line.quantity || 1),
          reason: "Mobile godown transfer",
        });
      }
      setStatus(`Godown transfer posted for ${validLines.length} item${validLines.length === 1 ? "" : "s"}.`);
      setTransferLines([]);
      setSelectedItemId(null);
      setCode("");
      setTransferStep("done");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post transfer.");
    } finally {
      setSaving(false);
    }
  };

  const submitPurchase = async () => {
    const product = ensureProduct();
    if (!product || !supplierId) return;
    setSaving(true);
    try {
      await s.submitOperationalForm("purchase_entry" as OperationalFormKey, {
        supplier_id: supplierId,
        invoice_number: `MOB-${Date.now()}`,
        invoice_date: new Date().toISOString().slice(0, 10),
        lines: [{
          raw_description: selectedItem?.item_name || product.title,
          category: selectedItem?.category || product.category || "Item",
          product_id: product.id,
          item_master_id: selectedItem?.id || null,
          internal_code: itemOperationalCode(selectedItem!, product),
          supplier_item_code: selectedItem?.supplier_item_code || null,
          supplier_item_description: selectedItem?.supplier_item_description || selectedItem?.item_name || null,
          quantity: Number(qty || 1),
          unit: selectedItem?.default_unit || "pcs",
          rate: Number(rate || selectedItem?.last_purchase_rate || 0),
          gst_rate: Number(getItemGstRate(selectedItem) || 0),
          location_id: product.current_location_id || s.locations[0]?.id || null,
        }],
        notes: "Posted from mobile Purchase Entry.",
      });
      setStatus("Purchase entry posted.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post purchase entry.");
    } finally {
      setSaving(false);
    }
  };

  const submitJobIssue = async () => {
    const product = ensureProduct();
    if (!product || !workerId || !dueDate) return;
    setSaving(true);
    try {
      await s.submitOperationalForm("job_issue" as OperationalFormKey, {
        party_id: workerId,
        stage: "karigar_work",
        work_type: workType,
        expected_return_date: dueDate,
        instructions: "Mobile job issue.",
        lines: [{ item_code: itemOperationalCode(selectedItem!, product), quantity: Number(qty || 1), unit: selectedItem?.default_unit || "pcs", rate: Number(rate || 0) }],
      });
      setStatus("Job issue posted.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post job issue.");
    } finally {
      setSaving(false);
    }
  };

  const submitJobReceive = async () => {
    if (!issueSlipId) {
      setStatus("Select an issue slip first.");
      return;
    }
    setSaving(true);
    try {
      await s.submitOperationalForm("job_receive" as OperationalFormKey, {
        issue_slip_id: issueSlipId,
        output_title: selectedItem?.item_name || "Received item",
        output_category: selectedItem?.category || "Production",
        received_location_id: s.locations[0]?.id || "",
        quantity_received: Number(qty || 1),
        quantity_rejected: 0,
        karigar_quoted_rate: Number(rate || 0),
        owner_agreed_rate: Number(rate || 0),
        quality_status: "received",
        notes: "Received from mobile Worker OS.",
      });
      setStatus("Job receive posted.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post job receive.");
    } finally {
      setSaving(false);
    }
  };

  const submitSale = async () => {
    const product = ensureProduct();
    if (!product) return;
    setSaving(true);
    try {
      await s.submitOperationalForm("sales_invoice" as OperationalFormKey, {
        customer_name: customerName || "Walk-in customer",
        customer_phone: customerPhone,
        sale_channel: "retail",
        lines: [{ product_id: product.id, quantity: Number(qty || 1), rate: Number(rate || selectedItem?.sale_rate || selectedItem?.retail_rate || 0), discount: 0, gst_rate: Number(getItemGstRate(selectedItem) || 0) }],
        payment_amount: Number(qty || 1) * Number(rate || selectedItem?.sale_rate || selectedItem?.retail_rate || 0),
        payment_mode: "cash",
        notes: "Posted from mobile Sales Invoice.",
      });
      setStatus("Sales invoice posted.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post sales invoice.");
    } finally {
      setSaving(false);
    }
  };

  const submitPurchaseReturn = async () => {
    const product = ensureProduct();
    if (!product) return;
    const purchaseLine = s.purchaseLines.find((line) => line.product_id === product.id || line.mapped_product_passport_id === product.id);
    if (!purchaseLine) {
      setStatus("This item has no linked purchase entry yet. Open Purchase Entry from Laptop mode before posting a purchase return.");
      return;
    }
    setSaving(true);
    try {
      await s.submitOperationalForm("purchase_return" as OperationalFormKey, {
        purchase_id: purchaseLine.purchase_entry_id,
        purchase_entry_id: purchaseLine.purchase_entry_id,
        item_code: itemOperationalCode(selectedItem!, product),
        quantity: Number(qty || 1),
        reason: "Mobile purchase return",
      });
      setStatus("Purchase return posted.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post purchase return.");
    } finally {
      setSaving(false);
    }
  };

  const submitSalesReturn = async () => {
    const product = ensureProduct();
    if (!product) return;
    const saleLine = s.saleLines.find((line) => line.product_id === product.id);
    if (!saleLine) {
      setStatus("This item has no linked sale yet. Open Sales Invoice before posting a sales return.");
      return;
    }
    setSaving(true);
    try {
      await s.submitOperationalForm("sales_return" as OperationalFormKey, {
        sale_id: saleLine.sale_entry_id,
        product_id: product.id,
        reason: "Mobile sales return",
        condition: "returned",
        refund_amount: Number(rate || saleLine.selling_price || 0) * Number(qty || 1),
      });
      setStatus("Sales return posted.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not post sales return.");
    } finally {
      setSaving(false);
    }
  };

  const runPhoneScan = () => {
    const exact = exactItemMatch(code);
    if (flow === "godown_transfer" && exact) {
      addTransferItem(exact);
      return;
    }
    if (exact) {
      selectItem(exact);
      setFlow("item_details");
      return;
    }
    setFlow("item_search");
    setStatus(code.trim() ? "Select a matching item below." : "Scan a barcode or enter an item code.");
  };

  const openPhoneFlow = (target: MobileDockFlow) => {
    setFlow(target);
    setStatus("");
    if (target === "godown_transfer" && transferStep === "done") setTransferStep("destination");
  };

  const draftFlows = new Set<MobileDockFlow>();
  if (transferLines.length) draftFlows.add("godown_transfer");
  if (selectedItemId && isMobileDockFlow(flow) && flow !== "godown_transfer") draftFlows.add(flow);

  const phoneChrome = (children: React.ReactNode) => (
    <PhoneWorkerChrome
      activeFlow={flow}
      code={code}
      onCodeChange={setCode}
      onScan={runPhoneScan}
      onOpenFlow={openPhoneFlow}
      draftFlows={draftFlows}
    >
      {children}
    </PhoneWorkerChrome>
  );

  if (flow === "home") {
    return phoneChrome(
      <div className="grid gap-3">
        {status && <p className="border border-[#e4d9c8] bg-white px-3 py-2 text-sm font-semibold text-sageDark">{status}</p>}
        <div className="border border-dashed border-[#d8cdbc] bg-card p-4 text-center">
          <p className="text-sm font-semibold text-ink">Scan an item or open a form.</p>
          <p className="mt-1 text-xs font-medium text-muted">Use the bottom form dock for Purchase, Production, Transfer, and Sales work.</p>
        </div>
        {selectedItem && (
          <MobileItemCard item={selectedItem} product={selectedProduct} selected onClick={() => setFlow("item_details")} />
        )}
      </div>,
    );
  }

  if (flow === "item_search" || flow === "item_details") {
    return phoneChrome(
      <MobileShell title={flow === "item_details" ? "Scan Result" : "Scan Matches"}>
        {status && <p className="border border-[#e4d9c8] bg-white px-3 py-2 text-sm font-semibold text-sageDark">{status}</p>}
        {query && matches.length > 0 && (
          <div className="grid gap-1.5">
            {matches.map((item) => <MobileItemCard key={item.id} item={item} product={productForItem(s, item)} selected={selectedItemId === item.id} onClick={() => { selectItem(item); setFlow("item_details"); }} />)}
          </div>
        )}
        {query && !matches.length && (
          <div className="grid gap-2 border border-[#e4d9c8] bg-white p-3">
            <p className="text-sm font-semibold text-ink">No matching item found.</p>
            <MobileInput value={newItemName} onChange={(event) => setNewItemName(event.target.value)} placeholder="Create item name..." />
            <div className="grid grid-cols-2 gap-2">
              <MobileSecondaryButton type="button" onClick={createItemFromSearch}>Create Item</MobileSecondaryButton>
              <MobileSecondaryButton type="button" onClick={() => setStatus("Skipped for draft. Link or create an item before posting.")}>Skip for Draft</MobileSecondaryButton>
            </div>
          </div>
        )}
        {selectedItem && (
          <div className="mt-3 grid gap-2 border border-[#e4d9c8] bg-white p-3">
            <p className="text-base font-semibold text-ink">{selectedItem.item_name}</p>
            <p className="font-mono text-xs text-muted">{itemOperationalCode(selectedItem, selectedProduct)}</p>
            <div className="grid grid-cols-2 gap-2 text-sm text-muted">
              <span>{selectedItem.category}</span>
              <span>{selectedItem.current_stock_quantity ?? 0} {selectedItem.default_unit || "pcs"}</span>
              <span>{selectedItem.colour || "Colour not set"}</span>
              <span>{selectedItem.fabric || "Material not set"}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <MobileSecondaryButton type="button" onClick={() => window.open(`/print/barcode/${selectedProduct?.id || selectedItem.id}`, "_blank", "noopener,noreferrer")}>Print label</MobileSecondaryButton>
              <MobileSecondaryButton type="button" onClick={() => setFlow("godown_transfer")}>Transfer</MobileSecondaryButton>
              <MobileSecondaryButton type="button" onClick={() => setFlow("job_issue")}>Job issue</MobileSecondaryButton>
              <MobileSecondaryButton type="button" onClick={() => setFlow("job_receive")}>Receive</MobileSecondaryButton>
              <MobileSecondaryButton type="button" onClick={() => setFlow("sales_invoice")}>Sale</MobileSecondaryButton>
            </div>
          </div>
        )}
      </MobileShell>
    );
  }

  const commonForm = (
    <>
      {selectedItem ? (
        <MobileItemCard item={selectedItem} product={selectedProduct} selected onClick={() => setFlow("item_details")} />
      ) : (
        <p className="border border-dashed border-[#d8cdbc] bg-white p-3 text-sm font-medium text-muted">Scan an item above to prefill this form.</p>
      )}
      {status && <p className="border border-[#e4d9c8] bg-white px-3 py-2 text-sm font-semibold text-sageDark">{status}</p>}
      <MobileField label="Quantity"><MobileInput type="number" value={qty} onChange={(event) => setQty(event.target.value)} /></MobileField>
    </>
  );

  if (flow === "godown_transfer") {
    const destination = s.locations.find((location) => location.id === toLocationId)?.name || "Destination";
    return phoneChrome(
      <MobileShell title="Godown Transfer">
        <div className="grid gap-3 pb-16">
          <MobileStepHeader steps={["Destination", "Scan items", "Review"]} active={transferStep === "destination" ? 0 : transferStep === "items" ? 1 : 2} />
          {status && <p className="border border-[#e4d9c8] bg-white px-3 py-2 text-sm font-semibold text-sageDark">{status}</p>}

          {transferStep === "destination" && (
            <div className="grid gap-3">
              <MobileField label="Destination godown"><MobileSelect value={toLocationId} onChange={(event) => setToLocationId(event.target.value)}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</MobileSelect></MobileField>
              <p className="text-sm font-medium text-muted">Source godown is detected per scanned item from current stock.</p>
            </div>
          )}

          {transferStep === "items" && (
            <div className="grid gap-3">
              <p className="border border-dashed border-[#d8cdbc] bg-white p-3 text-sm font-medium text-muted">Scan items from the top scanner to append them to this transfer.</p>
              <div className="grid gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Transfer list</p>
                {transferLines.length ? transferLines.map((line) => {
                  const sourceName = s.locations.find((location) => location.id === line.fromLocationId)?.name || "Source unknown";
                  return (
                    <div key={line.id} className="grid gap-2 border border-[#e4d9c8] bg-white p-3">
                      <div>
                        <p className="text-sm font-semibold text-ink">{line.title}</p>
                        <p className="font-mono text-xs text-muted">{line.itemCode}</p>
                        <p className="mt-1 text-xs font-medium text-muted">{sourceName} → {destination}</p>
                      </div>
                      <div className="grid grid-cols-[minmax(0,1fr)_72px_auto] items-end gap-2">
                        <MobileField label="Qty"><MobileInput type="number" value={line.quantity} onChange={(event) => updateTransferLine(line.id, { quantity: event.target.value })} /></MobileField>
                        <p className="pb-3 text-sm font-semibold text-muted">{line.unit}</p>
                        <MobileSecondaryButton type="button" onClick={() => removeTransferLine(line.id)}>Remove</MobileSecondaryButton>
                      </div>
                    </div>
                  );
                }) : <p className="border border-dashed border-[#d8cdbc] bg-white p-3 text-sm font-medium text-muted">Scan or select items to build the transfer.</p>}
              </div>
            </div>
          )}

          {(transferStep === "review" || transferStep === "done") && (
            <div className="grid gap-2">
              {transferLines.length ? transferLines.map((line) => {
                const sourceName = s.locations.find((location) => location.id === line.fromLocationId)?.name || "Source unknown";
                return (
                  <div key={line.id} className="border border-[#e4d9c8] bg-white p-3">
                    <p className="text-sm font-semibold text-ink">{line.title}</p>
                    <p className="font-mono text-xs text-muted">{line.itemCode}</p>
                    <p className="mt-1 text-sm font-medium text-muted">{sourceName} → {destination}</p>
                    <p className="mt-1 text-sm font-semibold text-sageDark">{line.quantity} {line.unit}</p>
                  </div>
                );
              }) : <p className="border border-[#e4d9c8] bg-white p-3 text-sm font-semibold text-sageDark">Transfer posted. Scan another item when ready.</p>}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 border-t border-[#e4d9c8] bg-paper pt-3">
            {transferStep === "destination" ? (
              <MobileSecondaryButton type="button" onClick={() => setFlow("item_search")}>Scan Item</MobileSecondaryButton>
            ) : (
              <MobileSecondaryButton type="button" onClick={() => setTransferStep(transferStep === "items" ? "destination" : "items")}>{transferStep === "done" ? "Scan Another" : "Back"}</MobileSecondaryButton>
            )}
            {transferStep === "destination" && <MobilePrimaryButton type="button" onClick={() => setTransferStep("items")} disabled={!toLocationId}>Next</MobilePrimaryButton>}
            {transferStep === "items" && <MobilePrimaryButton type="button" onClick={() => transferLines.length ? setTransferStep("review") : setStatus("Add at least one item before review.")}>Review</MobilePrimaryButton>}
            {transferStep === "review" && <MobilePrimaryButton type="button" disabled={saving} onClick={submitTransfer}>{saving ? "Posting..." : "Submit"}</MobilePrimaryButton>}
            {transferStep === "done" && <MobilePrimaryButton type="button" onClick={() => { setStatus(""); setTransferStep("items"); }}>New Transfer</MobilePrimaryButton>}
          </div>
        </div>
      </MobileShell>
    );
  }

  if (flow === "purchase_entry") {
    return phoneChrome(
      <MobileShell title="Purchase Entry">
        <div className="grid gap-3">
          <MobileField label="Supplier"><MobileSelect value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>{s.parties.filter((party) => party.party_type === "supplier").map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</MobileSelect></MobileField>
          {commonForm}
          <MobileField label="Rate"><MobileInput type="number" value={rate} onChange={(event) => setRate(event.target.value)} /></MobileField>
          <p className="text-xs font-medium text-muted">Attach invoice remains inside the desktop Purchase Entry form. Mobile posts only linked item lines.</p>
          <MobilePrimaryButton type="button" disabled={saving} onClick={submitPurchase}>{saving ? "Posting..." : "Post Purchase Entry"}</MobilePrimaryButton>
        </div>
      </MobileShell>
    );
  }

  if (flow === "purchase_return") {
    const purchaseLine = selectedProduct ? s.purchaseLines.find((line) => line.product_id === selectedProduct.id || line.mapped_product_passport_id === selectedProduct.id) : null;
    return phoneChrome(
      <MobileShell title="Purchase Return">
        <div className="grid gap-3">
          {commonForm}
          <p className="text-xs font-medium text-muted">{purchaseLine ? `Linked purchase: ${purchaseLine.purchase_entry_id}` : "Scan an item with purchase history to post a return."}</p>
          <MobilePrimaryButton type="button" disabled={saving || !purchaseLine} onClick={submitPurchaseReturn}>{saving ? "Posting..." : "Post Purchase Return"}</MobilePrimaryButton>
        </div>
      </MobileShell>
    );
  }

  if (flow === "job_issue") {
    return phoneChrome(
      <MobileShell title="Job Issue">
        <div className="grid gap-3">
          {commonForm}
          <MobileField label="Worker"><MobileSelect value={workerId} onChange={(event) => setWorkerId(event.target.value)}>{s.parties.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</MobileSelect></MobileField>
          <MobileField label="Work type"><MobileSelect value={workType} onChange={(event) => setWorkType(event.target.value)}><option value="karigar_work">Karigar Work</option><option value="stitching">Stitching</option><option value="dyeing">Dyeing</option><option value="finishing">Finishing</option><option value="correction">Correction</option></MobileSelect></MobileField>
          <MobileField label="Expected return"><MobileInput type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></MobileField>
          <MobilePrimaryButton type="button" disabled={saving} onClick={submitJobIssue}>{saving ? "Posting..." : "Create Job Issue"}</MobilePrimaryButton>
        </div>
      </MobileShell>
    );
  }

  if (flow === "job_receive") {
    return phoneChrome(
      <MobileShell title="Job Receive">
        <div className="grid gap-3">
          <MobileField label="Issue slip"><MobileSelect value={issueSlipId} onChange={(event) => setIssueSlipId(event.target.value)}>{s.jobIssueSlips.map((slip) => <option key={slip.id} value={slip.id}>{slip.slip_number}</option>)}</MobileSelect></MobileField>
          {commonForm}
          <MobileField label="Quoted / agreed rate"><MobileInput type="number" value={rate} onChange={(event) => setRate(event.target.value)} /></MobileField>
          <MobilePrimaryButton type="button" disabled={saving} onClick={submitJobReceive}>{saving ? "Posting..." : "Confirm Receipt"}</MobilePrimaryButton>
        </div>
      </MobileShell>
    );
  }

  if (flow === "sales_return") {
    const saleLine = selectedProduct ? s.saleLines.find((line) => line.product_id === selectedProduct.id) : null;
    return phoneChrome(
      <MobileShell title="Sales Return">
        <div className="grid gap-3">
          {commonForm}
          <p className="text-xs font-medium text-muted">{saleLine ? `Linked sale: ${saleLine.sale_entry_id}` : "Scan a sold item to post a sales return."}</p>
          <MobilePrimaryButton type="button" disabled={saving || !saleLine} onClick={submitSalesReturn}>{saving ? "Posting..." : "Post Sales Return"}</MobilePrimaryButton>
        </div>
      </MobileShell>
    );
  }

  return phoneChrome(
    <MobileShell title="Sales Invoice">
      <div className="grid gap-3">
        <MobileField label="Customer name"><MobileInput value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></MobileField>
        <MobileField label="Customer phone"><MobileInput value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} /></MobileField>
        {commonForm}
        <MobileField label="Sale rate"><MobileInput type="number" value={rate} onChange={(event) => setRate(event.target.value)} /></MobileField>
        <MobilePrimaryButton type="button" disabled={saving} onClick={submitSale}>{saving ? "Posting..." : "Post Sales Invoice"}</MobilePrimaryButton>
      </div>
    </MobileShell>
  );
}

export function MyWorkWorkspace() {
  const store = useOSStore();
  const { mode } = useWorkerFormMode();
  const [activeMenu, setActiveMenu] = useState<WorkerFormCategory>("purchase");
  const [hoverMenu, setHoverMenu] = useState<WorkerFormCategory | null>(null);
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

  if (mode === "phone") return <PhonePreviewFrame><MobileWorkerWorkspace /></PhonePreviewFrame>;

  return (
    <div className="grid gap-2">
      <div className="relative border-b border-[#e4d9c8]" onMouseLeave={() => setHoverMenu(null)}>
        <nav className="flex w-full items-stretch" aria-label="Worker modules">
          {groupedForms.map((group) => {
            const isActive = activeMenu === group.category;
            const isOpen = hoverMenu === group.category;
            return (
              <div key={group.category} className="relative" onMouseEnter={() => setHoverMenu(group.category)}>
                <button
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={isOpen}
                  onClick={() => { setActiveMenu(group.category); setHoverMenu((current) => (current === group.category ? null : group.category)); }}
                  className={`relative inline-flex h-9 items-center px-3.5 text-[13px] transition ${isActive ? "bg-[#fbf8f1] font-semibold text-ink" : "font-medium text-muted hover:text-ink"}`}
                >
                  {group.label}
                  {isActive && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#17452f]" />}
                </button>
                {isOpen && (
                  <div className={satva.menu}>
                    {group.forms.map((form) => {
                      const selected = activeTabId === `form:${form.form_key}`;
                      return (
                        <button
                          key={form.form_key}
                          type="button"
                          onClick={() => { openForm(form.form_key as WorkerFormKey); setHoverMenu(null); }}
                          className={selected ? satva.menuItemActive : satva.menuItem}
                        >
                          {form.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      <section className="overflow-hidden border border-[#e4d9c8] bg-[#f4eee2]">
        {openTabs.length > 0 ? (
          <div className={satva.docTabBar}>
            {openTabs.map((tab) => (
              <div key={tab.id} className={activeTabId === tab.id ? satva.docTabActive : satva.docTabInactive}>
                <button type="button" onClick={() => activateTab(tab)} className="max-w-[150px] truncate px-1">
                  {tabLabel(tab)}
                </button>
                <button type="button" onClick={() => closeTab(tab.id)} className="p-0.5 text-[#aca397] hover:text-ink" aria-label={`Close ${tabLabel(tab)}`}>
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <div className="p-2">
          {openTabs.length ? openTabs.map((tab) => (
            <div key={tab.id} className={tab.id === activeTabId ? "block" : "hidden"}>
              <WorkspaceTabContent tab={tab} onOpenForm={openForm} />
            </div>
          )) : (
            <div className="border border-dashed border-[#e4d9c8] bg-[#fbf8f1] p-6 text-center">
              <p className="text-[13px] font-semibold text-ink">Open a form to begin</p>
              <p className="mt-1 text-[12px] font-medium text-muted">Purchase, Production, and Sales forms are available above.</p>
            </div>
          )}
        </div>
      </section>

    </div>
  );
}
