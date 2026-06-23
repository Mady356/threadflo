"use client";

import { ChangeEvent, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Barcode, Camera, Check, FileUp, Keyboard, Loader2, PackageSearch, ReceiptText } from "lucide-react";
import { UploadMethodCard } from "@/components/os/UploadMethodCard";
import { ConfirmChip } from "@/components/os/ConfirmChip";
import { ProductThumbnailCard } from "@/components/os/ProductThumbnailCard";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { SoftCard } from "@/components/os/SoftCard";
import { TextileVisual } from "@/components/TextileVisual";
import { useOSStore } from "@/lib/os-store";
import type { MediaPurpose, ProductMedia } from "@/lib/os-types";

type UploadedEvidence = {
  file: File;
  dataUrl: string;
  name: string;
  type: string;
  size: number;
  mediaType: ProductMedia["media_type"];
};

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): ProductMedia["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

export default function AddInventoryPage() {
  const s = useOSStore();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nextPurposeRef = useRef<MediaPurpose>("invoice");
  const [step, setStep] = useState<"choose" | "confirm" | "saved">("choose");
  const [uploaded, setUploaded] = useState<UploadedEvidence | null>(null);
  const [mediaPurpose, setMediaPurpose] = useState<MediaPurpose>("invoice");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof s.createInwardProduct>> | null>(null);
  const [statusText, setStatusText] = useState("");
  const [form, setForm] = useState({
    title: "New saree",
    category: "saree",
    color: "Deep red",
    fall: "None",
    price: "12000",
    quantity: "1",
    supplierId: s.parties.find((p) => p.party_type === "supplier")?.id || s.parties[0]?.id || "",
    supplierItemCode: "",
    designerCode: "",
    designNumber: "",
    pieceSerial: "",
    locationId: s.locations[0]?.id || "",
    notes: "",
  });
  const chips = [form.category || "Product", form.color || "Color pending", "Manual review", "Stock inward", form.fall ? `Fall: ${form.fall}` : "Fall pending"];

  const update = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const openPicker = (purpose: MediaPurpose, mode: "camera" | "file") => {
    nextPurposeRef.current = purpose;
    if (mode === "camera") cameraInputRef.current?.click();
    else fileInputRef.current?.click();
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setStatusText("Reading file...");
    const dataUrl = await fileToDataUrl(file);
    setUploaded({ file, dataUrl, name: file.name, type: file.type, size: file.size, mediaType: mediaTypeFor(file) });
    setMediaPurpose(nextPurposeRef.current);
    setStatusText(file.type.startsWith("image/") ? "Image ready. Confirm details before saving." : "File attached. Manual review mode.");
    setStep("confirm");
  };

  const startManual = () => {
    setUploaded(null);
    setMediaPurpose("inward_photo");
    setStatusText("Manual entry mode.");
    setStep("confirm");
  };

  const saveInward = async () => {
    setSaving(true);
    setStatusText("Saving product and stock...");
    try {
      let storedMediaUrl = uploaded?.dataUrl;
      if (uploaded?.file) {
        const formData = new FormData();
        formData.append("file", uploaded.file);
        const response = await fetch("/api/uploads", { method: "POST", body: formData });
        if (!response.ok) throw new Error("Upload failed");
        const savedUpload = await response.json() as { url?: string };
        storedMediaUrl = savedUpload.url || uploaded.dataUrl;
      }
      const result = await s.createInwardProduct({
        title: form.title,
        category: form.category,
        product_type: form.category,
        price: Number(form.price),
        quantity: Number(form.quantity),
        supplier_id: form.supplierId,
        supplier_item_code: form.supplierItemCode || null,
        supplier_item_description: form.title || null,
        designer_code: form.designerCode || null,
        design_number: form.designNumber || null,
        piece_serial: form.pieceSerial || null,
        location_id: form.locationId,
        color_note: form.color,
        notes: form.notes,
        media_url: storedMediaUrl,
        ocr_media_url: uploaded?.dataUrl,
        media_type: uploaded?.mediaType,
        media_purpose: mediaPurpose,
        file_name: uploaded?.name,
        mime_type: uploaded?.type,
        run_ocr: false,
      });
      setSaved(result);
      setStep("saved");
      setStatusText("Saved. Manual review remains available.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl">
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFile} />
      <input ref={fileInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />

      {step === "choose" && <div>
        <div className="mb-5"><h2 className="font-display text-4xl text-ink">Add Inventory</h2><p className="mt-1 text-ink/55">How would you like to add?</p></div>
        <section className="grid gap-3 md:grid-cols-2">
          <UploadMethodCard icon={Camera} title="Take a photo" helper="Use camera for invoice or product evidence" onClick={() => openPicker("invoice", "camera")} />
          <UploadMethodCard icon={FileUp} title="Upload photos or PDF" helper="Attach invoice or product evidence" onClick={() => openPicker("invoice", "file")} />
          <UploadMethodCard icon={Keyboard} title="Enter manually" helper="Create a product without uploading first" onClick={startManual} />
          <UploadMethodCard icon={PackageSearch} title="Review untagged inventory" helper="Find photos and items needing details" onClick={() => setStep("confirm")} />
        </section>
        <SoftCard className="mt-6"><h3 className="mb-3 text-xl font-semibold text-ink">Recently added</h3><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{s.products.slice(0,4).map((p) => <ProductThumbnailCard key={p.id} product={p} href={`/products/${p.id}`}/>)}</div></SoftCard>
      </div>}

      {step === "confirm" && <div>
        <div className="mb-4 flex items-center justify-between"><button onClick={() => setStep("choose")} className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-border"><ArrowLeft size={20}/></button><QuickActionButton icon={Check} tone="success" onClick={saveInward}>{saving ? "Saving..." : "Save"}</QuickActionButton></div>
        <section className="grid gap-5 lg:grid-cols-[320px_1fr]">
          <div className="overflow-hidden rounded-2xl bg-white shadow-canopy ring-1 ring-border/70">
            <div className="relative aspect-[4/5]">
              {uploaded?.dataUrl.startsWith("data:image/") ? <img src={uploaded.dataUrl} alt={uploaded.name} className="absolute inset-0 h-full w-full object-cover" /> : uploaded ? <div className="absolute inset-0 flex flex-col items-center justify-center bg-sageSoft p-6 text-center text-ink"><FileUp size={38}/><p className="mt-3 font-semibold">{uploaded.name}</p><p className="mt-1 text-sm text-ink/55">Attached for manual review</p></div> : <TextileVisual title="New product" color="Deep red" category="saree"/>}
            </div>
          </div>
          <SoftCard>
            <h2 className="font-display text-3xl text-ink">Confirm Product</h2>
            <p className="mt-1 text-sm text-ink/55">Confirm details from your photo or manual entry. Suggestions are only draft tags.</p>
            {statusText && <p className="mt-3 rounded-2xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink/65">{statusText}</p>}
            <div className="mt-5 flex flex-wrap gap-2">{chips.map((chip) => <ConfirmChip key={chip}>{chip}</ConfirmChip>)}</div>
            <div className="mt-6 grid gap-3 md:grid-cols-2">
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Name<input className="mt-2 w-full bg-transparent text-ink outline-none" value={form.title} onChange={(e) => update("title", e.target.value)} /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Category<select className="mt-2 w-full bg-transparent text-ink outline-none" value={form.category} onChange={(e) => update("category", e.target.value)}><option value="saree">Saree</option><option value="fabric">Fabric</option><option value="lehenga">Lehenga</option><option value="dupatta">Dupatta</option><option value="blouse">Blouse</option><option value="ghagra set">Ghagra set</option></select></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Color / note<input className="mt-2 w-full bg-transparent text-ink outline-none" value={form.color} onChange={(e) => update("color", e.target.value)} /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Fall<select className="mt-2 w-full bg-transparent text-ink outline-none" value={form.fall} onChange={(e) => update("fall", e.target.value)}><option>None</option><option>Light</option><option>Medium</option><option>Heavy</option></select></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Price<input className="mt-2 w-full bg-transparent text-ink outline-none" inputMode="numeric" value={form.price} onChange={(e) => update("price", e.target.value)} aria-label="Price" /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Quantity<input className="mt-2 w-full bg-transparent text-ink outline-none" inputMode="numeric" value={form.quantity} onChange={(e) => update("quantity", e.target.value)} /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Supplier<select className="mt-2 w-full bg-transparent text-ink outline-none" value={form.supplierId} onChange={(e) => update("supplierId", e.target.value)}>{s.parties.filter((p) => p.party_type !== "customer").map((p)=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Supplier item code<input className="mt-2 w-full bg-transparent text-ink outline-none" value={form.supplierItemCode} onChange={(e) => update("supplierItemCode", e.target.value)} placeholder="UP1-442" /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Designer code<input className="mt-2 w-full bg-transparent text-ink outline-none" value={form.designerCode} onChange={(e) => update("designerCode", e.target.value)} placeholder="AV" /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Design number<input className="mt-2 w-full bg-transparent text-ink outline-none" value={form.designNumber} onChange={(e) => update("designNumber", e.target.value)} placeholder="1042" /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Piece serial<input className="mt-2 w-full bg-transparent text-ink outline-none" value={form.pieceSerial} onChange={(e) => update("pieceSerial", e.target.value)} placeholder="001" /></label>
              <label className="rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Location<select className="mt-2 w-full bg-transparent text-ink outline-none" value={form.locationId} onChange={(e) => update("locationId", e.target.value)}>{s.locations.map((l)=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
              <button onClick={() => openPicker("product_photo", "file")} className="rounded-2xl bg-sageSoft p-3 text-left text-sm font-bold text-ink/55">Add/change photo evidence<p className="mt-2 text-ink">{uploaded ? uploaded.name : "Tap to attach"}</p></button>
            </div>
            <label className="mt-3 block rounded-2xl bg-sageSoft p-3 text-sm font-bold text-ink/55">Notes<textarea className="mt-2 min-h-20 w-full bg-transparent text-ink outline-none" value={form.notes} onChange={(e) => update("notes", e.target.value)} aria-label="Supplier notes, fabric expectation, damage" /></label>
            <div className="mt-6">
              <button onClick={saveInward} disabled={saving} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-sage px-4 text-sm font-medium text-white shadow-sm disabled:opacity-60">
                {saving && <Loader2 size={16} className="animate-spin" />}
                {saving ? "Saving inward..." : "Confirm and Save"}
              </button>
            </div>
          </SoftCard>
        </section>
      </div>}

      {step === "saved" && saved && <SoftCard className="mx-auto max-w-xl text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-3xl bg-sage text-white"><Check size={26}/></div>
        <h2 className="mt-4 font-display text-3xl text-ink">Product saved</h2>
        <p className="mt-2 text-sm text-ink/60">Stock, inward entry, accounting row, photo evidence, barcode, activity event, and WhatsApp notification were created.</p>
        <div className="mt-4 grid gap-2 text-left">
          <div className="rounded-2xl bg-sageSoft p-3">
            <div className="flex items-center gap-2 text-sm font-black text-ink/55"><Barcode size={16} /> Item codes</div>
            <p className="mt-2 font-mono text-sm font-black text-ink">{saved.businessProductCode || saved.internalCode}</p>
            <p className="mt-1 font-mono text-sm text-ink/65">Barcode: {saved.barcode}</p>
            <p className="mt-1 font-mono text-sm text-ink/65">SKU: {saved.palkiSku || "Not generated"}</p>
          </div>
          <div className="rounded-2xl bg-sageSoft p-3">
            <div className="flex items-center gap-2 text-sm font-black text-ink/55"><ReceiptText size={16} /> Posted records</div>
            <p className="mt-2 text-sm font-bold text-ink/65">Purchase {saved.purchaseId} · Stock {saved.inventoryUnitId}</p>
            <p className="mt-1 text-sm font-bold text-ink/65">Movement {saved.movementId} · Accounting {saved.accountingId}</p>
            <p className="mt-1 text-sm font-bold text-ink/65">Media {saved.mediaId || "Manual entry"} · Board {saved.notificationBoardId || "No board"}</p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href={`/products/${saved.productId}`} className="inline-flex min-h-10 items-center rounded-md bg-sage px-3 text-sm font-black text-white">Open product</Link>
          <Link href={`/print/barcode/${saved.productId}`} className="inline-flex min-h-10 items-center rounded-md bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-border">Print barcode</Link>
          <button onClick={() => { setSaved(null); setUploaded(null); setStep("choose"); }} className="inline-flex min-h-10 items-center rounded-md bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-border">Add another</button>
        </div>
      </SoftCard>}
    </div>
  );
}
