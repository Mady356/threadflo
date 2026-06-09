"use client";

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { Barcode, Bell, Camera, FileText, FileUp, Plus, Printer, ReceiptText, RotateCcw, Save, Search, Sparkles, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/os/EmptyState";
import { EvidenceMediaCard } from "@/components/os/EvidenceMediaCard";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel } from "@/lib/os-format";
import { extractInvoiceFields } from "@/lib/os-ai";
import { useOSStore } from "@/lib/os-store";
import { createProductId, productCodesFromId } from "@/lib/product-ids";
import type { MediaPurpose, ProductMedia } from "@/lib/os-types";

const tabs = ["inventory_master", "purchases", "returns", "debit", "credit", "analysis"] as const;
type PurchaseTab = typeof tabs[number];
type PurchaseAttachmentDraft = { file: File; dataUrl: string; name: string; mediaType: ProductMedia["media_type"]; purpose: MediaPurpose };
type PurchaseDraftLine = { id: string; supplierCode: string; description: string; category: string; productId: string; internalCode: string; quantity: string; unit: string; rate: string; hsnCode: string; gstRate: string; locationId: string };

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

const draftLine = (locationId: string, index = 1): PurchaseDraftLine => ({
  id: `line-${Date.now()}-${index}`,
  supplierCode: "",
  description: "",
  category: "saree",
  productId: "",
  internalCode: "",
  quantity: "1",
  unit: "pcs",
  rate: "0",
  hsnCode: "",
  gstRate: "12",
  locationId,
});

