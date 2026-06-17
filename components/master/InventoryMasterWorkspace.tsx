"use client";

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, Barcode, Camera, PenLine, Save, Send, X } from "lucide-react";
import { SheetField, sheetInputClass, sheetSelectClass } from "@/components/os/IndustrySheet";
import { StatusBadge } from "@/components/os/StatusBadge";
import { extractProductPhotoFields, getOCRStatus, type OCRStatusResult } from "@/lib/os-ai";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type { MediaPurpose, ProductMedia } from "@/lib/os-types";

type IntakeMode = "photo" | "manual" | null;
type ItemTypeValue = "fabric_raw_material" | "component" | "finished_good" | "sample";
type PhotoDraft = { file: File; dataUrl: string; name: string; mediaType: ProductMedia["media_type"] };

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

  const formOpen = intakeMode !== null;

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
  }, [recentIds, s.products, s.productVersions, s.inventoryUnits, s.media, s.locations, s.purchases, s.purchaseLines, s.purchaseReturns]);

  const openManual = () => {
    setProductPhoto(null);
    setForm(defaultForm(defaultLocation, defaultSupplier, "manual"));
    setErrors({});
    setStatus("");
    setIntakeMode("manual");
  };

  const openPhotoPicker = () => photoInputRef.current?.click();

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
    <div className="space-y-6">
      <input ref={photoInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePrimaryPhoto} />
      <input ref={manualPhotoInputRef} type="file" accept="image/*" className="hidden" onChange={handleOptionalPhoto} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl text-ink md:text-4xl">Inventory Master</h1>
        <Link href="/purchase" className="rounded-full bg-white px-4 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">
          Purchase
        </Link>
      </div>

      <section className="rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/5 md:p-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={openPhotoPicker}
            className="flex min-h-[120px] flex-col justify-between rounded-[22px] bg-healthy p-5 text-left font-black text-white transition hover:opacity-95"
          >
            <Camera size={22} />
            <span className="text-xl">Add product photo</span>
          </button>
          <button
            type="button"
            onClick={openManual}
            className="flex min-h-[120px] flex-col justify-between rounded-[22px] bg-mist p-5 text-left font-black text-ink transition hover:bg-mist/80"
          >
            <PenLine size={22} className="text-ink/55" />
            <span className="text-xl">Enter manually</span>
          </button>
        </div>
      </section>

      {savedItems.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-[0.14em] text-ink/40">Saved item passports</h2>
          <div className="grid gap-4">
            {savedItems.map(({ product, version, unit, media, location, documentStatus, returnsStatus }) => (
              <article key={product.id} className="overflow-hidden rounded-[24px] bg-white shadow-satva ring-1 ring-ink/5">
                <div className="grid gap-4 p-4 md:grid-cols-[120px_1fr_auto]">
                  <div className="overflow-hidden rounded-2xl bg-mist">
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
                      <StatusBadge value={returnsStatus} />
                    </div>
                    <h3 className="mt-2 text-xl font-black text-ink">{product.title}</h3>
                    <p className="mt-1 text-sm font-semibold text-ink/50">
                      {formatHumanLabel(product.product_type)} · {formatStatusLabel(version?.stage || product.status)}
                    </p>
                    <div className="mt-3 grid gap-1 text-sm font-bold text-ink/55 sm:grid-cols-2">
                      <p>{version?.quantity ?? unit?.quantity ?? "—"} {version?.unit || "pcs"}</p>
                      <p>{location?.name || "Location pending"}</p>
                      <p className="font-mono text-xs">Code {product.id}</p>
                      <p className="font-mono text-xs">Barcode {product.barcode || unit?.barcode || "—"}</p>
                    </div>
                  </div>
                  <div className="flex flex-row flex-wrap gap-2 md:flex-col md:items-stretch">
                    <Link href={`/products/${product.id}`} className="inline-flex min-h-11 items-center justify-center rounded-full bg-ink px-4 text-sm font-black text-white">
                      Open Passport
                    </Link>
                    <Link
                      href={`/production/job-issue?product=${product.id}&version=${version?.id || ""}`}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10"
                    >
                      <Send size={15} /> Issue to Work
                    </Link>
                    <Link
                      href={`/production/godown-transfer?product=${product.id}&version=${version?.id || ""}`}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10"
                    >
                      <ArrowRightLeft size={15} /> Transfer
                    </Link>
                    <Link
                      href={`/print/barcode-labels/${product.id}`}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10"
                    >
                      <Barcode size={15} /> Print Barcode
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : (
        <section className="rounded-[24px] bg-white px-5 py-10 text-center shadow-satva ring-1 ring-ink/5">
          <p className="text-lg font-black text-ink/55">No items added yet.</p>
          <button
            type="button"
            onClick={openPhotoPicker}
            className="mt-4 inline-flex min-h-12 items-center rounded-full bg-healthy px-6 text-sm font-black text-white"
          >
            Add product photo
          </button>
        </section>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 md:items-center">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[28px] bg-white shadow-satva ring-1 ring-ink/10">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink/5 bg-white px-5 py-4">
              <h2 className="text-xl font-black text-ink">Item Master</h2>
              <button type="button" onClick={closeForm} className="rounded-full bg-mist p-2 text-ink" aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-5 p-5">
              {productPhoto?.dataUrl.startsWith("data:image") && (
                <div className="overflow-hidden rounded-2xl bg-mist ring-1 ring-ink/10">
                  <img src={productPhoto.dataUrl} alt={productPhoto.name} className="max-h-64 w-full object-cover" />
                </div>
              )}

              {intakeMode === "manual" && !productPhoto && (
                <button
                  type="button"
                  onClick={() => manualPhotoInputRef.current?.click()}
                  className="inline-flex min-h-10 items-center gap-2 rounded-full bg-mist px-4 text-sm font-black text-ink"
                >
                  <Camera size={16} /> Add photo
                </button>
              )}

              {intakeMode === "manual" && productPhoto && (
                <div className="flex items-center gap-3 rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/60">
                  <Camera size={16} />
                  {productPhoto.name}
                  <button type="button" onClick={() => setProductPhoto(null)} className="ml-auto text-xs font-black text-ink/45">Remove</button>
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
                      <option key={party.id} value={party.id}>{party.name}</option>
                    ))}
                  </select>
                </SheetField>
                <SheetField label="Colour">
                  <input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className={sheetInputClass} />
                </SheetField>
                <SheetField label="Notes" className="sm:col-span-2">
                  <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={`${sheetInputClass} min-h-20 py-2`} />
                </SheetField>
              </div>

              {status && <p className="rounded-2xl bg-mist px-4 py-3 text-sm font-bold text-ink">{status}</p>}

              <button
                type="button"
                onClick={saveItem}
                disabled={saving}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-healthy text-sm font-black text-white disabled:opacity-60"
              >
                <Save size={16} /> {saving ? "Saving..." : "Save item"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
