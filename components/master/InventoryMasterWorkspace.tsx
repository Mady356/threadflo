"use client";

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, ChevronDown, FileText, FileUp, Link2, PenLine, Plus, RotateCcw, Save, Search, X } from "lucide-react";
import { SheetField, sheetInputClass, sheetSelectClass } from "@/components/os/IndustrySheet";
import { BulkActionBar, PassportSelectionToolbar, PassportSelectButton } from "@/components/os/BulkActionBar";
import { InventoryBulkTransferDrawer } from "@/components/inventory/InventoryBulkTransferDrawer";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { StatusBadge } from "@/components/os/StatusBadge";
import { CreateIssueSlipDrawer } from "@/components/production/CreateIssueSlipDrawer";
import { getBulkActionsForSelectedPassports } from "@/lib/bulk-actions";
import { generateBusinessProductCode, getCategoryMasterCode, getNextPieceSerial, getSupplierMasterCode } from "@/lib/business-product-codes";
import { extractInvoiceFields, extractProductPhotoFields, getOCRStatus, type OCRStatusResult } from "@/lib/os-ai";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { getProductLabelCodes } from "@/lib/product-labels";
import { searchProductPassports, type ProductPassportSearchData } from "@/lib/product-search";
import type { MediaPurpose, ProductMedia } from "@/lib/os-types";

type IntakeMode = "photo" | "manual" | null;
type ItemTypeValue = "fabric_raw_material" | "component" | "finished_good" | "sample";
type PhotoDraft = { file: File; dataUrl: string; name: string; mediaType: ProductMedia["media_type"] };
type InvoiceLineMode = "link_selected" | "link_existing" | "create_new" | "needs_review" | "ignored";
type InvoiceLineDraft = {
  id: string;
  description: string;
  supplierItemCode: string;
  quantity: string;
  unit: string;
  rate: string;
  gst_rate: string;
  hsn_code: string;
  total: string;
  mode: InvoiceLineMode;
  existingProductId: string;
  newName: string;
  itemType: ItemTypeValue;
  category: string;
  locationId: string;
  allocations: Record<string, string>;
};
type InvoiceLineAllocationDraft = {
  product_id?: string | null;
  product_version_id?: string | null;
  create_new?: boolean;
  name?: string | null;
  item_type?: ItemTypeValue;
  category?: string | null;
  location_id?: string | null;
  quantity: number;
  unit: string;
};

const RECENT_KEY = "satvaseekr-inventory-master-recent";
const itemTypeOptions: Array<{ value: ItemTypeValue; label: string; unit: string }> = [
  { value: "fabric_raw_material", label: "Fabric / Raw Material", unit: "mtr" },
  { value: "component", label: "Component", unit: "pcs" },
  { value: "finished_good", label: "Finished Good", unit: "pcs" },
  { value: "sample", label: "Sample", unit: "pcs" },
];

const defaultForm = (locationId: string, supplierId: string, mode: IntakeMode) => ({
  title: "",
  itemType: (mode === "photo" ? "fabric_raw_material" : "fabric_raw_material") as ItemTypeValue,
  category: mode === "photo" ? "fabric" : "saree",
  quantity: "",
  unit: mode === "photo" ? "mtr" : "pcs",
  locationId,
  supplierId,
  supplierItemCode: "",
  designerCode: "",
  designNumber: "",
  pieceSerial: "",
  color: "",
  notes: "",
});

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): ProductMedia["media_type"] => (file.type.startsWith("image/") ? "image" : "document");

function loadRecentIds() {
  if (typeof window === "undefined") return [] as string[];
  try {
    return JSON.parse(sessionStorage.getItem(RECENT_KEY) || "[]") as string[];
  } catch {
    return [];
  }
}

function saveRecentIds(ids: string[]) {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, 12)));
}

