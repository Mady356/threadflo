"use client";

import { ChangeEvent, use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Camera, FileText, Link2, PackagePlus, RotateCcw, Save, Send, ShoppingBag } from "lucide-react";
import { ActivityTimeline } from "@/components/os/ActivityTimeline";
import { ContextThread } from "@/components/os/ContextThread";
import { LegacyLookupPanel } from "@/components/os/LegacyLookupPanel";
import { ProductJourneyTimeline } from "@/components/os/ProductJourneyTimeline";
import { ProductPhotoStrip } from "@/components/os/ProductPhotoStrip";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { canPerformAction, canViewField, getDefaultRouteForRole, isMakerRole } from "@/lib/persona";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";

const tabs = [
  "Journey",
  "Supplier Documents",
  "Photos & Evidence",
  "Components",
  "Production",
  "Inventory",
  "Sales & Customer",
  "Accounting",
  "Activity",
] as const;

type PassportTab = (typeof tabs)[number];
type SupplierPanel = "invoice" | "link" | "return" | null;
type DocumentDraft = { file: File; dataUrl: string; name: string; mediaType: T.ProductMedia["media_type"] };

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): T.ProductMedia["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

export default function ProductPassport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const s = useOSStore();
  const p = s.products.find((product) => product.id === id);
  const versions = s.getProductVersions(id);
  const currentVersion = versions.at(-1) || null;
  const makerPartyId = s.activeUser.external_party_id;
  const [tab, setTab] = useState<PassportTab>("Journey");
  const [supplierPanel, setSupplierPanel] = useState<SupplierPanel>(null);
  const [supplierStatus, setSupplierStatus] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");
  const [selectedPurchaseLineId, setSelectedPurchaseLineId] = useState("");
  const [invoiceFile, setInvoiceFile] = useState<DocumentDraft | null>(null);
  const [returnFile, setReturnFile] = useState<DocumentDraft | null>(null);
  const invoiceInputRef = useRef<HTMLInputElement>(null);
  const returnInputRef = useRef<HTMLInputElement>(null);

  const firstSupplierId = s.parties.find((party) => ["supplier", "manufacturer"].includes(party.party_type))?.id || s.parties[0]?.id || "";
  const [invoiceForm, setInvoiceForm] = useState({
    supplierId: firstSupplierId,
    invoiceNumber: "",
    invoiceDate: new Date().toISOString().slice(0, 10),
    quantity: "1",
    unit: "pcs",
    rate: "",
    gstRate: "12",
    hsnCode: "",
    notes: "",
  });
  const [returnForm, setReturnForm] = useState({
    quantity: "1",
    unit: "pcs",
    reason: "Quality issue",
    notes: "",
  });

  const assignedJobs = useMemo(() => {
    const productJobs = s.jobs.filter((job) => job.product_id === id);
    if (!isMakerRole(s.activeUser.role)) return productJobs;
    return productJobs.filter((job) => job.assigned_party_id === makerPartyId);
  }, [s.jobs, s.activeUser.role, makerPartyId, id]);
  const makerCanView = !isMakerRole(s.activeUser.role) || assignedJobs.length > 0;
  const visibleTabs = (isMakerRole(s.activeUser.role)
    ? ["Journey", "Photos & Evidence", "Production"]
    : s.activeUser.role === "warehouse"
      ? ["Journey", "Supplier Documents", "Photos & Evidence", "Components", "Production", "Inventory"]
      : s.activeUser.role === "salesperson"
        ? ["Journey", "Photos & Evidence", "Inventory", "Sales & Customer"]
        : s.activeUser.role === "accounts"
          ? ["Journey", "Supplier Documents", "Inventory", "Accounting"]
          : tabs.filter((item) => item !== "Activity" || ["owner", "admin"].includes(s.activeUser.role))) as PassportTab[];

  const showCosts = canViewField(s.activeUser.role, "jobwork_cost");
  const productAccounting = s.accounting.filter((row) => row.related_entity_id === p?.id && row.related_entity_type === "product");
  const supplierDocs = currentVersion ? s.getSupplierDocumentsForVersion(currentVersion.id) : null;
  const media = p ? s.media.filter((item) => item.product_id === p.id) : [];
  const jobs = assignedJobs;
  const movements = p ? s.movements.filter((movement) => movement.product_id === p.id) : [];

  const purchaseLineOptions = useMemo(() => {
    const q = supplierSearch.trim().toLowerCase();
    return s.purchaseLines
      .map((line) => {
        const purchase = s.purchases.find((item) => item.id === line.purchase_entry_id);
        const supplier = s.parties.find((party) => party.id === purchase?.supplier_id);
        return { line, purchase, supplier };
      })
      .filter(({ line, purchase, supplier }) => {
        if (!purchase) return false;
        if ((purchase.raw_ocr_payload as Record<string, unknown> | null | undefined)?.document_role === "inventory_intake") return false;
        if ((purchase.invoice_number || "").startsWith("INW-")) return false;
        if (!q) return true;
        return [
          purchase.invoice_number,
          purchase.invoice_date,
          purchase.total,
          supplier?.name,
          line.raw_description,
          line.internal_code,
          line.supplier_code,
        ].some((value) => String(value || "").toLowerCase().includes(q));
      })
      .slice(0, 20);
  }, [s.purchaseLines, s.purchases, s.parties, supplierSearch]);

  useEffect(() => {
    if (!visibleTabs.includes(tab)) setTab("Journey");
  }, [s.activeUser.role]);

  if (!p) return <p>Product not found</p>;
  if (!makerCanView) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="font-display text-2xl text-ink">Not in your work</p>
        <p className="mt-2 text-sm text-ink/55">This product is not assigned to you.</p>
        <Link href={getDefaultRouteForRole(s.activeUser.role)} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">
          Back to work
        </Link>
      </div>
    );
  }

  const entity = (entityId?: string | null) => s.companyEntities.find((item) => item.id === entityId)?.name || "None";
  const location = (locationId?: string | null) => s.locations.find((item) => item.id === locationId)?.name || "No Location";
  const versionQuantity = currentVersion?.available_quantity ?? currentVersion?.quantity ?? 1;
  const versionUnit = currentVersion?.unit || "pcs";
  const productInteractions = s.interactions.filter((interaction) => interaction.product_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const productSaleRows = s.saleLines
    .filter((line) => line.product_id === p.id)
    .map((line) => ({ line, sale: s.saleEntries.find((sale) => sale.id === line.sale_entry_id) || null }))
    .filter((row) => row.sale)
    .sort((a, b) => String(b.sale?.created_at).localeCompare(String(a.sale?.created_at)));
  const productAlterations = s.alterationRequests.filter((item) => item.product_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const productReturns = s.salesReturns.filter((item) => item.product_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const linkedCustomerIds = Array.from(new Set([
    ...productInteractions.map((item) => item.customer_passport_id || item.customer_id || ""),
    ...productSaleRows.map((item) => item.sale?.customer_passport_id || item.sale?.customer_id || ""),
    ...productAlterations.map((item) => item.customer_passport_id || item.customer_id || ""),
    ...productReturns.map((item) => item.customer_passport_id || item.customer_id || ""),
  ].filter(Boolean)));
  const linkedCustomers = linkedCustomerIds
    .map((customerId) => s.getCustomerPassport(customerId))
    .filter(Boolean) as T.CustomerPassport[];

  const openInvoiceForm = () => {
    setSupplierPanel("invoice");
    setSupplierStatus("");
    setInvoiceFile(null);
    setInvoiceForm({
      supplierId: p.supplier_id || firstSupplierId,
      invoiceNumber: "",
      invoiceDate: new Date().toISOString().slice(0, 10),
      quantity: String(versionQuantity),
      unit: versionUnit,
      rate: "",
      gstRate: "12",
      hsnCode: "",
      notes: "",
    });
  };

  const openReturnForm = () => {
    setSupplierPanel("return");
    setSupplierStatus("");
    setReturnFile(null);
    setReturnForm({ quantity: "1", unit: versionUnit, reason: "Quality issue", notes: "" });
  };

  const handleDocumentFile = async (event: ChangeEvent<HTMLInputElement>, kind: "invoice" | "return") => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
      setSupplierStatus("Attach an image or PDF.");
      return;
    }
    const draft = { file, dataUrl: await fileToDataUrl(file), name: file.name, mediaType: mediaTypeFor(file) };
    if (kind === "invoice") setInvoiceFile(draft);
    else setReturnFile(draft);
  };

  const uploadDraft = async (draft: DocumentDraft | null, notes: string): Promise<T.ProductMedia | null> => {
    if (!draft) return null;
    const formData = new FormData();
    formData.append("file", draft.file);
    const response = await fetch("/api/uploads", { method: "POST", body: formData });
    const saved = response.ok ? await response.json() as { url?: string } : null;
    return {
      id: "pending",
      media_type: draft.mediaType,
      media_url: saved?.url || draft.dataUrl,
      purpose: "invoice",
      uploaded_by: s.activeUser.id,
      uploaded_at: new Date().toISOString(),
      notes: notes || draft.name,
    };
  };

  const saveInvoice = async () => {
    if (!currentVersion) return;
    if (!invoiceForm.supplierId && !invoiceFile) {
      setSupplierStatus("Add a supplier or invoice file.");
      return;
    }
    if (Number(invoiceForm.quantity) <= 0 || !invoiceForm.unit.trim()) {
      setSupplierStatus("Quantity and unit are required.");
      return;
    }
    setSupplierStatus("Saving invoice...");
    const mediaItem = await uploadDraft(invoiceFile, invoiceForm.notes || "Purchase invoice");
    const result = s.addPurchaseInvoiceToVersion(currentVersion.id, {
      supplier_id: invoiceForm.supplierId,
      invoice_number: invoiceForm.invoiceNumber,
      invoice_date: invoiceForm.invoiceDate,
      quantity: Number(invoiceForm.quantity),
      unit: invoiceForm.unit,
      rate: invoiceForm.rate ? Number(invoiceForm.rate) : null,
      gst_rate: invoiceForm.gstRate ? Number(invoiceForm.gstRate) : null,
      hsn_code: invoiceForm.hsnCode,
      notes: invoiceForm.notes,
      media: mediaItem ? { media_url: mediaItem.media_url, media_type: mediaItem.media_type, file_name: invoiceFile?.name, notes: mediaItem.notes } : null,
    });
    setSupplierStatus(result ? "Invoice saved and linked." : "Could not save invoice.");
    if (result) setSupplierPanel(null);
  };

  const linkInvoice = () => {
    if (!currentVersion || !selectedPurchaseLineId) {
      setSupplierStatus("Select an invoice line to link.");
      return;
    }
    const line = s.purchaseLines.find((item) => item.id === selectedPurchaseLineId);
    if (!line) {
      setSupplierStatus("Could not find that invoice line.");
      return;
    }
    const result = s.linkExistingInvoiceToVersion(currentVersion.id, {
      purchase_entry_id: line.purchase_entry_id,
      purchase_line_item_id: line.id,
    });
    setSupplierStatus(result ? "Existing invoice linked." : "Could not link invoice.");
    if (result) setSupplierPanel(null);
  };

  const saveReturn = async () => {
    if (!currentVersion) return;
    const quantity = Number(returnForm.quantity);
    if (quantity <= 0 || quantity > versionQuantity) {
      setSupplierStatus(`Return quantity must be between 0 and ${versionQuantity} ${versionUnit}.`);
      return;
    }
    if (!returnForm.reason.trim()) {
      setSupplierStatus("Reason is required.");
      return;
    }
    setSupplierStatus("Saving return...");
    const mediaItem = await uploadDraft(returnFile, returnForm.notes || "Purchase return proof");
    const result = s.addPurchaseReturnToVersion(currentVersion.id, {
      quantity,
      unit: returnForm.unit || versionUnit,
      reason: returnForm.reason,
      notes: returnForm.notes,
      media: mediaItem ? { media_url: mediaItem.media_url, media_type: mediaItem.media_type, file_name: returnFile?.name, notes: mediaItem.notes } : null,
    });
    setSupplierStatus(result ? "Return saved and stock updated." : "Could not save return.");
    if (result) setSupplierPanel(null);
  };

  return (
    <div>
      <Link href={s.activeUser.role === "warehouse" ? "/stock" : s.activeUser.role === "salesperson" ? "/catalogue" : "/inventory"} className="mb-4 inline-block text-sm font-black text-ink/55">
        Back
      </Link>

      <section className="mb-5 grid gap-5 lg:grid-cols-[420px_1fr]">
        <div className="overflow-hidden rounded-2xl bg-white shadow-soft ring-1 ring-ink/10">
          <div className="relative aspect-[4/5]">
            <TextileVisual title={p.title} color={p.color_note.includes("blue") ? "Peacock teal" : p.color_note.includes("rani") ? "Rani pink" : "Ivory gold"} category={p.category} />
          </div>
        </div>
        <div className="rounded-2xl bg-ink p-5 text-white shadow-soft">
          <StatusBadge value={p.status} />
          <h2 className="mt-4 text-3xl font-black">{p.title}</h2>
          <p className="mt-2 text-white/70">{p.id} · {entity(p.current_entity_id)} · {location(currentVersion?.location || p.current_location_id)} · {p.palki_sku || p.barcode || "SKU pending"}</p>
          {currentVersion && <p className="mt-2 text-sm font-black text-white/70">{formatStatusLabel(currentVersion.stage)} · {versionQuantity} {versionUnit}</p>}
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div><p className="text-2xl font-black">{media.length}</p><p className="text-xs text-white/55">Evidence</p></div>
            <div><p className="text-2xl font-black">{jobs.length}</p><p className="text-xs text-white/55">Jobs</p></div>
            <div><p className="text-2xl font-black">{movements.length}</p><p className="text-xs text-white/55">Movements</p></div>
            {canViewField(s.activeUser.role, "customer_sales") && <div><p className="text-2xl font-black">{s.interactions.filter((item) => item.product_id === p.id).length}</p><p className="text-xs text-white/55">Customer Events</p></div>}
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {canPerformAction(s.activeUser.role, "transfer") && <QuickActionButton icon={PackagePlus} tone="light" href={`/production/passport/${p.id}?action=transfer`}>Move Stock</QuickActionButton>}
            {canPerformAction(s.activeUser.role, "issue") && <Link href={`/production/passport/${p.id}?action=issue`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10"><Send size={16} />Issue to Work</Link>}
            {canPerformAction(s.activeUser.role, "show_product") && <QuickActionButton icon={ShoppingBag} tone="success" onClick={() => s.addInteraction(p.id, "shown")}>Mark Shown</QuickActionButton>}
            {!isMakerRole(s.activeUser.role) && <QuickActionButton icon={Camera} tone="light" onClick={() => s.addPhotoEvidence({ product_id: p.id, purpose: "product_photo", uploaded_by: s.activeUser.id })}>Add Photo</QuickActionButton>}
          </div>
        </div>
      </section>

      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-9">
        {visibleTabs.map((item) => (
          <button key={item} onClick={() => setTab(item)} className={(tab === item ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-11 rounded-md px-2 text-sm font-black"}>
            {item}
          </button>
        ))}
      </div>

      <section className="rounded-2xl bg-white p-4 shadow-soft ring-1 ring-ink/10">
        {tab === "Journey" && (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {versions.map((version) => (
                <article key={version.id} className="rounded-xl bg-mist p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-black">{formatStatusLabel(version.stage)}</p>
                      <p className="mt-1 text-sm font-bold text-ink/55">{location(version.location)} · {version.available_quantity ?? version.quantity} {version.unit}</p>
                    </div>
                    <StatusBadge value={`v${version.version_number}`} />
                  </div>
                  <p className="mt-3 text-sm text-ink/55">{version.notes || version.name}</p>
                  {version.source_version_id && <p className="mt-2 text-xs font-black text-ink/40">From {version.source_version_id}</p>}
                </article>
              ))}
            </div>
            <ProductJourneyTimeline items={["Raw Fabric", "Dyed", "Karigar Work", "Stitching", "Finished", "Ready for Sale", "Sold / Return"].map((label) => ({ label, status: versions.some((version) => formatStatusLabel(version.stage).toLowerCase().includes(label.split(" ")[0].toLowerCase())) ? "done" : "pending", meta: "" }))} />
          </div>
        )}

        {tab === "Supplier Documents" && (
          <div className="space-y-4">
            <input ref={invoiceInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handleDocumentFile(event, "invoice")} />
            <input ref={returnInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handleDocumentFile(event, "return")} />

            <div className="rounded-2xl bg-mist p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-lg font-black">Current Version</p>
                  <p className="text-sm font-bold text-ink/55">{currentVersion ? `Version ${currentVersion.version_number} · ${formatStatusLabel(currentVersion.stage)} · ${versionQuantity} ${versionUnit}` : "No version yet"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button onClick={openInvoiceForm} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-black text-white"><FileText size={16} />Add Purchase Invoice</button>
                  <button onClick={() => { setSupplierPanel("link"); setSupplierStatus(""); }} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10"><Link2 size={16} />Link Existing Invoice</button>
                  <button onClick={openReturnForm} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10"><RotateCcw size={16} />Add Purchase Return</button>
                </div>
              </div>
            </div>

            {supplierStatus && <p className="rounded-2xl bg-mist px-4 py-3 text-sm font-black text-ink/65">{supplierStatus}</p>}

            {supplierPanel === "invoice" && (
              <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="text-sm font-black text-ink/60">Supplier<select value={invoiceForm.supplierId} onChange={(event) => setInvoiceForm({ ...invoiceForm, supplierId: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none">{s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
                  <label className="text-sm font-black text-ink/60">Invoice number<input value={invoiceForm.invoiceNumber} onChange={(event) => setInvoiceForm({ ...invoiceForm, invoiceNumber: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">Invoice date<input type="date" value={invoiceForm.invoiceDate} onChange={(event) => setInvoiceForm({ ...invoiceForm, invoiceDate: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">Quantity<input value={invoiceForm.quantity} onChange={(event) => setInvoiceForm({ ...invoiceForm, quantity: event.target.value })} inputMode="decimal" className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">Unit<input value={invoiceForm.unit} onChange={(event) => setInvoiceForm({ ...invoiceForm, unit: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">Rate<input value={invoiceForm.rate} onChange={(event) => setInvoiceForm({ ...invoiceForm, rate: event.target.value })} inputMode="decimal" className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">GST %<input value={invoiceForm.gstRate} onChange={(event) => setInvoiceForm({ ...invoiceForm, gstRate: event.target.value })} inputMode="decimal" className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">HSN<input value={invoiceForm.hsnCode} onChange={(event) => setInvoiceForm({ ...invoiceForm, hsnCode: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <button onClick={() => invoiceInputRef.current?.click()} className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl bg-mist px-3 text-sm font-black text-ink">{invoiceFile ? invoiceFile.name : "Attach invoice photo/PDF"}</button>
                  <label className="text-sm font-black text-ink/60 md:col-span-3">Notes<textarea value={invoiceForm.notes} onChange={(event) => setInvoiceForm({ ...invoiceForm, notes: event.target.value })} className="mt-1 min-h-20 w-full rounded-xl bg-mist px-3 py-2 text-ink outline-none" /></label>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setSupplierPanel(null)} className="min-h-10 rounded-full bg-mist px-4 text-sm font-black text-ink">Cancel</button>
                  <button onClick={saveInvoice} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-healthy px-4 text-sm font-black text-white"><Save size={16} />Save Invoice</button>
                </div>
              </div>
            )}

            {supplierPanel === "link" && (
              <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                <input value={supplierSearch} onChange={(event) => setSupplierSearch(event.target.value)} placeholder="Search supplier, invoice number, date, amount..." className="min-h-11 w-full rounded-xl bg-mist px-3 text-sm font-bold outline-none" />
                <div className="mt-3 grid gap-2">
                  {purchaseLineOptions.map(({ line, purchase, supplier }) => (
                    <label key={line.id} className="flex items-center gap-3 rounded-xl bg-mist p-3 text-sm font-bold text-ink/70">
                      <input type="radio" name="purchase-line" checked={selectedPurchaseLineId === line.id} onChange={() => setSelectedPurchaseLineId(line.id)} />
                      <span>{supplier?.name || "Supplier"} · {purchase?.invoice_number || purchase?.id} · {line.raw_description} · Rs {line.line_total.toLocaleString("en-IN")}</span>
                    </label>
                  ))}
                  {!purchaseLineOptions.length && <p className="rounded-xl bg-mist p-3 text-sm font-bold text-ink/50">No existing invoices found.</p>}
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setSupplierPanel(null)} className="min-h-10 rounded-full bg-mist px-4 text-sm font-black text-ink">Cancel</button>
                  <button onClick={linkInvoice} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-healthy px-4 text-sm font-black text-white"><Link2 size={16} />Link Invoice</button>
                </div>
              </div>
            )}

            {supplierPanel === "return" && (
              <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="text-sm font-black text-ink/60">Quantity returning<input value={returnForm.quantity} onChange={(event) => setReturnForm({ ...returnForm, quantity: event.target.value })} inputMode="decimal" className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">Unit<input value={returnForm.unit} onChange={(event) => setReturnForm({ ...returnForm, unit: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-black text-ink/60">Reason<select value={returnForm.reason} onChange={(event) => setReturnForm({ ...returnForm, reason: event.target.value })} className="mt-1 min-h-11 w-full rounded-xl bg-mist px-3 text-ink outline-none">{["Damaged", "Wrong item", "Quality issue", "Excess stock", "Price issue", "Other"].map((reason) => <option key={reason} value={reason}>{reason}</option>)}</select></label>
                  <button onClick={() => returnInputRef.current?.click()} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-mist px-3 text-sm font-black text-ink md:col-span-3">{returnFile ? returnFile.name : "Attach condition/return proof"}</button>
                  <label className="text-sm font-black text-ink/60 md:col-span-3">Notes<textarea value={returnForm.notes} onChange={(event) => setReturnForm({ ...returnForm, notes: event.target.value })} className="mt-1 min-h-20 w-full rounded-xl bg-mist px-3 py-2 text-ink outline-none" /></label>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setSupplierPanel(null)} className="min-h-10 rounded-full bg-mist px-4 text-sm font-black text-ink">Cancel</button>
                  <button onClick={saveReturn} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-healthy px-4 text-sm font-black text-white"><RotateCcw size={16} />Save Return</button>
                </div>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-black">Purchase Invoice</h3>
                  <button onClick={openInvoiceForm} className="text-sm font-black text-healthy">Add</button>
                </div>
                {supplierDocs?.invoices.length ? (
                  <div className="mt-3 space-y-3">
                    {supplierDocs.invoices.map(({ purchase, lines }) => (
                      <article key={purchase.id} className="rounded-2xl bg-mist p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-black">{purchase.invoice_number || "Purchase invoice"}</p>
                            <p className="mt-1 text-sm font-bold text-ink/55">Supplier: {s.parties.find((party) => party.id === purchase.supplier_id)?.name || "Supplier"}</p>
                            <p className="text-sm font-bold text-ink/55">Date: {purchase.invoice_date || "Pending"} · Qty: {lines.reduce((sum, line) => sum + line.quantity, 0)} {lines[0]?.unit || versionUnit}</p>
                            <p className="text-sm font-bold text-ink/55">Rate: Rs {(lines[0]?.rate || 0).toLocaleString("en-IN")} · GST: {lines[0]?.gst_rate || 0}% · Total: Rs {purchase.total.toLocaleString("en-IN")}</p>
                          </div>
                          <StatusBadge value={purchase.status} />
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Link href={`/print/purchase-entry/${purchase.id}`} className="inline-flex min-h-9 items-center rounded-full bg-white px-3 text-xs font-black text-ink ring-1 ring-ink/10">View</Link>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="mt-3 rounded-2xl bg-mist p-4">
                    <p className="font-black text-ink/65">No purchase invoice added.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button onClick={openInvoiceForm} className="rounded-full bg-ink px-4 py-2 text-sm font-black text-white">Add Purchase Invoice</button>
                      <button onClick={() => setSupplierPanel("link")} className="rounded-full bg-white px-4 py-2 text-sm font-black text-ink ring-1 ring-ink/10">Link Existing Invoice</button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-black">Purchase Returns</h3>
                  <button onClick={openReturnForm} className="text-sm font-black text-healthy">Add</button>
                </div>
                {supplierDocs?.returns.length ? (
                  <div className="mt-3 space-y-3">
                    {supplierDocs.returns.map(({ returnRow }) => (
                      <article key={returnRow.id} className="rounded-2xl bg-mist p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-black">{returnRow.id}</p>
                            <p className="mt-1 text-sm font-bold text-ink/55">Supplier: {s.parties.find((party) => party.id === returnRow.supplier_id)?.name || "Supplier"}</p>
                            <p className="text-sm font-bold text-ink/55">Returned: {returnRow.quantity || 0} {returnRow.unit || versionUnit} · {returnRow.reason}</p>
                            <p className="text-sm font-bold text-ink/55">Debit/Credit: {returnRow.accounting_id ? "Attached" : "Pending"}</p>
                          </div>
                          <StatusBadge value={returnRow.status} />
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Link href={`/print/purchase-return/${returnRow.id}`} className="inline-flex min-h-9 items-center rounded-full bg-white px-3 text-xs font-black text-ink ring-1 ring-ink/10">View</Link>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="mt-3 rounded-2xl bg-mist p-4">
                    <p className="font-black text-ink/65">No purchase returns recorded.</p>
                    <button onClick={openReturnForm} className="mt-3 rounded-full bg-ink px-4 py-2 text-sm font-black text-white">Add Purchase Return</button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "Photos & Evidence" && <ProductPhotoStrip media={media} onAdd={() => s.addPhotoEvidence({ product_id: p.id, purpose: "other", uploaded_by: s.activeUser.id })} />}
        {tab === "Components" && <div className="grid gap-3 md:grid-cols-3">{s.components.filter((component) => component.product_id === p.id).map((component) => <article key={component.id} className="rounded-xl bg-mist p-4"><p className="text-xl font-black">{formatStatusLabel(component.component_type)}</p><StatusBadge value={component.status} /><p className="mt-2 text-sm text-ink/60">{component.notes}</p><button onClick={() => s.addPhotoEvidence({ product_id: p.id, component_id: component.id, purpose: "product_photo", uploaded_by: s.activeUser.id, notes: `Photo linked to ${formatStatusLabel(component.component_type)}` })} className="mt-4 rounded-md bg-white px-3 py-2 text-sm font-black ring-1 ring-ink/10">Link photo</button></article>)}</div>}
        {tab === "Production" && <div className="space-y-3">{jobs.map((job) => <article key={job.id} className="rounded-xl bg-mist p-4"><div className="flex items-start justify-between"><div><p className="font-black">{formatStatusLabel(job.stage)}</p><p className="text-sm text-ink/60">{s.parties.find((party) => party.id === job.assigned_party_id)?.name}{showCosts ? ` · quoted Rs ${job.quoted_rate || 0} · agreed Rs ${job.agreed_rate || 0}` : ""}</p></div><StatusBadge value={job.status} /></div></article>)}</div>}
        {tab === "Inventory" && <div className="grid gap-3 md:grid-cols-2">{s.inventoryUnits.filter((unit) => unit.product_id === p.id).map((unit) => <article key={unit.id} className="rounded-xl bg-mist p-4"><p className="font-black">{unit.sku}</p><p className="text-sm text-ink/60">{entity(unit.company_entity_id)} · {location(unit.location_id)} · {unit.quantity}</p><StatusBadge value={unit.status} /></article>)}{movements.map((movement) => <article key={movement.id} className="rounded-xl bg-white p-4 ring-1 ring-ink/10"><p className="font-black">{formatStatusLabel(movement.movement_type)}</p><p className="text-sm text-ink/60">{location(movement.from_location_id)} → {location(movement.to_location_id)} · {movement.quantity}</p></article>)}</div>}
        {tab === "Sales & Customer" && (
          <div className="space-y-5">
            <div className="grid gap-3 md:grid-cols-4">
              <div className="rounded-2xl bg-mist p-4"><p className="text-3xl font-black text-ink">{productInteractions.filter((item) => item.interaction_type === "shown").length}</p><p className="text-sm font-bold text-ink/45">Shown</p></div>
              <div className="rounded-2xl bg-mist p-4"><p className="text-3xl font-black text-healthy">{productInteractions.filter((item) => item.interaction_type === "liked").length}</p><p className="text-sm font-bold text-ink/45">Liked</p></div>
              <div className="rounded-2xl bg-mist p-4"><p className="text-3xl font-black text-urgent">{productInteractions.filter((item) => item.interaction_type === "rejected").length}</p><p className="text-sm font-bold text-ink/45">Rejected</p></div>
              <div className="rounded-2xl bg-mist p-4"><p className="text-3xl font-black text-ink">{productSaleRows.length}</p><p className="text-sm font-bold text-ink/45">Sales</p></div>
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <div className="rounded-2xl bg-mist p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-black text-ink">Linked Customers</h3>
                  <Link href="/sales" className="text-sm font-black text-healthy">Open Sales</Link>
                </div>
                <div className="mt-3 space-y-2">
                  {linkedCustomers.length ? linkedCustomers.map((customer) => (
                    <Link key={customer.id} href={`/sales/customers/${customer.id}`} className="flex items-center justify-between rounded-2xl bg-white p-3 ring-1 ring-ink/10">
                      <div>
                        <p className="font-black text-ink">{customer.display_name}</p>
                        <p className="text-xs font-bold text-ink/45">{customer.primary_phone || "Phone pending"}</p>
                      </div>
                      <StatusBadge value={customer.status} />
                    </Link>
                  )) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-ink/10">No customer links yet.</p>}
                </div>
              </div>

              <div className="rounded-2xl bg-mist p-4">
                <h3 className="text-lg font-black text-ink">Recent Customer Actions</h3>
                <div className="mt-3 space-y-2">
                  {productInteractions.length ? productInteractions.slice(0, 6).map((interaction) => {
                    const customer = interaction.customer_passport_id ? s.getCustomerPassport(interaction.customer_passport_id) : null;
                    return (
                      <article key={interaction.id} className="rounded-2xl bg-white p-3 ring-1 ring-ink/10">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-black text-ink">{formatStatusLabel(interaction.interaction_type)}</p>
                            <p className="text-xs font-bold text-ink/45">{customer?.display_name || "Walk-in"}{interaction.reason ? ` · ${interaction.reason}` : ""}</p>
                          </div>
                          <StatusBadge value={new Date(interaction.created_at).toLocaleDateString("en-IN")} />
                        </div>
                      </article>
                    );
                  }) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-ink/10">No sales interactions yet.</p>}
                </div>
              </div>
            </div>

            <div className="grid gap-4 xl:grid-cols-3">
              <div className="rounded-2xl bg-mist p-4">
                <h3 className="text-lg font-black text-ink">Sale History</h3>
                <div className="mt-3 space-y-2">
                  {productSaleRows.length ? productSaleRows.map(({ line, sale }) => (
                    <Link key={line.id} href={`/print/sale-invoice/${sale?.id}`} className="block rounded-2xl bg-white p-3 ring-1 ring-ink/10">
                      <p className="font-black text-ink">Rs {line.line_total.toLocaleString("en-IN")}</p>
                      <p className="text-xs font-bold text-ink/45">{sale?.customer_name || "Customer"} · {sale?.sale_date}</p>
                    </Link>
                  )) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-ink/10">No sales yet.</p>}
                </div>
              </div>
              <div className="rounded-2xl bg-mist p-4">
                <h3 className="text-lg font-black text-ink">Alterations</h3>
                <div className="mt-3 space-y-2">
                  {productAlterations.length ? productAlterations.map((item) => <article key={item.id} className="rounded-2xl bg-white p-3 ring-1 ring-ink/10"><p className="font-black text-ink">{formatStatusLabel(item.status)}</p><p className="text-xs font-bold text-ink/45">{item.instructions}</p></article>) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-ink/10">No alterations yet.</p>}
                </div>
              </div>
              <div className="rounded-2xl bg-mist p-4">
                <h3 className="text-lg font-black text-ink">Returns</h3>
                <div className="mt-3 space-y-2">
                  {productReturns.length ? productReturns.map((item) => <Link key={item.id} href={`/print/sales-return/${item.id}`} className="block rounded-2xl bg-white p-3 ring-1 ring-ink/10"><p className="font-black text-ink">{item.reason}</p><p className="text-xs font-bold text-ink/45">{item.condition} · Rs {item.refund_amount.toLocaleString("en-IN")}</p></Link>) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-ink/10">No returns yet.</p>}
                </div>
              </div>
            </div>
          </div>
        )}
        {tab === "Accounting" && <div className="space-y-3">{productAccounting.map((row) => <article key={row.id} className="rounded-xl bg-mist p-4"><p className="font-black">{formatStatusLabel(row.transaction_type)}</p><p className="text-sm text-ink/60">Rs {row.amount.toLocaleString("en-IN")} · {row.export_status}</p></article>)}{!productAccounting.length && <p className="text-sm font-semibold text-ink/45">No accounting rows for this product yet.</p>}</div>}
        {tab === "Activity" && <div className="grid gap-4 xl:grid-cols-2"><ContextThread productId={p.id} title="Product Thread" /><ActivityTimeline items={s.activity.filter((activity) => activity.entity_id === p.id).concat(s.activity.slice(0, 3))} />{["owner", "admin"].includes(s.activeUser.role) && <LegacyLookupPanel productId={p.id} />}</div>}
      </section>
    </div>
  );
}