export default function PurchasePage() {
  const s = useOSStore();
  const invoiceInputRef = useRef<HTMLInputElement>(null);
  const ewayInputRef = useRef<HTMLInputElement>(null);
  const returnPhotoInputRef = useRef<HTMLInputElement>(null);
  const debitPhotoInputRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<PurchaseTab>("inventory_master");
  const [inventorySearch, setInventorySearch] = useState("");
  const [codeCategory, setCodeCategory] = useState("saree");
  const [purchaseForm, setPurchaseForm] = useState({
    supplierId: s.parties.find((p) => p.party_type === "supplier")?.id || s.parties[0]?.id || "",
    companyEntityId: s.activeEntityId,
    invoiceNumber: "",
    invoiceDate: new Date().toISOString().slice(0, 10),
    supplierGstin: s.parties.find((p) => p.party_type === "supplier")?.gstin || "",
    buyerGstin: s.companyEntities.find((entity) => entity.id === s.activeEntityId)?.gstin || "",
    notes: "",
  });
  const [purchaseAttachments, setPurchaseAttachments] = useState<PurchaseAttachmentDraft[]>([]);
  const [entryLines, setEntryLines] = useState<PurchaseDraftLine[]>(() => [draftLine(s.locations[0]?.id || "", 1), draftLine(s.locations[0]?.id || "", 2)]);
  const [purchaseStatus, setPurchaseStatus] = useState("");
  const [savingPurchase, setSavingPurchase] = useState(false);
  const [savedPurchase, setSavedPurchase] = useState<Awaited<ReturnType<typeof s.createPurchaseEntryFromInvoice>> | null>(null);
  const [returnForm, setReturnForm] = useState({
    purchaseId: s.purchases[0]?.id || "",
    itemCode: s.purchaseLines[0]?.internal_code || s.purchaseLines[0]?.supplier_code || "",
    quantity: "1",
    reason: "Quality/quantity mismatch",
  });
  const [debitForm, setDebitForm] = useState({
    purchaseId: s.purchases[0]?.id || "",
    itemCode: s.purchaseLines[0]?.internal_code || s.purchaseLines[0]?.supplier_code || "",
    quantity: "1",
    amount: "",
    reason: "Supplier rate/quality adjustment",
  });
  const [returnPhoto, setReturnPhoto] = useState<PurchaseAttachmentDraft | null>(null);
  const [debitPhoto, setDebitPhoto] = useState<PurchaseAttachmentDraft | null>(null);
  const [returnStatus, setReturnStatus] = useState("");
  const [debitStatus, setDebitStatus] = useState("");
  const [savedReturn, setSavedReturn] = useState<Awaited<ReturnType<typeof s.createPurchaseReturnEntry>> | null>(null);
  const [savedDebit, setSavedDebit] = useState<Awaited<ReturnType<typeof s.createDebitNoteEntry>> | null>(null);
  const pending = s.purchases.filter((p) => p.status === "pending_review");
  const nextProductId = createProductId(s.products, s.activeEntityId, codeCategory, codeCategory);
  const nextCodes = productCodesFromId(nextProductId);
  const inventoryRows = useMemo(() => {
    const query = inventorySearch.trim().toLowerCase();
    return s.products
      .slice()
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .filter((product) => {
        if (!query) return true;
        const supplier = s.parties.find((party) => party.id === product.supplier_id)?.name || "";
        const location = s.locations.find((loc) => loc.id === product.current_location_id)?.name || "";
        return [
          product.id,
          product.barcode,
          product.palki_sku,
          product.title,
          product.category,
          product.color_note,
          product.price_band,
          supplier,
          location,
        ].some((value) => String(value || "").toLowerCase().includes(query));
      });
  }, [inventorySearch, s.locations, s.parties, s.products]);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as PurchaseTab | null;
    if (value && tabs.includes(value)) setTab(value);
  }, []);
  const changeTab = (next: PurchaseTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/purchase?tab=${next}`);
  };
  const updatePurchaseForm = (key: keyof typeof purchaseForm, value: string) => setPurchaseForm((current) => {
    if (key === "supplierId") {
      const supplier = s.parties.find((party) => party.id === value);
      return { ...current, supplierId: value, supplierGstin: supplier?.gstin || current.supplierGstin };
    }
    if (key === "companyEntityId") {
      const entity = s.companyEntities.find((item) => item.id === value);
      return { ...current, companyEntityId: value, buyerGstin: entity?.gstin || current.buyerGstin };
    }
    return { ...current, [key]: value };
  });
  const updateLine = (lineId: string, key: keyof PurchaseDraftLine, value: string) => setEntryLines((lines) => lines.map((line) => {
    if (line.id !== lineId) return line;
    if (key === "productId") {
      const product = s.products.find((item) => item.id === value);
      if (!product) return { ...line, productId: "", internalCode: "" };
      return { ...line, productId: value, internalCode: product.id, description: line.description || product.title, category: product.category };
    }
    return { ...line, [key]: value };
  }));
  const addEntryLine = () => setEntryLines((lines) => [...lines, draftLine(s.locations[0]?.id || "", lines.length + 1)]);
  const removeEntryLine = (lineId: string) => setEntryLines((lines) => lines.length > 1 ? lines.filter((line) => line.id !== lineId) : lines);
  const lineTaxable = (line: PurchaseDraftLine) => Number(line.quantity || 0) * Number(line.rate || 0);
  const lineTax = (line: PurchaseDraftLine) => lineTaxable(line) * Number(line.gstRate || 0) / 100;
  const purchaseSubtotal = Math.round(entryLines.reduce((sum, line) => sum + lineTaxable(line), 0) * 100) / 100;
  const purchaseTax = Math.round(entryLines.reduce((sum, line) => sum + lineTax(line), 0) * 100) / 100;
  const purchaseTotal = Math.round((purchaseSubtotal + purchaseTax) * 100) / 100;

  const handlePurchaseAttachment = async (event: ChangeEvent<HTMLInputElement>, purpose: MediaPurpose) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPurchaseStatus("Reading attachment...");
    const dataUrl = await fileToDataUrl(file);
    const mediaType = mediaTypeFor(file);
    setPurchaseAttachments((items) => [...items, { file, dataUrl, name: file.name, mediaType, purpose }]);
    if (purpose === "invoice" && mediaType === "image") {
      setPurchaseStatus("Autofilling invoice where possible...");
      const result = await extractInvoiceFields(`draft-${Date.now()}`, dataUrl, file.name);
      setPurchaseForm((current) => ({
        ...current,
        invoiceNumber: result.invoice_number || current.invoiceNumber,
        invoiceDate: result.invoice_date || current.invoiceDate,
        supplierGstin: result.gstin_supplier || current.supplierGstin,
        buyerGstin: result.gstin_buyer || current.buyerGstin,
        notes: result.notes || current.notes,
      }));
      if (result.line_items?.length) {
        setEntryLines(result.line_items.map((item, index) => {
          const row = item as Record<string, unknown>;
          return {
            ...draftLine(s.locations[0]?.id || "", index + 1),
            supplierCode: String(row.supplier_code || row.item_code || ""),
            description: String(row.raw_description || row.description || ""),
            quantity: String(row.quantity || "1"),
            unit: String(row.unit || "pcs"),
            rate: String(row.rate || "0"),
            hsnCode: String(row.hsn_code || ""),
            gstRate: String(row.gst_rate || "12"),
          };
        }));
      }
      setPurchaseStatus(result.status === "extracted" ? "OCR suggestions filled. Review before posting." : "OCR did not extract fields. Manual purchase entry remains ready.");
    } else {
      setPurchaseStatus(`${purpose === "invoice" ? "Invoice" : "E-way bill"} attached.`);
    }
  };

  const savePurchaseEntry = async () => {
    setSavingPurchase(true);
    setPurchaseStatus("Posting purchase entry, stock, accounting, attachments, and message board...");
    try {
      const storedAttachments = await Promise.all(purchaseAttachments.map(async (attachment) => {
        const formData = new FormData();
        formData.append("file", attachment.file);
        const response = await fetch("/api/uploads", { method: "POST", body: formData });
        if (!response.ok) throw new Error("Attachment upload failed");
        const saved = await response.json() as { url?: string };
        return { media_url: saved.url || attachment.dataUrl, media_type: attachment.mediaType, purpose: attachment.purpose, file_name: attachment.name };
      }));
      const result = await s.createPurchaseEntryFromInvoice({
        supplier_id: purchaseForm.supplierId,
        company_entity_id: purchaseForm.companyEntityId,
        invoice_number: purchaseForm.invoiceNumber,
        invoice_date: purchaseForm.invoiceDate,
        gstin_supplier: purchaseForm.supplierGstin,
        gstin_buyer: purchaseForm.buyerGstin,
        notes: purchaseForm.notes,
        attachments: storedAttachments,
        lines: entryLines.map((line) => ({
          supplier_code: line.supplierCode,
          raw_description: line.description,
          category: line.category,
          product_id: line.productId || null,
          internal_code: line.internalCode || null,
          quantity: Number(line.quantity),
          unit: line.unit,
          rate: Number(line.rate),
          hsn_code: line.hsnCode,
          gst_rate: Number(line.gstRate),
          location_id: line.locationId,
        })),
      });
      setSavedPurchase(result);
      setPurchaseStatus(`Posted purchase entry ${result.purchaseId}. ${result.lineCount} items, ${result.newProductCount} new item-master records.`);
    } finally {
      setSavingPurchase(false);
    }
  };
  const lookupPurchaseLine = (purchaseId: string, itemCode: string) => {
    const code = itemCode.trim().toLowerCase();
    return s.purchaseLines.filter((line) => line.purchase_entry_id === purchaseId).find((line) => {
      const product = s.products.find((item) => item.id === line.product_id);
      return [line.product_id, line.internal_code, line.supplier_code, product?.barcode, product?.palki_sku].some((value) => String(value || "").toLowerCase() === code);
    }) || s.purchaseLines.find((line) => line.purchase_entry_id === purchaseId) || null;
  };
  const returnLine = lookupPurchaseLine(returnForm.purchaseId, returnForm.itemCode);
  const debitLine = lookupPurchaseLine(debitForm.purchaseId, debitForm.itemCode);
  const returnPurchase = s.purchases.find((purchase) => purchase.id === returnForm.purchaseId);
  const debitPurchase = s.purchases.find((purchase) => purchase.id === debitForm.purchaseId);

  const handleReturnProof = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    setReturnPhoto({ file, dataUrl, name: file.name, mediaType: mediaTypeFor(file), purpose: "other" });
    setReturnStatus("Return proof attached.");
  };
  const handleDebitProof = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    setDebitPhoto({ file, dataUrl, name: file.name, mediaType: mediaTypeFor(file), purpose: "other" });
    setDebitStatus("Debit note proof attached.");
  };
  const storeProof = async (proof: PurchaseAttachmentDraft | null) => {
    if (!proof) return null;
    const formData = new FormData();
    formData.append("file", proof.file);
    const response = await fetch("/api/uploads", { method: "POST", body: formData });
    if (!response.ok) throw new Error("Proof upload failed");
    const saved = await response.json() as { url?: string };
    return { media_url: saved.url || proof.dataUrl, media_type: proof.mediaType, file_name: proof.name };
  };
  const postPurchaseReturn = async () => {
    setReturnStatus("Posting purchase return, accounting row, proof, and board notification...");
    const proof = await storeProof(returnPhoto);
    const result = s.createPurchaseReturnEntry({
      purchase_entry_id: returnForm.purchaseId,
      item_code: returnForm.itemCode,
      reason: returnForm.reason,
      quantity: Number(returnForm.quantity),
      media_url: proof?.media_url,
      media_type: proof?.media_type,
      file_name: proof?.file_name,
    });
    setSavedReturn(result);
    setReturnStatus(result ? `Posted purchase return ${result.returnId}. Accounting ${result.accountingId}.` : "Could not post return. Check purchase invoice and item code.");
  };
  const postDebitNote = async () => {
    setDebitStatus("Posting debit note, accounting row, proof, and board notification...");
    const proof = await storeProof(debitPhoto);
    const result = s.createDebitNoteEntry({
      purchase_entry_id: debitForm.purchaseId,
      item_code: debitForm.itemCode,
      reason: debitForm.reason,
      quantity: Number(debitForm.quantity),
      amount: debitForm.amount ? Number(debitForm.amount) : null,
      media_url: proof?.media_url,
      media_type: proof?.media_type,
      file_name: proof?.file_name,
    });
    setSavedDebit(result);
    setDebitStatus(result ? `Posted debit note ${result.noteId}. Accounting ${result.accountingId}.` : "Could not post debit note. Check purchase invoice and item code.");
  };

  return (
    <div>
      <WorkspaceHeader title="Purchase" purpose="Goods came in. Record, code, tag, and put them into stock." icon={ReceiptText} metrics={[
        { label: "Need Review", value: pending.length, tone: "warning" },
        { label: "Invoices", value: s.purchases.length, tone: "active" },
        { label: "Returns", value: s.purchaseReturns.length, tone: "danger" },
        { label: "Notes", value: s.debitCreditNotes.length, tone: "neutral" },
        { label: "Inward", value: s.movements.filter((m) => m.movement_type === "inward").length, tone: "success" },
      ]} action={<Link href="/add" className="rounded-full bg-ink px-4 py-2 text-sm font-black text-white">New purchase entry</Link>} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{x === "inventory_master" ? "Inventory Master" : x === "purchases" ? "Purchases" : x === "returns" ? "Purchase Returns" : x === "debit" ? "Debit Notes" : x === "credit" ? "Credit Notes" : "Analysis"}</button>)}</div>

      {tab === "inventory_master" && <section className="grid gap-4 xl:grid-cols-[0.85fr_1.15fr]">
        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xl font-black">Inventory Master</h3>
                <p className="mt-1 text-sm text-ink/55">First-phase intake: photo/manual attributes, unique item code, barcode, stock, accounting, and WhatsApp notification.</p>
              </div>
              <StatusBadge value="phase 1 pipeline" />
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <Link href="/add" className="rounded-2xl bg-leaf p-4 font-black text-white"><Camera size={18}/><span className="mt-2 block">Add product / fabric photo</span></Link>
              <Link href={`/print/barcode-labels/${inventoryRows[0]?.id || s.products[0]?.id || "prod-1"}`} className="rounded-2xl bg-mist p-4 font-black text-ink"><Printer size={18}/><span className="mt-2 block">Print selected barcode</span></Link>
            </div>
          </div>

          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <h3 className="text-lg font-black">Next unique item code</h3>
            <p className="mt-1 text-sm text-ink/55">Codes are generated from entity + category + next sequence, then posted to product, purchase line, stock unit, and barcode label.</p>
            <label className="mt-4 block rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Category for preview<select className="mt-2 w-full bg-transparent text-ink outline-none" value={codeCategory} onChange={(e) => setCodeCategory(e.target.value)}><option value="saree">Saree</option><option value="fabric">Fabric</option><option value="lehenga">Lehenga</option><option value="dupatta">Dupatta</option><option value="blouse">Blouse</option><option value="ghagra set">Ghagra set</option></select></label>
            <div className="mt-3 rounded-2xl bg-ink p-4 text-white">
              <p className="text-xs font-bold text-white/55">Internal item code</p>
              <p className="mt-1 font-mono text-lg font-black">{nextCodes.internalCode}</p>
              <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                <div><p className="text-white/55">Barcode</p><p className="font-mono font-black">{nextCodes.barcode}</p></div>
                <div><p className="text-white/55">SKU</p><p className="font-mono font-black">{nextCodes.palkiSku}</p></div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <h3 className="text-lg font-black">Pipeline posts to</h3>
            <div className="mt-3 grid gap-2">
              {[
                ["Product master", `${s.products.length} product records`],
                ["Media evidence", `${s.media.length} uploaded/linked files`],
                ["Inventory units", `${s.inventoryUnits.length} stock units`],
                ["Stock movement", `${s.movements.filter((m) => m.movement_type === "inward").length} inward movements`],
                ["Accounting", `${s.accounting.filter((a) => a.transaction_type === "purchase").length} purchase rows`],
                ["WhatsApp board", `${s.boardMessages.filter((m) => m.linked_product_id).length} linked messages`],
              ].map(([label, value]) => <div key={label} className="flex items-center justify-between rounded-xl bg-mist px-3 py-2"><span className="text-sm font-black">{label}</span><span className="text-xs font-bold text-ink/55">{value}</span></div>)}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <div className="grid gap-3 md:grid-cols-[1fr_auto]">
              <label className="flex min-h-12 items-center gap-2 rounded-2xl bg-mist px-3 text-sm font-bold text-ink/55"><Search size={17}/><input value={inventorySearch} onChange={(e) => setInventorySearch(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none" placeholder="Search item code, barcode, supplier, colour, attribute, recency" /></label>
              <Link href="/add" className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-ink px-4 text-sm font-black text-white">New inward</Link>
            </div>
            <div className="mt-4 grid gap-3">
              {inventoryRows.slice(0, 8).map((product) => {
                const unit = s.inventoryUnits.find((u) => u.product_id === product.id);
                const purchaseLine = s.purchaseLines.find((line) => line.product_id === product.id);
                const purchase = purchaseLine ? s.purchases.find((entry) => entry.id === purchaseLine.purchase_entry_id) : null;
                const accounting = purchase ? s.accounting.find((entry) => entry.related_entity_id === purchase.id) : null;
                const productMedia = s.media.find((media) => media.product_id === product.id);
                const notification = s.boardMessages.find((message) => message.linked_product_id === product.id);
                return <article key={product.id} className="grid gap-3 rounded-2xl bg-mist p-3 md:grid-cols-[96px_1fr_auto]">
                  <div className="overflow-hidden rounded-xl bg-white">
                    {productMedia?.media_type === "image" && productMedia.media_url && !productMedia.media_url.startsWith("mock://") ? <img src={productMedia.media_url} alt={product.title} className="aspect-square h-full w-full object-cover" /> : <div className="flex aspect-square items-center justify-center text-ink/45"><Camera size={28}/></div>}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><StatusBadge value={product.status} />{accounting && <StatusBadge value="accounting posted" />}{notification && <StatusBadge value="notified" />}</div>
                    <h4 className="mt-2 truncate text-lg font-black">{product.title}</h4>
                    <p className="mt-1 text-sm text-ink/55">{product.category} · {product.color_note} · {s.parties.find((party) => party.id === product.supplier_id)?.name || "Supplier pending"}</p>
                    <div className="mt-2 grid gap-1 text-xs font-bold text-ink/55 sm:grid-cols-2">
                      <p className="font-mono">Item: {product.id}</p>
                      <p className="font-mono">Barcode: {product.barcode || unit?.barcode || "Pending"}</p>
                      <p>Location: {s.locations.find((location) => location.id === product.current_location_id)?.name || "Pending"}</p>
                      <p>Purchase: {purchase?.invoice_number || "Manual / pending invoice"}</p>
                    </div>
                  </div>
                  <div className="flex flex-row gap-2 md:flex-col">
                    <Link href={`/products/${product.id}`} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Open</Link>
                    <Link href={`/print/barcode-labels/${product.id}`} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10"><Barcode size={16}/></Link>
                  </div>
                </article>;
              })}
              {inventoryRows.length === 0 && <EmptyState title="No inventory matched" body="Try item code, barcode, supplier, colour, category, or recent item text." />}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {s.movements.filter((m) => m.movement_type === "inward").slice(0, 4).map((m) => <div key={m.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="inventory inward" /><p className="mt-3 font-black">{s.products.find((p) => p.id === m.product_id)?.title}</p><p className="text-sm text-ink/55">To {s.locations.find((l) => l.id === m.to_location_id)?.name} · Qty {m.quantity}</p></div>)}
            {s.boardMessages.filter((m) => m.linked_product_id).slice(0, 2).map((m) => <div key={m.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><Bell size={18}/><p className="mt-3 font-black">Notification posted</p><p className="text-sm text-ink/55">{m.text}</p></div>)}
          </div>
        </div>
      </section>}

      {tab === "purchases" && <section className="space-y-4">
        <input ref={invoiceInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handlePurchaseAttachment(event, "invoice")} />
        <input ref={ewayInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handlePurchaseAttachment(event, "other")} />

        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-xl font-black">Purchase Entry</h3>
              <p className="mt-1 text-sm text-ink/55">Accounting-format invoice entry. One supplier invoice can contain many items, each mapped to item master and godown.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <QuickActionButton icon={FileUp} tone="light" onClick={() => invoiceInputRef.current?.click()}>Invoice photograph</QuickActionButton>
              <QuickActionButton icon={FileText} tone="light" onClick={() => ewayInputRef.current?.click()}>E-way bill</QuickActionButton>
              <QuickActionButton icon={Save} tone="success" onClick={savePurchaseEntry}>{savingPurchase ? "Posting..." : "Post entry"}</QuickActionButton>
            </div>
          </div>
          {purchaseStatus && <p className="mt-3 rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/65">{purchaseStatus}</p>}

          <div className="mt-4 grid gap-3 lg:grid-cols-4">
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Supplier<select className="mt-2 w-full bg-transparent text-ink outline-none" value={purchaseForm.supplierId} onChange={(event) => updatePurchaseForm("supplierId", event.target.value)}>{s.parties.filter((party) => party.party_type === "supplier").map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Receiving entity<select className="mt-2 w-full bg-transparent text-ink outline-none" value={purchaseForm.companyEntityId} onChange={(event) => updatePurchaseForm("companyEntityId", event.target.value)}>{s.companyEntities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Invoice no.<input className="mt-2 w-full bg-transparent text-ink outline-none" value={purchaseForm.invoiceNumber} onChange={(event) => updatePurchaseForm("invoiceNumber", event.target.value)} placeholder="Supplier invoice number" /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Invoice date<input type="date" className="mt-2 w-full bg-transparent text-ink outline-none" value={purchaseForm.invoiceDate} onChange={(event) => updatePurchaseForm("invoiceDate", event.target.value)} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Supplier GSTIN<input className="mt-2 w-full bg-transparent font-mono text-ink outline-none" value={purchaseForm.supplierGstin} onChange={(event) => updatePurchaseForm("supplierGstin", event.target.value)} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Buyer GSTIN<input className="mt-2 w-full bg-transparent font-mono text-ink outline-none" value={purchaseForm.buyerGstin} onChange={(event) => updatePurchaseForm("buyerGstin", event.target.value)} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55 lg:col-span-2">Notes<input className="mt-2 w-full bg-transparent text-ink outline-none" value={purchaseForm.notes} onChange={(event) => updatePurchaseForm("notes", event.target.value)} placeholder="Transport, gate entry, payment note" /></label>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {purchaseAttachments.map((attachment) => <div key={attachment.name + attachment.purpose} className="rounded-2xl bg-mist p-3"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-black">{formatHumanLabel(attachment.purpose)}</p><p className="text-sm text-ink/55">{attachment.name}</p></div><StatusBadge value={attachment.mediaType} /></div></div>)}
            {purchaseAttachments.length === 0 && <div className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Attach invoice photograph first. OCR will fill whatever it can, then you review the sheet.</div>}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl bg-white shadow-satva ring-1 ring-ink/5">
          <div className="flex items-center justify-between gap-3 border-b border-ink/10 p-4">
            <div>
              <h3 className="text-lg font-black">Item Details</h3>
              <p className="text-sm text-ink/55">Supplier code is mapped to business item code. Blank/new item codes create item-master records when posted.</p>
            </div>
            <QuickActionButton icon={Plus} tone="light" onClick={addEntryLine}>Add line</QuickActionButton>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1180px] border-collapse text-sm">
              <thead className="bg-mist text-left text-xs uppercase text-ink/55">
                <tr>
                  <th className="px-3 py-3">Supplier Item Code</th>
                  <th className="px-3 py-3">Item Description</th>
                  <th className="px-3 py-3">Business Item Code</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">UOM</th>
                  <th className="px-3 py-3 text-right">Qty</th>
                  <th className="px-3 py-3 text-right">Rate</th>
                  <th className="px-3 py-3">HSN</th>
                  <th className="px-3 py-3 text-right">GST %</th>
                  <th className="px-3 py-3">Godown</th>
                  <th className="px-3 py-3 text-right">Line Total</th>
                  <th className="px-3 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {entryLines.map((line) => {
                  const selectedProduct = s.products.find((product) => product.id === line.productId);
                  const previewCode = line.internalCode || productCodesFromId(createProductId(s.products, purchaseForm.companyEntityId, line.category, line.category)).internalCode;
                  return <tr key={line.id} className="border-t border-ink/10 align-top">
                    <td className="p-2"><input className="min-h-10 w-full rounded-lg bg-mist px-2 font-mono outline-none" value={line.supplierCode} onChange={(event) => updateLine(line.id, "supplierCode", event.target.value)} placeholder="RT-BLU-77" /></td>
                    <td className="p-2"><input className="min-h-10 w-full rounded-lg bg-mist px-2 outline-none" value={line.description} onChange={(event) => updateLine(line.id, "description", event.target.value)} placeholder="Full item name from invoice" /></td>
                    <td className="p-2">
                      <select className="min-h-10 w-full rounded-lg bg-mist px-2 font-mono outline-none" value={line.productId} onChange={(event) => updateLine(line.id, "productId", event.target.value)}>
                        <option value="">Create new: {previewCode}</option>
                        {s.products.map((product) => <option key={product.id} value={product.id}>{product.id} · {product.title}</option>)}
                      </select>
                      <p className="mt-1 text-[11px] font-bold text-ink/45">{selectedProduct ? "Existing item master" : "Will add to item master"}</p>
                    </td>
                    <td className="p-2"><select className="min-h-10 w-full rounded-lg bg-mist px-2 outline-none" value={line.category} onChange={(event) => updateLine(line.id, "category", event.target.value)}><option value="saree">Saree</option><option value="fabric">Fabric</option><option value="lehenga">Lehenga</option><option value="dupatta">Dupatta</option><option value="blouse">Blouse</option><option value="ghagra set">Ghagra set</option></select></td>
                    <td className="p-2"><input className="min-h-10 w-20 rounded-lg bg-mist px-2 outline-none" value={line.unit} onChange={(event) => updateLine(line.id, "unit", event.target.value)} /></td>
                    <td className="p-2"><input className="min-h-10 w-20 rounded-lg bg-mist px-2 text-right outline-none" inputMode="decimal" value={line.quantity} onChange={(event) => updateLine(line.id, "quantity", event.target.value)} /></td>
                    <td className="p-2"><input className="min-h-10 w-24 rounded-lg bg-mist px-2 text-right outline-none" inputMode="decimal" value={line.rate} onChange={(event) => updateLine(line.id, "rate", event.target.value)} /></td>
                    <td className="p-2"><input className="min-h-10 w-24 rounded-lg bg-mist px-2 outline-none" value={line.hsnCode} onChange={(event) => updateLine(line.id, "hsnCode", event.target.value)} placeholder="5407" /></td>
                    <td className="p-2"><input className="min-h-10 w-20 rounded-lg bg-mist px-2 text-right outline-none" inputMode="decimal" value={line.gstRate} onChange={(event) => updateLine(line.id, "gstRate", event.target.value)} /></td>
                    <td className="p-2"><select className="min-h-10 w-full rounded-lg bg-mist px-2 outline-none" value={line.locationId} onChange={(event) => updateLine(line.id, "locationId", event.target.value)}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></td>
                    <td className="p-2 text-right font-black">Rs {(Math.round((lineTaxable(line) + lineTax(line)) * 100) / 100).toLocaleString("en-IN")}</td>
                    <td className="p-2"><button onClick={() => removeEntryLine(line.id)} className="grid h-10 w-10 place-items-center rounded-lg bg-mist text-ink/55"><Trash2 size={16}/></button></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 border-t border-ink/10 p-4 md:grid-cols-[1fr_320px]">
            <div className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60"><Sparkles size={17}/><p className="mt-2">OCR suggestions are draft only. The posted purchase entry is this reviewed sheet with accounting headers and line values.</p></div>
            <div className="rounded-2xl bg-ink p-4 text-white">
              <div className="flex justify-between text-sm"><span>Taxable value</span><strong>Rs {purchaseSubtotal.toLocaleString("en-IN")}</strong></div>
              <div className="mt-2 flex justify-between text-sm"><span>GST</span><strong>Rs {purchaseTax.toLocaleString("en-IN")}</strong></div>
              <div className="mt-3 flex justify-between border-t border-white/20 pt-3 text-lg"><span>Total</span><strong>Rs {purchaseTotal.toLocaleString("en-IN")}</strong></div>
            </div>
          </div>
        </div>

        {savedPurchase && <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="text-lg font-black">Purchase entry posted</h3><p className="text-sm text-ink/55">{savedPurchase.lineCount} items · {savedPurchase.newProductCount} new item-master records · Accounting {savedPurchase.accountingId}</p></div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/print/purchase-entry/${savedPurchase.purchaseId}`} className="inline-flex min-h-10 items-center rounded-md bg-ink px-3 text-sm font-black text-white">Print purchase entry</Link>
              {savedPurchase.barcodeProductIds.slice(0, 1).map((productId) => <Link key={productId} href={`/print/barcode-labels/${productId}`} className="inline-flex min-h-10 items-center rounded-md bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print barcodes</Link>)}
              <Link href="/messages" className="inline-flex min-h-10 items-center rounded-md bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Open board</Link>
            </div>
          </div>
        </div>}

        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <h3 className="mb-3 text-xl font-black">Posted purchase entries</h3>
            <div className="space-y-3">{s.purchases.slice(0, 5).map((purchase) => <div key={purchase.id} className="rounded-2xl bg-mist p-3"><div className="flex items-start justify-between gap-3"><div><p className="font-black">{purchase.invoice_number || "Draft invoice"}</p><p className="text-sm text-ink/55">{s.parties.find((x) => x.id === purchase.supplier_id)?.name} · Rs {purchase.total.toLocaleString("en-IN")}</p></div><StatusBadge value={purchase.status} /></div><div className="mt-3 flex flex-wrap gap-2"><Link href={`/print/purchase-entry/${purchase.id}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print</Link><Link href={`/print/barcode-labels/${s.purchaseLines.find((line) => line.purchase_entry_id === purchase.id)?.product_id || s.products[0]?.id}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Barcodes</Link></div></div>)}</div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <h3 className="mb-3 text-xl font-black">Attachments</h3>
            <div className="grid gap-3 sm:grid-cols-2">{s.media.filter((m) => m.entity_type === "purchase_entry" || m.purpose === "invoice").slice(0, 4).map((m) => <EvidenceMediaCard key={m.id} media={m} />)}</div>
          </div>
        </div>
      </section>}

      {tab === "returns" && <section className="space-y-4">
        <input ref={returnPhotoInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleReturnProof} />
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-xl font-black">Purchase Return</h3><p className="mt-1 text-sm text-ink/55">Business-generated accounting entry for goods going back to supplier. Select original purchase invoice, scan/enter item code, attach proof, then post.</p></div>
            <div className="flex flex-wrap gap-2"><QuickActionButton icon={Camera} tone="light" onClick={() => returnPhotoInputRef.current?.click()}>Return photo</QuickActionButton><QuickActionButton icon={RotateCcw} tone="success" onClick={postPurchaseReturn}>Post return</QuickActionButton></div>
          </div>
          {returnStatus && <p className="mt-3 rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/65">{returnStatus}</p>}
          <div className="mt-4 grid gap-3 lg:grid-cols-4">
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Original purchase invoice<select className="mt-2 w-full bg-transparent text-ink outline-none" value={returnForm.purchaseId} onChange={(event) => setReturnForm((current) => ({ ...current, purchaseId: event.target.value, itemCode: s.purchaseLines.find((line) => line.purchase_entry_id === event.target.value)?.internal_code || "" }))}>{s.purchases.map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.invoice_number || purchase.id}</option>)}</select></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Barcode / item code<input className="mt-2 w-full bg-transparent font-mono text-ink outline-none" value={returnForm.itemCode} onChange={(event) => setReturnForm((current) => ({ ...current, itemCode: event.target.value }))} placeholder="Scan or enter code" /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Quantity<input className="mt-2 w-full bg-transparent text-ink outline-none" inputMode="decimal" value={returnForm.quantity} onChange={(event) => setReturnForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Return reason<input className="mt-2 w-full bg-transparent text-ink outline-none" value={returnForm.reason} onChange={(event) => setReturnForm((current) => ({ ...current, reason: event.target.value }))} /></label>
          </div>
          <div className="mt-4 overflow-x-auto rounded-2xl ring-1 ring-ink/10">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <thead className="bg-mist text-left text-xs uppercase text-ink/55"><tr><th className="px-3 py-3">Supplier</th><th className="px-3 py-3">Supplier Code</th><th className="px-3 py-3">Business Item Code</th><th className="px-3 py-3">Item</th><th className="px-3 py-3">UOM</th><th className="px-3 py-3 text-right">Qty</th><th className="px-3 py-3 text-right">Rate</th><th className="px-3 py-3">HSN</th><th className="px-3 py-3 text-right">GST %</th><th className="px-3 py-3 text-right">Return Value</th></tr></thead>
              <tbody><tr className="border-t border-ink/10"><td className="p-3">{s.parties.find((p) => p.id === returnPurchase?.supplier_id)?.name || "Supplier"}</td><td className="p-3 font-mono">{returnLine?.supplier_code || "-"}</td><td className="p-3 font-mono">{returnLine?.internal_code || returnLine?.product_id || "-"}</td><td className="p-3">{returnLine?.raw_description || "Scan item code"}</td><td className="p-3">{returnLine?.unit || "-"}</td><td className="p-3 text-right">{returnForm.quantity}</td><td className="p-3 text-right">Rs {(returnLine?.rate || 0).toLocaleString("en-IN")}</td><td className="p-3">{returnLine?.hsn_code || "-"}</td><td className="p-3 text-right">{returnLine?.gst_rate || 0}</td><td className="p-3 text-right font-black">Rs {(Math.round((Number(returnForm.quantity || 0) * (returnLine?.rate || 0) * (1 + Number(returnLine?.gst_rate || 0) / 100)) * 100) / 100).toLocaleString("en-IN")}</td></tr></tbody>
            </table>
          </div>
          {returnPhoto && <p className="mt-3 rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60">Proof attached: {returnPhoto.name}</p>}
          {savedReturn && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-mist p-3"><Link href={`/print/purchase-return/${savedReturn.returnId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print purchase return</Link>{savedReturn.productId && <Link href={`/print/barcode-labels/${savedReturn.productId}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print barcode</Link>}<Link href="/messages" className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Open board</Link></div>}
        </div>
        <div className="grid gap-3 md:grid-cols-2">{s.purchaseReturns.map((r) => <div key={r.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={r.status} /><p className="mt-2 font-black">{s.parties.find((p) => p.id === r.supplier_id)?.name}</p><p className="text-sm text-ink/55">{r.internal_code || r.purchase_entry_id} · {r.reason} · Rs {r.total_amount.toLocaleString("en-IN")}</p><div className="mt-3"><Link href={`/print/purchase-return/${r.id}`} className="rounded-md bg-mist px-3 py-2 text-sm font-black text-ink">Print</Link></div></div>)}</div>
      </section>}

      {tab === "debit" && <section className="space-y-4">
        <input ref={debitPhotoInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleDebitProof} />
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-xl font-black">Debit Note</h3><p className="mt-1 text-sm text-ink/55">Same accounting concept as purchase return, used for supplier debit adjustments. Pull original invoice details by item code/barcode.</p></div>
            <div className="flex flex-wrap gap-2"><QuickActionButton icon={Camera} tone="light" onClick={() => debitPhotoInputRef.current?.click()}>Proof photo</QuickActionButton><QuickActionButton icon={FileText} tone="success" onClick={postDebitNote}>Post debit note</QuickActionButton></div>
          </div>
          {debitStatus && <p className="mt-3 rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/65">{debitStatus}</p>}
          <div className="mt-4 grid gap-3 lg:grid-cols-5">
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Original purchase invoice<select className="mt-2 w-full bg-transparent text-ink outline-none" value={debitForm.purchaseId} onChange={(event) => setDebitForm((current) => ({ ...current, purchaseId: event.target.value, itemCode: s.purchaseLines.find((line) => line.purchase_entry_id === event.target.value)?.internal_code || "" }))}>{s.purchases.map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.invoice_number || purchase.id}</option>)}</select></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Barcode / item code<input className="mt-2 w-full bg-transparent font-mono text-ink outline-none" value={debitForm.itemCode} onChange={(event) => setDebitForm((current) => ({ ...current, itemCode: event.target.value }))} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Quantity<input className="mt-2 w-full bg-transparent text-ink outline-none" inputMode="decimal" value={debitForm.quantity} onChange={(event) => setDebitForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Debit amount<input className="mt-2 w-full bg-transparent text-ink outline-none" inputMode="decimal" value={debitForm.amount} onChange={(event) => setDebitForm((current) => ({ ...current, amount: event.target.value }))} placeholder="Blank = line value" /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Reason<input className="mt-2 w-full bg-transparent text-ink outline-none" value={debitForm.reason} onChange={(event) => setDebitForm((current) => ({ ...current, reason: event.target.value }))} /></label>
          </div>
          <div className="mt-4 overflow-x-auto rounded-2xl ring-1 ring-ink/10">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <thead className="bg-mist text-left text-xs uppercase text-ink/55"><tr><th className="px-3 py-3">Supplier</th><th className="px-3 py-3">Supplier Code</th><th className="px-3 py-3">Business Item Code</th><th className="px-3 py-3">Item</th><th className="px-3 py-3">UOM</th><th className="px-3 py-3 text-right">Qty</th><th className="px-3 py-3 text-right">Rate</th><th className="px-3 py-3">HSN</th><th className="px-3 py-3 text-right">GST %</th><th className="px-3 py-3 text-right">Debit Value</th></tr></thead>
              <tbody><tr className="border-t border-ink/10"><td className="p-3">{s.parties.find((p) => p.id === debitPurchase?.supplier_id)?.name || "Supplier"}</td><td className="p-3 font-mono">{debitLine?.supplier_code || "-"}</td><td className="p-3 font-mono">{debitLine?.internal_code || debitLine?.product_id || "-"}</td><td className="p-3">{debitLine?.raw_description || "Scan item code"}</td><td className="p-3">{debitLine?.unit || "-"}</td><td className="p-3 text-right">{debitForm.quantity}</td><td className="p-3 text-right">Rs {(debitLine?.rate || 0).toLocaleString("en-IN")}</td><td className="p-3">{debitLine?.hsn_code || "-"}</td><td className="p-3 text-right">{debitLine?.gst_rate || 0}</td><td className="p-3 text-right font-black">Rs {(Number(debitForm.amount || 0) || Math.round((Number(debitForm.quantity || 0) * (debitLine?.rate || 0) * (1 + Number(debitLine?.gst_rate || 0) / 100)) * 100) / 100).toLocaleString("en-IN")}</td></tr></tbody>
            </table>
          </div>
          {debitPhoto && <p className="mt-3 rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60">Proof attached: {debitPhoto.name}</p>}
          {savedDebit && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-mist p-3"><Link href={`/print/debit-note/${savedDebit.noteId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print debit note</Link>{savedDebit.productId && <Link href={`/print/barcode-labels/${savedDebit.productId}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print barcode</Link>}<Link href="/messages" className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Open board</Link></div>}
        </div>
        <div className="grid gap-3 md:grid-cols-2">{s.debitCreditNotes.filter((n) => n.note_type === "debit").map((n) => <div key={n.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={n.status} /><p className="mt-2 font-black">Debit note · Rs {n.amount.toLocaleString("en-IN")}</p><p className="text-sm text-ink/55">{n.internal_code || n.related_entity_id} · {n.reason}</p><div className="mt-3"><Link href={`/print/debit-note/${n.id}`} className="rounded-md bg-mist px-3 py-2 text-sm font-black text-ink">Print</Link></div></div>)}</div>
      </section>}

      {tab === "credit" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Credit Notes</h3><QuickActionButton icon={FileText} onClick={() => s.createDebitCreditNote("credit")}>Create credit note</QuickActionButton></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.debitCreditNotes.filter((n) => n.note_type === "credit").map((n) => <div key={n.id} className="rounded-2xl bg-mist p-3"><StatusBadge value={n.status} /><p className="mt-2 font-black">Credit note · Rs {n.amount}</p><p className="text-sm text-ink/55">{n.reason}</p></div>)}</div></section>}
      {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Supplier breakdown", "Spend over time", "Top items by spend", "Dead purchase stock", "Return rate by supplier"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Analysis grows from purchase entries and supplier history.</p></div>)}</section>}
    </div>
  );
}