export function InventoryMasterWorkspace() {
  const s = useOSStore();
  const router = useRouter();
  const photoInputRef = useRef<HTMLInputElement>(null);
  const manualPhotoInputRef = useRef<HTMLInputElement>(null);
  const suppliers = s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));
  const defaultSupplier = suppliers[0]?.id || "";
  const defaultLocation = s.locations[0]?.id || "";

  const [intakeMode, setIntakeMode] = useState<IntakeMode>(null);
  const [productPhoto, setProductPhoto] = useState<PhotoDraft | null>(null);
  const [form, setForm] = useState(() => defaultForm(defaultLocation, defaultSupplier, null));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<OCRStatusResult | null>(null);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [passportQuery, setPassportQuery] = useState("");
  const [passportTypeFilter, setPassportTypeFilter] = useState("all");
  const [passportLocationFilter, setPassportLocationFilter] = useState("all");
  const [invoiceDrawerOpen, setInvoiceDrawerOpen] = useState(false);
  const [returnDrawerOpen, setReturnDrawerOpen] = useState(false);
  const [issueDrawerOpen, setIssueDrawerOpen] = useState(false);
  const [transferDrawerOpen, setTransferDrawerOpen] = useState(false);
  const [productActionMenuOpen, setProductActionMenuOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const formOpen = intakeMode !== null;
  const selectedSupplier = suppliers.find((party) => party.id === form.supplierId) || null;
  const supplierCodePreview = getSupplierMasterCode(selectedSupplier);
  const categoryCodePreview = getCategoryMasterCode(form.category, form.itemType);
  const pieceSerialPreview = form.pieceSerial || getNextPieceSerial({
    supplierCode: supplierCodePreview,
    designerCode: form.designerCode,
    categoryCode: categoryCodePreview,
    designNumber: form.designNumber,
    existingProductCodes: s.products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
  });
  const businessCodePreview = generateBusinessProductCode({
    supplierCode: supplierCodePreview,
    designerCode: form.designerCode,
    categoryCode: categoryCodePreview,
    designNumber: form.designNumber,
    pieceSerial: pieceSerialPreview,
    existingProductCodes: s.products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
  });

  useEffect(() => {
    setRecentIds(loadRecentIds());
    getOCRStatus(s.businessGroup.id).then(setOcrStatus).catch(() => setOcrStatus({ configured: false, provider: "none" }));
  }, [s.businessGroup.id]);

  const savedItems = useMemo(() => {
    return [...s.products]
      .sort((a, b) => {
        const recentA = recentIds.indexOf(a.id);
        const recentB = recentIds.indexOf(b.id);
        if (recentA !== -1 || recentB !== -1) return (recentA === -1 ? 999 : recentA) - (recentB === -1 ? 999 : recentB);
        return new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime();
      })
      .map((product) => {
        const version = s.getCurrentProductVersion(product!.id);
        const unit = s.inventoryUnits.find((row) => row.product_id === product!.id);
        const media = s.media.find((row) => row.product_id === product!.id && row.purpose === "product_photo")
          || s.media.find((row) => row.product_id === product!.id);
        const location = s.locations.find((row) => row.id === (version?.location || product!.current_location_id));
        const docs = version ? s.getSupplierDocumentsForVersion(version.id) : null;
        const invoiceStatus = docs?.invoices[0]?.purchase.status;
        const documentStatus = invoiceStatus
          ? invoiceStatus === "pending_review" ? "Needs Review" : invoiceStatus === "confirmed" ? "Confirmed" : "Invoice Linked"
          : "Invoice Pending";
        const returnsStatus = docs?.returns.length ? "Return Recorded" : "No Returns";
        return { product: product!, version, unit, media, location, documentStatus, returnsStatus };
      });
  }, [recentIds, s.products, s.productVersions, s.inventoryUnits, s.media, s.locations, s.purchases, s.purchaseLines, s.purchaseReturns, s.purchaseLineAllocations]);
  const searchData = useMemo<ProductPassportSearchData>(() => ({
    productVersions: s.productVersions,
    parties: s.parties,
    locations: s.locations,
    purchases: s.purchases,
    purchaseLines: s.purchaseLines,
    purchaseLineAllocations: s.purchaseLineAllocations,
    supplierDocuments: s.supplierDocuments,
    inventoryUnits: s.inventoryUnits,
    movements: s.movements,
    jobs: s.jobs,
    qcRecords: s.qcRecords,
    jobIssueSlips: s.jobIssueSlips,
    jobIssueLineItems: s.jobIssueLineItems,
    saleEntries: s.saleEntries,
    saleLines: s.saleLines,
    interactions: s.interactions,
    customerPassports: s.customerPassports,
    customerPreferences: s.customerPreferences,
    visualFingerprints: s.visualFingerprints,
    visualAttributes: s.visualAttributes,
    visualComponents: s.visualComponents,
    media: s.media,
  }), [s]);
  const purchaseSearchIds = useMemo(() => new Set(searchProductPassports(s.products, passportQuery, {}, "purchase", searchData).map((result) => result.product.id)), [passportQuery, s.products, searchData]);
  const visibleSavedItems = useMemo(() => {
    const q = passportQuery.trim().toLowerCase();
    return savedItems.filter(({ product, location }) => {
      const matchesQuery = !q || purchaseSearchIds.has(product.id);
      const matchesType = passportTypeFilter === "all" || product.product_type === passportTypeFilter || product.category === passportTypeFilter;
      const matchesLocation = passportLocationFilter === "all" || location?.id === passportLocationFilter || location?.name === passportLocationFilter;
      return matchesQuery && matchesType && matchesLocation;
    });
  }, [passportLocationFilter, passportQuery, passportTypeFilter, purchaseSearchIds, savedItems]);
  const selectedSavedItems = useMemo(() => selectedIds
    .map((productId) => savedItems.find((item) => item.product.id === productId))
    .filter(Boolean), [savedItems, selectedIds]);
  const purchaseBulkContext = useMemo(() => getBulkActionsForSelectedPassports({
    moduleContext: "purchase",
    userRole: s.activeUser.role,
    selectedPassports: selectedSavedItems.map((item) => {
      const activeJob = s.jobs.find((job) => job.product_id === item!.product.id && !["completed", "cancelled", "returned"].includes(job.status));
      return {
        product: item!.product,
        currentVersion: item!.version,
        inventoryUnit: item!.unit,
        activeJob: activeJob || null,
      };
    }),
  }), [s.activeUser.role, s.jobs, selectedSavedItems]);
  const createJobIssueAction = purchaseBulkContext.primaryActions.find((action) => action.id === "create_job_issue");
  const toggleSelected = (productId: string) => {
    setSelectionMode(true);
    setSelectedIds((current) => current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]);
  };
  const clearSelection = () => {
    setSelectedIds([]);
    setSelectionMode(false);
  };
  const toggleSelectionMode = () => {
    setSelectionMode((current) => {
      if (current) setSelectedIds([]);
      return !current;
    });
  };
  const selectAllVisible = () => {
    setSelectionMode(true);
    setSelectedIds(visibleSavedItems.map((item) => item.product.id));
  };

  const openManual = () => {
    setProductActionMenuOpen(false);
    setProductPhoto(null);
    setForm(defaultForm(defaultLocation, defaultSupplier, "manual"));
    setErrors({});
    setStatus("");
    setIntakeMode("manual");
  };

  const openPhotoPicker = () => photoInputRef.current?.click();
  const openPhotoProductFlow = () => {
    setProductActionMenuOpen(false);
    openPhotoPicker();
  };
  const openInvoiceFlow = () => {
    setProductActionMenuOpen(false);
    setInvoiceDrawerOpen(true);
  };

  const handlePrimaryPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    const draft = { file, dataUrl, name: file.name, mediaType: mediaTypeFor(file) };
    setProductPhoto(draft);
    setForm({
      ...defaultForm(defaultLocation, defaultSupplier, "photo"),
      title: file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "),
    });
    setErrors({});
    setStatus("");
    setIntakeMode("photo");
    if (ocrStatus?.configured) {
      const result = await extractProductPhotoFields(`photo-${Date.now()}`, dataUrl, file.name, {
        businessGroupId: s.businessGroup.id,
        actorUserId: s.activeUser.id,
        fileName: file.name,
        mimeType: file.type,
        fileSize: file.size,
        file,
      });
      if (result.status === "extracted" && result.product_attributes) {
        const attrs = result.product_attributes;
        setForm((current) => ({
          ...current,
          title: String(attrs.suggested_title || attrs.item_type || attrs.category || current.title),
          category: String(attrs.category || current.category),
          color: String(attrs.color || current.color),
          notes: [attrs.suggested_notes, attrs.visible_text].filter(Boolean).map(String).join(" · "),
        }));
      }
    }
  };

  const handleOptionalPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    setProductPhoto({ file, dataUrl, name: file.name, mediaType: mediaTypeFor(file) });
  };

  const closeForm = () => {
    setIntakeMode(null);
    setProductPhoto(null);
    setErrors({});
    setStatus("");
    setForm(defaultForm(defaultLocation, defaultSupplier, null));
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (!form.title.trim()) next.title = "Item name is required.";
    if (!form.itemType) next.itemType = "Item type is required.";
    if (!form.category.trim()) next.category = "Category is required.";
    if (!form.quantity.trim() || Number(form.quantity) <= 0) next.quantity = "Quantity is required.";
    if (!form.unit.trim()) next.unit = "Unit is required.";
    if (!form.locationId) next.locationId = "Location is required.";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const saveItem = async () => {
    if (!validate()) return;
    setSaving(true);
    setStatus("Saving item...");
    try {
      let storedMediaUrl: string | null = productPhoto?.dataUrl || null;
      if (productPhoto) {
        const formData = new FormData();
        formData.append("file", productPhoto.file);
        const response = await fetch("/api/uploads", { method: "POST", body: formData });
        if (response.ok) {
          const saved = await response.json() as { url?: string };
          storedMediaUrl = saved.url || productPhoto.dataUrl;
        }
      }
      const result = await s.createInwardProduct({
        title: form.title.trim(),
        category: form.category,
        product_type: form.category,
        item_type: form.itemType,
        price: 0,
        quantity: Number(form.quantity),
        unit: form.unit,
        supplier_id: form.supplierId || undefined,
        supplier_item_code: form.supplierItemCode || null,
        supplier_item_description: form.title.trim() || null,
        designer_code: form.designerCode || null,
        design_number: form.designNumber || null,
        piece_serial: form.pieceSerial || null,
        location_id: form.locationId,
        color_note: form.color || "—",
        notes: form.notes || undefined,
        media_url: storedMediaUrl,
        ocr_media_url: productPhoto?.dataUrl || null,
        media_type: productPhoto?.mediaType,
        media_purpose: "product_photo" as MediaPurpose,
        file_name: productPhoto?.name || null,
        mime_type: productPhoto?.file.type || null,
        run_ocr: Boolean(ocrStatus?.configured && productPhoto && intakeMode === "photo"),
      });
      if (!result) {
        setStatus("Could not save item.");
        return;
      }
      const nextRecent = [result.productId, ...recentIds.filter((id) => id !== result.productId)];
      setRecentIds(nextRecent);
      saveRecentIds(nextRecent);
      setStatus(`Saved · ${result.internalCode}`);
      closeForm();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save item.");
    } finally {
      setSaving(false);
    }
  };

  const onItemTypeChange = (itemType: ItemTypeValue) => {
    const option = itemTypeOptions.find((row) => row.value === itemType);
    setForm((current) => ({
      ...current,
      itemType,
      unit: option?.unit || current.unit,
      category: itemType === "fabric_raw_material" ? "fabric" : current.category,
    }));
  };

  return (
    <div className="space-y-5">
      <input ref={photoInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePrimaryPhoto} />
      <input ref={manualPhotoInputRef} type="file" accept="image/*" className="hidden" onChange={handleOptionalPhoto} />

      <section className="flex flex-wrap items-center justify-end gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => setProductActionMenuOpen((current) => !current)}
            aria-haspopup="menu"
            aria-expanded={productActionMenuOpen}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full bg-sage px-4 text-sm font-medium text-white transition hover:bg-sageDark focus:outline-none focus:ring-2 focus:ring-sage/25"
          >
            <Plus size={16} />
            Add product
            <ChevronDown size={15} />
          </button>
          {productActionMenuOpen && (
            <div role="menu" className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-2xl bg-white p-1.5 shadow-[0_4px_12px_rgba(33,30,25,0.06)] ring-1 ring-border/80">
              <button
                type="button"
                role="menuitem"
                onClick={openPhotoProductFlow}
                className="flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium text-ink transition hover:bg-sageSoft"
              >
                <Camera size={16} className="text-sageDark" />
                Add product photo
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={openManual}
                className="flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium text-ink transition hover:bg-sageSoft"
              >
                <PenLine size={16} className="text-sageDark" />
                Enter manually
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={openInvoiceFlow}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-medium text-ink ring-1 ring-border/80 transition hover:bg-surface/30 focus:outline-none focus:ring-2 focus:ring-sage/20"
        >
          <FileUp size={16} className="text-sageDark" />
          Add invoice
        </button>
      </section>

      {savedItems.length > 0 ? (
        <section className="space-y-3">
          <section className="rounded-2xl bg-white p-3 shadow-canopy ring-1 ring-border/70">
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <label className="flex min-h-11 items-center gap-3 rounded-xl bg-sageSoft px-3.5">
                <Search size={18} className="text-ink/40" />
                <input
                  value={passportQuery}
                  onChange={(event) => setPassportQuery(event.target.value)}
                  placeholder="Search item, barcode, supplier document, location..."
                  className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-ink/35"
                />
              </label>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-medium text-ink ring-1 ring-border/80 transition hover:bg-surface/30 focus:outline-none focus:ring-2 focus:ring-sage/20"
                aria-label="Scan barcode or QR code"
              >
                <Camera size={17} className="text-sageDark" />
                <span className="hidden md:inline">Scan</span>
              </button>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <select value={passportTypeFilter} onChange={(event) => setPassportTypeFilter(event.target.value)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="all">All item types</option>
                {itemTypeOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
                {Array.from(new Set(savedItems.map((item) => item.product.category).filter(Boolean))).sort().map((category) => (
                  <option key={category} value={category}>{formatHumanLabel(category)}</option>
                ))}
              </select>
              <select value={passportLocationFilter} onChange={(event) => setPassportLocationFilter(event.target.value)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="all">All locations</option>
                {s.locations.map((location) => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </div>
          </section>

          <PassportSelectionToolbar
            active={selectionMode}
            selectedCount={selectedIds.length}
            totalCount={visibleSavedItems.length}
            onToggle={toggleSelectionMode}
            onClear={clearSelection}
            onSelectAll={selectAllVisible}
            label="Select purchase passports"
          />
          <div className="grid gap-4">
            {visibleSavedItems.map(({ product, version, unit, media, location, documentStatus, returnsStatus }) => {
              const codes = getProductLabelCodes(product);
              const passportHref = `/products/${product.id}?tab=purchase`;
              return (
                <article
                  key={product.id}
                  role="link"
                  tabIndex={0}
                  onClick={() => {
                    if (!selectionMode) router.push(passportHref);
                  }}
                  onKeyDown={(event) => {
                    if (selectionMode) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      router.push(passportHref);
                    }
                  }}
                  className="cursor-pointer overflow-hidden rounded-2xl bg-white shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/20"
                  aria-label={`Open ${product.title} passport`}
                >
                <div className="grid gap-3 p-3 md:grid-cols-[88px_1fr_auto]">
                  <div className="overflow-hidden rounded-xl bg-sageSoft ring-1 ring-border/70">
                    {media?.media_url?.startsWith("data:image") || media?.media_url?.startsWith("/uploads") ? (
                      <img src={media.media_url} alt={product.title} className="aspect-[4/5] h-full w-full object-cover" />
                    ) : version?.photo_url ? (
                      <img src={version.photo_url} alt={product.title} className="aspect-[4/5] h-full w-full object-cover" />
                    ) : (
                      <div className="flex aspect-[4/5] items-center justify-center text-ink/30"><Camera size={28} /></div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap gap-2">
                      <StatusBadge value={version?.stage || product.status} />
                      <StatusBadge value={unit?.status || "in_stock"} />
                      <StatusBadge value={documentStatus} />
                      {returnsStatus !== "No Returns" && <StatusBadge value={returnsStatus} />}
                    </div>
                    <h3 className="mt-2 text-base font-semibold text-ink">{product.title}</h3>
                    <p className="mt-1 text-sm font-medium text-ink/50">
                      {formatHumanLabel(product.product_type)} · {formatStatusLabel(version?.stage || product.status)}
                    </p>
                    <div className="mt-3 grid gap-1 text-sm font-medium text-ink/55 sm:grid-cols-2">
                      <p>{version?.quantity ?? unit?.quantity ?? "—"} {version?.unit || "pcs"}</p>
                      <p>{location?.name || "Location pending"}</p>
                      <p className="font-mono text-xs">Code {codes.productCode}</p>
                      <p className="font-mono text-xs">Short {codes.shortCode}</p>
                    </div>
                  </div>
                  <div className="flex flex-row flex-wrap gap-2 md:flex-col md:items-stretch" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                    {selectionMode && <PassportSelectButton selected={selectedIds.includes(product.id)} onToggle={() => toggleSelected(product.id)} />}
                    <Link href={`${passportHref}&purchaseAction=invoice`} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white">
                      <FileText size={15} /> Purchase invoice
                    </Link>
                    <Link
                      href={`${passportHref}&purchaseAction=link`}
                      className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70"
                    >
                      <Link2 size={15} /> Link invoice
                    </Link>
                    <Link
                      href={`${passportHref}&purchaseAction=return`}
                      className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70"
                    >
                      <RotateCcw size={15} /> Purchase return
                    </Link>
                  </div>
                </div>
                </article>
              );
            })}
            {visibleSavedItems.length === 0 && (
              <section className="rounded-2xl bg-white px-5 py-8 text-center shadow-canopy ring-1 ring-border/70">
                <p className="text-lg font-semibold text-ink/55">No matching passports.</p>
              </section>
            )}
          </div>
        </section>
      ) : (
        <section className="rounded-2xl bg-white px-5 py-8 text-center shadow-canopy ring-1 ring-border/70">
          <p className="text-lg font-semibold text-ink/55">No items added yet.</p>
          <button
            type="button"
            onClick={openPhotoPicker}
            className="mt-4 inline-flex min-h-10 items-center rounded-full bg-sage px-4 text-sm font-medium text-white"
          >
            Add product photo
          </button>
        </section>
      )}

      <BulkActionBar
        count={selectedIds.length}
        actions={[
          ...(createJobIssueAction ? [{
            label: "Create Job Issue",
            onClick: () => setIssueDrawerOpen(true),
            disabled: createJobIssueAction.disabled,
            disabledReason: createJobIssueAction.disabledReason,
          }] : []),
          { label: "Link to invoice", onClick: () => setInvoiceDrawerOpen(true) },
          { label: "Print Labels", onClick: () => { window.location.href = `/print/barcodes?ids=${encodeURIComponent(selectedIds.join(","))}`; }, tone: "light" },
        ]}
        moreActions={[
          { label: "Add Purchase Return", onClick: () => setReturnDrawerOpen(true) },
          { label: "Transfer to Location", onClick: () => setTransferDrawerOpen(true) },
        ]}
        onClear={clearSelection}
      />

      {issueDrawerOpen && (
        <CreateIssueSlipDrawer
          initialProductPassportIds={selectedIds}
          initialProductVersionIds={selectedSavedItems.map((item) => item?.version?.id || "")}
          sourceContext="purchase"
          onClose={() => setIssueDrawerOpen(false)}
          onSuccess={() => {
            setIssueDrawerOpen(false);
            clearSelection();
          }}
        />
      )}

      {invoiceDrawerOpen && (
        <InvoiceMappingDrawer
          selectedProductIds={selectedIds}
          onClose={() => setInvoiceDrawerOpen(false)}
          onDone={() => {
            setInvoiceDrawerOpen(false);
            clearSelection();
          }}
        />
      )}

      {returnDrawerOpen && (
        <BulkPurchaseReturnDrawer
          selectedProductIds={selectedIds}
          onClose={() => setReturnDrawerOpen(false)}
          onDone={() => {
            setReturnDrawerOpen(false);
            clearSelection();
          }}
        />
      )}

      {transferDrawerOpen && (
        <InventoryBulkTransferDrawer
          selectedProductIds={selectedIds}
          title="Transfer Selected Purchase Items"
          onClose={() => setTransferDrawerOpen(false)}
          onDone={() => {
            setTransferDrawerOpen(false);
            clearSelection();
          }}
        />
      )}

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-sage/40 p-4 md:items-center">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-canopy ring-1 ring-border/70">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink/5 bg-white px-5 py-4">
              <h2 className="text-xl font-semibold text-ink">Item Master</h2>
              <button type="button" onClick={closeForm} className="rounded-full bg-sageSoft p-2 text-ink" aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 p-4">
              {productPhoto?.dataUrl.startsWith("data:image") && (
                <div className="overflow-hidden rounded-2xl bg-sageSoft ring-1 ring-border/70">
                  <img src={productPhoto.dataUrl} alt={productPhoto.name} className="max-h-64 w-full object-cover" />
                </div>
              )}

              {intakeMode === "manual" && !productPhoto && (
                <button
                  type="button"
                  onClick={() => manualPhotoInputRef.current?.click()}
                  className="inline-flex min-h-10 items-center gap-2 rounded-full bg-sageSoft px-4 text-sm font-semibold text-ink"
                >
                  <Camera size={16} /> Add photo
                </button>
              )}

              {intakeMode === "manual" && productPhoto && (
                <div className="flex items-center gap-3 rounded-2xl bg-sageSoft px-3 py-2 text-sm font-bold text-ink/60">
                  <Camera size={16} />
                  {productPhoto.name}
                  <button type="button" onClick={() => setProductPhoto(null)} className="ml-auto text-xs font-semibold text-ink/45">Remove</button>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <SheetField label="Item name *">
                  <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={sheetInputClass} />
                  {errors.title && <p className="mt-1 text-xs font-bold text-urgent">{errors.title}</p>}
                </SheetField>
                <SheetField label="Item type *">
                  <select value={form.itemType} onChange={(e) => onItemTypeChange(e.target.value as ItemTypeValue)} className={sheetSelectClass}>
                    {itemTypeOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                  {errors.itemType && <p className="mt-1 text-xs font-bold text-urgent">{errors.itemType}</p>}
                </SheetField>
                <SheetField label="Category *">
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={sheetSelectClass}>
                    {["fabric", "saree", "lehenga", "dupatta", "blouse", "ghagra set"].map((cat) => (
                      <option key={cat} value={cat}>{formatHumanLabel(cat)}</option>
                    ))}
                  </select>
                  {errors.category && <p className="mt-1 text-xs font-bold text-urgent">{errors.category}</p>}
                </SheetField>
                <SheetField label="Quantity *">
                  <input value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} inputMode="decimal" className={sheetInputClass} />
                  {errors.quantity && <p className="mt-1 text-xs font-bold text-urgent">{errors.quantity}</p>}
                </SheetField>
                <SheetField label="Unit *">
                  <input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className={sheetInputClass} />
                  {errors.unit && <p className="mt-1 text-xs font-bold text-urgent">{errors.unit}</p>}
                </SheetField>
                <SheetField label="Location *">
                  <select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })} className={sheetSelectClass}>
                    {s.locations.map((location) => (
                      <option key={location.id} value={location.id}>{location.name}</option>
                    ))}
                  </select>
                  {errors.locationId && <p className="mt-1 text-xs font-bold text-urgent">{errors.locationId}</p>}
                </SheetField>
                <SheetField label="Supplier">
                  <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} className={sheetSelectClass}>
                    <option value="">None</option>
                    {suppliers.map((party) => (
                      <option key={party.id} value={party.id}>{party.name} → {getSupplierMasterCode(party)}</option>
                    ))}
                  </select>
                </SheetField>
                <SheetField label="Supplier item code">
                  <input value={form.supplierItemCode} onChange={(e) => setForm({ ...form, supplierItemCode: e.target.value })} className={sheetInputClass} placeholder="UP1-442" />
                </SheetField>
                <SheetField label="Designer code">
                  <input value={form.designerCode} onChange={(e) => setForm({ ...form, designerCode: e.target.value })} className={sheetInputClass} placeholder="AV" />
                </SheetField>
                <SheetField label="Design number">
                  <input value={form.designNumber} onChange={(e) => setForm({ ...form, designNumber: e.target.value })} className={sheetInputClass} placeholder="1042" />
                </SheetField>
                <SheetField label="Piece serial">
                  <input value={form.pieceSerial} onChange={(e) => setForm({ ...form, pieceSerial: e.target.value })} className={sheetInputClass} placeholder={pieceSerialPreview} />
                </SheetField>
                <div className="rounded-2xl bg-sageSoft p-3 ring-1 ring-border/70 sm:col-span-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/40">Code preview</p>
                  <p className="mt-1 font-mono text-sm font-semibold text-ink">{businessCodePreview.code || "Code incomplete"}</p>
                  <p className="mt-1 text-xs font-medium text-ink/55">
                    {businessCodePreview.code ? "Business code will be used for barcode/QR labels." : "Designer code, design number, and piece serial can be completed now or during finished tagging."}
                  </p>
                </div>
                <SheetField label="Colour">
                  <input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className={sheetInputClass} />
                </SheetField>
                <SheetField label="Notes" className="sm:col-span-2">
                  <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={`${sheetInputClass} min-h-20 py-2`} />
                </SheetField>
              </div>

              {status && <p className="rounded-2xl bg-sageSoft px-4 py-3 text-sm font-bold text-ink">{status}</p>}

              <button
                type="button"
                onClick={saveItem}
                disabled={saving}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-sage text-sm font-semibold text-white disabled:opacity-60"
              >
                <Save size={16} /> {saving ? "Saving..." : "Save item"}
              </button>
            </div>
          </div>
        </div>
      )}

      <ProductCodeScannerDialog
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        title="Scan product QR or barcode"
      />
    </div>
  );
}

const blankInvoiceLine = (selectedProductIds: string[], defaultLocation: string): InvoiceLineDraft => ({
  id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
  description: "",
  supplierItemCode: "",
  quantity: "1",
  unit: "pcs",
  rate: "",
  gst_rate: "",
  hsn_code: "",
  total: "",
  mode: selectedProductIds.length ? "link_selected" : "create_new",
  existingProductId: "",
  newName: "",
  itemType: "fabric_raw_material",
  category: "fabric",
  locationId: defaultLocation,
  allocations: {},
});

const parseInvoiceLine = (row: Record<string, unknown>, selectedProductIds: string[], defaultLocation: string): InvoiceLineDraft => {
  const quantity = Number(row.quantity ?? row.qty ?? row.pcs ?? 1) || 1;
  const description = String(row.description ?? row.item ?? row.item_name ?? row.raw_description ?? "Invoice item");
  return {
    ...blankInvoiceLine(selectedProductIds, defaultLocation),
    id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    description,
    supplierItemCode: String(row.supplier_item_code ?? row.supplier_code ?? row.item_code ?? row.sku ?? ""),
    quantity: String(quantity),
    unit: String(row.unit ?? row.uom ?? (description.toLowerCase().includes("fabric") ? "mtr" : "pcs")),
    rate: row.rate || row.unit_price ? String(row.rate ?? row.unit_price) : "",
    gst_rate: row.tax || row.gst_rate || row.tax_rate ? String(row.tax ?? row.gst_rate ?? row.tax_rate) : "",
    hsn_code: row.hsn || row.hsn_code ? String(row.hsn ?? row.hsn_code) : "",
    total: row.total || row.line_total || row.amount ? String(row.total ?? row.line_total ?? row.amount) : "",
    newName: description,
  };
};

function InvoiceMappingDrawer({ selectedProductIds, onClose, onDone }: { selectedProductIds: string[]; onClose: () => void; onDone: () => void }) {
  const s = useOSStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const suppliers = s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));
  const defaultLocation = s.locations[0]?.id || "";
  const selectedProducts = selectedProductIds.map((id) => s.products.find((product) => product.id === id)).filter(Boolean);
  const [fileDraft, setFileDraft] = useState<PhotoDraft | null>(null);
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || "");
  const [supplierName, setSupplierName] = useState("");
  const [gstin, setGstin] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [totalAmount, setTotalAmount] = useState("");
  const [taxAmount, setTaxAmount] = useState("");
  const [lines, setLines] = useState<InvoiceLineDraft[]>(() => [blankInvoiceLine(selectedProductIds, defaultLocation)]);
  const [status, setStatus] = useState("");
  const [reading, setReading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<OCRStatusResult | null>(null);

  useEffect(() => {
    getOCRStatus(s.businessGroup.id).then(setOcrStatus).catch(() => setOcrStatus({ configured: false, provider: "none" }));
  }, [s.businessGroup.id]);

  const setLine = (id: string, patch: Partial<InvoiceLineDraft>) => setLines((current) => current.map((line) => line.id === id ? { ...line, ...patch } : line));
  const removeLine = (id: string) => setLines((current) => current.length > 1 ? current.filter((line) => line.id !== id) : current);

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
      setStatus("Upload an image or PDF invoice.");
      return;
    }
    const dataUrl = await fileToDataUrl(file);
    setFileDraft({ file, dataUrl, name: file.name, mediaType: mediaTypeFor(file) });
    setStatus("");
  };

  const readInvoice = async () => {
    if (!fileDraft || !ocrStatus?.configured) return;
    setReading(true);
    setStatus("Reading invoice...");
    const result = await extractInvoiceFields(`invoice-${Date.now()}`, fileDraft.dataUrl, fileDraft.name, {
      businessGroupId: s.businessGroup.id,
      actorUserId: s.activeUser.id,
      fileName: fileDraft.name,
      mimeType: fileDraft.file.type,
      fileSize: fileDraft.file.size,
      file: fileDraft.file,
    });
    if (result.status !== "extracted" && result.status !== "manual_fallback") {
      setStatus(result.error || "Could not read invoice. Enter details manually.");
      setReading(false);
      return;
    }
    if (result.supplier_name) {
      const existing = suppliers.find((party) => party.name.toLowerCase() === String(result.supplier_name).toLowerCase());
      setSupplierId(existing?.id || "");
      setSupplierName(existing ? "" : String(result.supplier_name));
    }
    setGstin(String(result.gstin_supplier || gstin));
    setInvoiceNumber(String(result.invoice_number || invoiceNumber));
    setInvoiceDate(String(result.invoice_date || invoiceDate));
    setTotalAmount(result.total ? String(result.total) : totalAmount);
    setTaxAmount(result.tax_total ? String(result.tax_total) : taxAmount);
    if (result.line_items?.length) setLines(result.line_items.map((row) => parseInvoiceLine(row, selectedProductIds, defaultLocation)));
    setStatus("Invoice read. Review and map each line.");
    setReading(false);
  };

  const allocationRows = (line: InvoiceLineDraft): InvoiceLineAllocationDraft[] => {
    const quantity = Number(line.quantity || 0);
    const unit = line.unit || "pcs";
    if (line.mode === "ignored" || line.mode === "needs_review") return [];
    if (line.mode === "create_new") {
      return [{ create_new: true, name: line.newName || line.description, item_type: line.itemType, category: line.category, location_id: line.locationId || defaultLocation, quantity, unit }];
    }
    if (line.mode === "link_existing") {
      const product = s.products.find((item) => item.id === line.existingProductId);
      const version = product ? s.getCurrentProductVersion(product.id) : null;
      return product && version ? [{ product_id: product.id, product_version_id: version.id, quantity, unit }] : [];
    }
    return selectedProducts.flatMap((product) => {
      const version = s.getCurrentProductVersion(product!.id);
      if (!version) return [];
      return [{ product_id: product!.id, product_version_id: version.id, quantity: Number(line.allocations[product!.id] || (selectedProducts.length === 1 ? quantity : 0)), unit }];
    });
  };

  const saveInvoice = () => {
    try {
      const mappedLines = lines.map((line) => ({
        description: line.description || "Invoice line",
        supplier_item_code: line.supplierItemCode || null,
        supplier_item_description: line.description || null,
        quantity: Number(line.quantity || 0),
        unit: line.unit || "pcs",
        rate: Number(line.rate || 0),
        gst_rate: Number(line.gst_rate || 0),
        hsn_code: line.hsn_code || null,
        total: Number(line.total || 0),
        mapping_status: line.mode === "ignored" ? "ignored" as const : line.mode === "needs_review" ? "needs_review" as const : undefined,
        allocations: allocationRows(line),
      }));
      if (!mappedLines.length || mappedLines.some((line) => !line.description || line.quantity <= 0 || !line.unit)) {
        setStatus("Each invoice line needs description, quantity, and unit.");
        return;
      }
      const result = s.createMappedPurchaseInvoice({
        supplier_id: supplierId || null,
        supplier_name: supplierId ? null : supplierName,
        gstin_supplier: gstin || null,
        invoice_number: invoiceNumber || null,
        invoice_date: invoiceDate,
        total_amount: Number(totalAmount || 0),
        tax_amount: Number(taxAmount || 0),
        media: fileDraft ? { media_url: fileDraft.dataUrl, media_type: fileDraft.mediaType, file_name: fileDraft.name, notes: "Supplier invoice" } : null,
        ocr_payload: { source: "invoice_reader_review", review_required: true },
        lines: mappedLines,
      });
      if (!result) {
        setStatus("Could not save invoice.");
        return;
      }
      setStatus(`Invoice saved · ${result.allocationCount} allocation${result.allocationCount === 1 ? "" : "s"}.`);
      onDone();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save invoice.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-sage/40 p-4 md:items-center">
      <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-canopy ring-1 ring-border/70">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink/5 bg-white px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/35">Invoice Reader</p>
            <h2 className="text-2xl font-semibold text-ink">Upload Supplier Invoice</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-full bg-sageSoft p-2 text-ink" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="space-y-4 p-4">
          <input ref={fileInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={chooseFile} />
          <div className="grid gap-3 md:grid-cols-[1fr_auto]">
            <button type="button" onClick={() => fileInputRef.current?.click()} className="flex min-h-11 items-center gap-3 rounded-xl bg-sageSoft px-3.5 text-left text-sm font-medium text-ink">
              <FileUp size={18} /> {fileDraft ? fileDraft.name : "Choose invoice photo or PDF"}
            </button>
            {ocrStatus?.configured && fileDraft && (
              <button type="button" onClick={readInvoice} disabled={reading} className="min-h-11 rounded-xl bg-sage px-4 text-sm font-medium text-white disabled:opacity-60">
                {reading ? "Reading..." : "Read invoice"}
              </button>
            )}
          </div>
          {!ocrStatus?.configured && <p className="text-sm font-bold text-ink/45">Enter invoice details manually.</p>}

          <div className="grid gap-3 md:grid-cols-3">
            <SheetField label="Supplier"><select value={supplierId} onChange={(event) => setSupplierId(event.target.value)} className={sheetSelectClass}><option value="">New supplier</option>{suppliers.map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></SheetField>
            {!supplierId && <SheetField label="Supplier name"><input value={supplierName} onChange={(event) => setSupplierName(event.target.value)} className={sheetInputClass} /></SheetField>}
            <SheetField label="GSTIN"><input value={gstin} onChange={(event) => setGstin(event.target.value)} className={sheetInputClass} /></SheetField>
            <SheetField label="Invoice number"><input value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} className={sheetInputClass} /></SheetField>
            <SheetField label="Invoice date"><input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} className={sheetInputClass} /></SheetField>
            <SheetField label="Tax"><input type="number" value={taxAmount} onChange={(event) => setTaxAmount(event.target.value)} className={sheetInputClass} /></SheetField>
            <SheetField label="Total"><input type="number" value={totalAmount} onChange={(event) => setTotalAmount(event.target.value)} className={sheetInputClass} /></SheetField>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-semibold text-ink">Invoice lines</h3>
              <button type="button" onClick={() => setLines((current) => [...current, blankInvoiceLine(selectedProductIds, defaultLocation)])} className="rounded-full bg-sageSoft px-4 py-2 text-sm font-semibold text-ink">Add line</button>
            </div>
            {lines.map((line) => (
              <article key={line.id} className="rounded-[22px] bg-sageSoft p-4">
                <div className="grid gap-3 md:grid-cols-6">
                  <SheetField label="Description" className="md:col-span-2"><input value={line.description} onChange={(event) => setLine(line.id, { description: event.target.value, newName: event.target.value })} className={sheetInputClass} /></SheetField>
                  <SheetField label="Supplier item code"><input value={line.supplierItemCode} onChange={(event) => setLine(line.id, { supplierItemCode: event.target.value })} className={sheetInputClass} placeholder="UP1-442" /></SheetField>
                  <SheetField label="Qty"><input type="number" value={line.quantity} onChange={(event) => setLine(line.id, { quantity: event.target.value })} className={sheetInputClass} /></SheetField>
                  <SheetField label="Unit"><input value={line.unit} onChange={(event) => setLine(line.id, { unit: event.target.value })} className={sheetInputClass} /></SheetField>
                  <SheetField label="Rate"><input type="number" value={line.rate} onChange={(event) => setLine(line.id, { rate: event.target.value })} className={sheetInputClass} /></SheetField>
                  <SheetField label="GST"><input type="number" value={line.gst_rate} onChange={(event) => setLine(line.id, { gst_rate: event.target.value })} className={sheetInputClass} /></SheetField>
                  <SheetField label="HSN"><input value={line.hsn_code} onChange={(event) => setLine(line.id, { hsn_code: event.target.value })} className={sheetInputClass} /></SheetField>
                  <SheetField label="Total"><input type="number" value={line.total} onChange={(event) => setLine(line.id, { total: event.target.value })} className={sheetInputClass} /></SheetField>
                  <SheetField label="Map line" className="md:col-span-2">
                    <select value={line.mode} onChange={(event) => setLine(line.id, { mode: event.target.value as InvoiceLineMode })} className={sheetSelectClass}>
                      {selectedProductIds.length > 0 && <option value="link_selected">Link selected passports</option>}
                      <option value="link_existing">Link existing passport</option>
                      <option value="create_new">Create new Product Passport</option>
                      <option value="needs_review">Needs review</option>
                      <option value="ignored">Ignore</option>
                    </select>
                  </SheetField>
                </div>

                {line.mode === "link_selected" && selectedProducts.length > 0 && (
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {selectedProducts.map((product) => (
                      <label key={product!.id} className="rounded-2xl bg-white p-3 text-sm font-semibold text-ink">
                        {product!.title}
                        <input
                          type="number"
                          value={line.allocations[product!.id] || ""}
                          onChange={(event) => setLine(line.id, { allocations: { ...line.allocations, [product!.id]: event.target.value } })}
                          placeholder="Allocated quantity"
                          className="mt-2 w-full rounded-xl bg-sageSoft px-3 py-2 text-sm outline-none"
                        />
                      </label>
                    ))}
                  </div>
                )}

                {line.mode === "link_existing" && (
                  <div className="mt-3">
                    <select value={line.existingProductId} onChange={(event) => setLine(line.id, { existingProductId: event.target.value })} className={sheetSelectClass}>
                      <option value="">Choose Product Passport</option>
                      {s.products.map((product) => <option key={product.id} value={product.id}>{product.title} · {getProductLabelCodes(product).productCode}</option>)}
                    </select>
                  </div>
                )}

                {line.mode === "create_new" && (
                  <div className="mt-3 grid gap-3 md:grid-cols-4">
                    <SheetField label="Passport name"><input value={line.newName} onChange={(event) => setLine(line.id, { newName: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Type"><select value={line.itemType} onChange={(event) => setLine(line.id, { itemType: event.target.value as ItemTypeValue })} className={sheetSelectClass}>{itemTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></SheetField>
                    <SheetField label="Category"><input value={line.category} onChange={(event) => setLine(line.id, { category: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Location"><select value={line.locationId} onChange={(event) => setLine(line.id, { locationId: event.target.value })} className={sheetSelectClass}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></SheetField>
                  </div>
                )}

                <button type="button" onClick={() => removeLine(line.id)} className="mt-3 text-sm font-semibold text-urgent">Remove line</button>
              </article>
            ))}
          </div>

          {status && <p className="rounded-2xl bg-sageSoft px-4 py-3 text-sm font-semibold text-ink/70">{status}</p>}
          <button type="button" onClick={saveInvoice} className="flex min-h-12 w-full items-center justify-center rounded-full bg-sage px-5 text-sm font-semibold text-white">Confirm Invoice</button>
        </div>
      </div>
    </div>
  );
}

function BulkPurchaseReturnDrawer({ selectedProductIds, onClose, onDone }: { selectedProductIds: string[]; onClose: () => void; onDone: () => void }) {
  const s = useOSStore();
  const selectedProducts = selectedProductIds.map((id) => s.products.find((product) => product.id === id)).filter(Boolean);
  const [reason, setReason] = useState("Quality issue");
  const [notes, setNotes] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>(() => Object.fromEntries(selectedProducts.map((product) => {
    const version = s.getCurrentProductVersion(product!.id);
    return [product!.id, String(version?.available_quantity ?? version?.quantity ?? 1)];
  })));
  const [status, setStatus] = useState("");

  const saveReturns = () => {
    let saved = 0;
    selectedProducts.forEach((product) => {
      const version = s.getCurrentProductVersion(product!.id);
      if (!version) return;
      const quantity = Number(quantities[product!.id] || 0);
      if (quantity <= 0) return;
      const result = s.addPurchaseReturnToVersion(version.id, { quantity, unit: version.unit || "pcs", reason, notes });
      if (result) saved += 1;
    });
    if (!saved) {
      setStatus("Add a return quantity for at least one selected item.");
      return;
    }
    setStatus(`${saved} return${saved === 1 ? "" : "s"} recorded.`);
    onDone();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-sage/40 p-4 md:items-center">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-2xl font-semibold text-ink">Add Purchase Return</h2>
          <button type="button" onClick={onClose} className="rounded-full bg-sageSoft p-2 text-ink" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="mt-5 grid gap-3">
          <select value={reason} onChange={(event) => setReason(event.target.value)} className={sheetSelectClass}>
            {["Damaged", "Wrong item", "Quality issue", "Excess stock", "Price issue", "Other"].map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          {selectedProducts.map((product) => {
            const version = s.getCurrentProductVersion(product!.id);
            return (
              <label key={product!.id} className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink">
                {product!.title}
                <input type="number" value={quantities[product!.id] || ""} onChange={(event) => setQuantities((current) => ({ ...current, [product!.id]: event.target.value }))} className="mt-2 w-full rounded-xl bg-white px-3 py-2 outline-none" />
                <span className="mt-1 block text-xs text-ink/45">Available {version?.available_quantity ?? version?.quantity ?? 0} {version?.unit || "pcs"}</span>
              </label>
            );
          })}
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Notes" className={`${sheetInputClass} min-h-20 py-3`} />
        </div>
        {status && <p className="mt-4 rounded-2xl bg-sageSoft px-4 py-3 text-sm font-semibold text-ink/70">{status}</p>}
        <button type="button" onClick={saveReturns} className="mt-5 flex min-h-12 w-full items-center justify-center rounded-full bg-sage px-5 text-sm font-semibold text-white">Save Return</button>
      </div>
    </div>
  );
}
