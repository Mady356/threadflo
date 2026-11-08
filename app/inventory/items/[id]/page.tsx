"use client";
import { ItemTaxProfile } from "@/components/master/ItemTaxProfile";

import { use, useMemo, useState } from "react";
import type { ReactElement } from "react";
import Link from "next/link";
import { ArrowLeft, PackagePlus, RefreshCw, Save } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { canViewField } from "@/lib/persona";
import { formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const money = (value?: number | null) => value == null ? "Not recorded" : `Rs ${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString("en-IN") : "Not recorded";

export default function ItemMasterDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const s = useOSStore();
  const item = s.itemMasters.find((entry) => entry.id === id);
  const showRates = canViewField(s.activeUser.role, "accounting") || ["owner", "admin", "accounts", "purchase"].includes(s.activeUser.role);
  const canEdit = ["owner", "admin", "accounts", "purchase", "warehouse"].includes(s.activeUser.role);
  const canReorder = ["owner", "admin", "accounts", "purchase"].includes(s.activeUser.role);
  const [message, setMessage] = useState("");
  const [createQuantity, setCreateQuantity] = useState("1");
  const [createLocation, setCreateLocation] = useState(item?.preferred_location_id || s.locations[0]?.id || "");
  const [draft, setDraft] = useState(() => ({
    item_name: item?.item_name || "",
    business_item_code: item?.business_item_code || "",
    barcode: item?.barcode || "",
    item_group: item?.item_group || "",
    inventory_class: item?.inventory_class || "raw",
    category: item?.category || "",
    category_code: item?.category_code || "",
    hsn_sac: item?.hsn_sac || "",
    default_unit: item?.default_unit || "pcs",
    default_rate: item?.default_rate == null ? "" : String(item.default_rate),
    fabric: item?.fabric || "",
    colour: item?.colour || "",
    size: item?.size || "",
    style: item?.style || "",
    work_style: item?.work_style || "",
    embroidery: item?.embroidery || "",
    occasion: item?.occasion || "",
    brand: item?.brand || "",
    print_design_type: item?.print_design_type || "",
    sale_rate: item?.sale_rate == null ? "" : String(item.sale_rate),
    retail_rate: item?.retail_rate == null ? "" : String(item.retail_rate),
    lot_item: item?.lot_item || false,
    batch_barcode: item?.batch_barcode || false,
    service_item: item?.service_item || false,
    reorderable: item?.reorderable || false,
    reorder_level: item?.reorder_level == null ? "" : String(item.reorder_level),
    preferred_location_id: item?.preferred_location_id || "",
    notes: item?.notes || "",
    status: item?.status || "active",
  }));

  const linkedProducts = useMemo(() => s.products.filter((product) => product.item_master_id === id), [s.products, id]);
  const purchaseHistory = useMemo(() => s.purchaseLines.filter((line) => line.item_master_id === id).map((line) => ({ line, purchase: s.purchases.find((purchase) => purchase.id === line.purchase_entry_id) || null })).sort((a, b) => String(b.purchase?.invoice_date || b.purchase?.created_at).localeCompare(String(a.purchase?.invoice_date || a.purchase?.created_at))), [s.purchaseLines, s.purchases, id]);
  const supplier = item?.supplier_id ? s.parties.find((party) => party.id === item.supplier_id) : null;
  const reorderTask = s.workItems.find((work) => work.linked_item_master_id === id && work.type === "reorder_item" && !["done", "cancelled"].includes(work.status));

  if (!item) return <div className="rounded-xl bg-white p-8 text-center ring-1 ring-border/70"><p className="font-semibold text-ink">Item Master record not found.</p><Link href="/inventory?view=item-master" className="mt-4 inline-flex text-sm font-semibold text-sageDark">Back to Item Master</Link></div>;

  const save = async () => {
    try {
      const submission = await s.submitOperationalForm<ReturnType<typeof s.updateItemMaster>>("item_master_edit", { item_master_id: item.id, patch: {
      item_name: draft.item_name.trim() || item.item_name,
      business_item_code: draft.business_item_code.trim() || null,
      barcode: draft.barcode.trim() || null,
      item_group: draft.item_group.trim() || null,
      inventory_class: draft.inventory_class,
      category: draft.category.trim() || item.category,
      category_code: draft.category_code.trim() || null,
      hsn_sac: draft.hsn_sac.trim() || null,
      default_unit: draft.default_unit.trim() || "pcs",
      default_rate: draft.default_rate ? Number(draft.default_rate) : null,
      fabric: draft.fabric.trim() || null,
      colour: draft.colour.trim() || null,
      size: draft.size.trim() || null,
      style: draft.style.trim() || null,
      work_style: draft.work_style.trim() || null,
      embroidery: draft.embroidery.trim() || null,
      occasion: draft.occasion.trim() || null,
      brand: draft.brand.trim() || null,
      print_design_type: draft.print_design_type.trim() || null,
      sale_rate: draft.sale_rate ? Number(draft.sale_rate) : null,
      retail_rate: draft.retail_rate ? Number(draft.retail_rate) : null,
      lot_item: draft.lot_item,
      batch_barcode: draft.batch_barcode,
      service_item: draft.service_item,
      reorderable: draft.reorderable,
      reorder_level: draft.reorder_level ? Number(draft.reorder_level) : null,
      preferred_location_id: draft.preferred_location_id || null,
      notes: draft.notes.trim() || null,
      status: draft.status,
      } } as unknown as Record<string, unknown>);
      setMessage(submission.primaryRecord ? "Item Master updated." : "Item Master could not be updated.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Item Master could not be updated.");
    }
  };

  const reorder = async () => {
    try {
      const submission = await s.submitOperationalForm<ReturnType<typeof s.createItemReorderRequest>>("item_reorder", { item_master_id: item.id });
      setMessage(submission.primaryRecord ? "Reorder task created for Purchase." : "A reorder task already exists or this role cannot create one.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reorder task could not be created.");
    }
  };

  const createPassport = async () => {
    const quantity = Number(createQuantity);
    if (!Number.isFinite(quantity) || quantity <= 0) { setMessage("Enter a quantity greater than zero."); return; }
    setMessage("Creating Product Passport and inward stock record...");
    const result = await s.createProductPassportFromItem(item.id, { quantity, location_id: createLocation });
    setMessage(result ? `Product Passport ${result.businessProductCode || result.internalCode} created.` : "Product Passport could not be created.");
  };

  return <div className="space-y-4">
    <Link href="/inventory?view=item-master" className="inline-flex items-center gap-2 text-sm font-medium text-muted"><ArrowLeft size={15} />Item Master</Link>
    <header className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-white p-4 ring-1 ring-border/70">
      <div><div className="flex flex-wrap items-center gap-2"><StatusBadge value={item.status} />{item.reorderable && <StatusBadge value="reorderable" />}</div><h1 className="mt-2 font-display text-3xl text-ink">{item.item_name}</h1><p className="mt-1 text-sm text-muted">{item.supplier_item_code || "Supplier code not recorded"} · {supplier?.name || item.supplier_name || "Supplier not recorded"}</p></div>
      <div className="flex flex-wrap gap-2">{canReorder && item.reorderable && !reorderTask && <button onClick={reorder} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border/70"><RefreshCw size={15} />Create reorder task</button>}{reorderTask && <StatusBadge value={reorderTask.status} />}</div>
    </header>
    {message && <p className="rounded-lg bg-sageSoft px-3 py-2 text-sm font-medium text-sageDark">{message}</p>}

    <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {[["Current stock", `${item.current_stock_quantity || 0} ${item.default_unit || "units"}`], ["Total purchased", `${item.total_purchased_quantity || 0} ${item.default_unit || "units"}`], ["Last purchase", dateLabel(item.last_purchase_date)], ["Linked passports", String(linkedProducts.length)]].map(([label, value]) => <div key={label} className="rounded-xl bg-white p-3 ring-1 ring-border/70"><p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">{label}</p><p className="mt-1 text-lg font-semibold text-ink">{value}</p></div>)}
    </section>

    {linkedProducts[0] && <ItemTaxProfile key={linkedProducts[0].id} productId={linkedProducts[0].id} />}

    <div className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
      <section className="rounded-xl bg-white p-4 ring-1 ring-border/70">
        <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold text-ink">Item details and reorder settings</h2>{canEdit && <button onClick={save} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-sage px-3 text-sm font-semibold text-white"><Save size={15} />Save</button>}</div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <Field label="Item name"><input value={draft.item_name} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, item_name: event.target.value })} /></Field>
          <Field label="Business item code"><input value={draft.business_item_code} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, business_item_code: event.target.value })} /></Field>
          <Field label="Item barcode"><input value={draft.barcode} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, barcode: event.target.value })} /></Field>
          <Field label="Item group"><input value={draft.item_group} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, item_group: event.target.value })} /></Field>
          <Field label="Inventory class"><select value={draft.inventory_class} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, inventory_class: event.target.value as typeof draft.inventory_class })}>{["raw", "semi_finished", "finished", "service"].map((value) => <option key={value} value={value}>{formatStatusLabel(value)}</option>)}</select></Field>
          <Field label="Category"><input value={draft.category} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, category: event.target.value })} /></Field>
          <Field label="Category code"><input value={draft.category_code} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, category_code: event.target.value })} /></Field>
          <Field label="Legacy HSN / SAC reference"><input value={draft.hsn_sac} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, hsn_sac: event.target.value })} /></Field>
          <Field label="Default unit"><input value={draft.default_unit} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, default_unit: event.target.value })} /></Field>
          {showRates && <Field label="Default rate"><input type="number" value={draft.default_rate} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, default_rate: event.target.value })} /></Field>}
          {showRates && <Field label="Sale rate"><input type="number" value={draft.sale_rate} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, sale_rate: event.target.value })} /></Field>}
          {showRates && <Field label="Retail rate"><input type="number" value={draft.retail_rate} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, retail_rate: event.target.value })} /></Field>}
          <Field label="Reorder level"><input type="number" value={draft.reorder_level} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, reorder_level: event.target.value })} /></Field>
          <Field label="Preferred location"><select value={draft.preferred_location_id} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, preferred_location_id: event.target.value })}><option value="">Not set</option>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field>
          <Field label="Status"><select value={draft.status} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, status: event.target.value as typeof draft.status })}>{["active", "inactive", "discontinued"].map((status) => <option key={status} value={status}>{formatStatusLabel(status)}</option>)}</select></Field>
          <label className="flex items-center gap-2 rounded-lg bg-sageSoft px-3 py-3 text-sm font-medium text-ink"><input type="checkbox" checked={draft.reorderable} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, reorderable: event.target.checked })} />Reorderable item</label>
          <label className="flex items-center gap-2 rounded-lg bg-sageSoft px-3 py-3 text-sm font-medium text-ink"><input type="checkbox" checked={draft.lot_item} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, lot_item: event.target.checked })} />Lot item</label>
          <label className="flex items-center gap-2 rounded-lg bg-sageSoft px-3 py-3 text-sm font-medium text-ink"><input type="checkbox" checked={draft.batch_barcode} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, batch_barcode: event.target.checked })} />Batch barcode</label>
          <label className="flex items-center gap-2 rounded-lg bg-sageSoft px-3 py-3 text-sm font-medium text-ink"><input type="checkbox" checked={draft.service_item} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, service_item: event.target.checked })} />Service item</label>
          <details className="md:col-span-2 rounded-lg bg-surface/60 p-3"><summary className="cursor-pointer text-sm font-semibold text-ink">Taxonomy and design fields</summary><div className="mt-3 grid gap-3 md:grid-cols-3">
            <Field label="Fabric"><input value={draft.fabric} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, fabric: event.target.value })} /></Field>
            <Field label="Colour"><input value={draft.colour} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, colour: event.target.value })} /></Field>
            <Field label="Size"><input value={draft.size} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, size: event.target.value })} /></Field>
            <Field label="Style / cut"><input value={draft.style} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, style: event.target.value })} /></Field>
            <Field label="Style of work"><input value={draft.work_style} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, work_style: event.target.value })} /></Field>
            <Field label="Embroidery"><input value={draft.embroidery} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, embroidery: event.target.value })} /></Field>
            <Field label="Occasion"><input value={draft.occasion} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, occasion: event.target.value })} /></Field>
            <Field label="Brand"><input value={draft.brand} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, brand: event.target.value })} /></Field>
            <Field label="Print / design type"><input value={draft.print_design_type} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, print_design_type: event.target.value })} /></Field>
          </div></details>
          <Field label="Notes" wide><textarea value={draft.notes} disabled={!canEdit} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></Field>
        </div>
      </section>

      <section className="rounded-xl bg-white p-4 ring-1 ring-border/70">
        <h2 className="text-lg font-semibold text-ink">Create Product Passport from item</h2><p className="mt-1 text-sm text-muted">Creates a real Product Passport, Version 1, inward stock record, purchase intake, and movement linked to this Item Master.</p>
        <div className="mt-4 grid gap-3"><Field label="Quantity"><input type="number" min="0.01" step="0.01" value={createQuantity} onChange={(event) => setCreateQuantity(event.target.value)} /></Field><Field label="Location"><select value={createLocation} onChange={(event) => setCreateLocation(event.target.value)}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field><button onClick={createPassport} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-sage px-4 text-sm font-semibold text-white"><PackagePlus size={16} />Create Product Passport</button></div>
      </section>
    </div>

    <div className="grid gap-4 xl:grid-cols-2">
      <section className="rounded-xl bg-white p-4 ring-1 ring-border/70"><h2 className="text-lg font-semibold text-ink">Linked Product Passports</h2><div className="mt-3 space-y-2">{linkedProducts.map((product) => <Link key={product.id} href={`/products/${product.id}?tab=inventory`} className="flex items-center justify-between rounded-lg bg-sageSoft p-3"><div><p className="font-medium text-ink">{product.title}</p><p className="text-xs text-muted">{product.business_product_code || product.id}</p></div><StatusBadge value={product.status} /></Link>)}{!linkedProducts.length && <p className="rounded-lg bg-surface/60 p-3 text-sm text-muted">No Product Passports linked yet.</p>}</div></section>
      <section className="rounded-xl bg-white p-4 ring-1 ring-border/70"><h2 className="text-lg font-semibold text-ink">Supplier relationship</h2><dl className="mt-3 grid grid-cols-2 gap-3 text-sm">{[["Supplier", supplier?.name || item.supplier_name || "Not recorded"], ["GSTIN", supplier?.gstin || "Not recorded"], ["Terms", showRates ? supplier?.default_payment_terms || "Not recorded" : "Restricted"], ["First purchased", dateLabel(purchaseHistory.at(-1)?.purchase?.invoice_date)], ["Last purchased", dateLabel(item.last_purchase_date)], ["Purchases", String(new Set(purchaseHistory.map((row) => row.purchase?.id).filter(Boolean)).size)], ["Last rate", showRates ? money(item.last_purchase_rate) : "Restricted"], ["Average rate", showRates ? money(item.average_purchase_rate) : "Restricted"]].map(([label, value]) => <div key={label} className="rounded-lg bg-sageSoft p-3"><dt className="text-xs text-muted">{label}</dt><dd className="mt-1 font-medium text-ink">{value}</dd></div>)}</dl></section>
    </div>

    <section className="rounded-xl bg-white p-4 ring-1 ring-border/70"><h2 className="text-lg font-semibold text-ink">Purchase history</h2><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[700px]"><thead><tr>{["Invoice", "Date", "Quantity", "Unit", "Rate", "HSN", "Mapping"].map((heading) => <th key={heading} className="bg-surface/55 px-3 py-2 text-left text-xs font-semibold uppercase text-muted">{heading}</th>)}</tr></thead><tbody>{purchaseHistory.map(({ line, purchase }) => <tr key={line.id} className="border-t border-border/60"><td className="px-3 py-3 text-sm font-medium text-ink">{purchase?.invoice_number || purchase?.id}</td><td className="px-3 py-3 text-sm text-ink">{dateLabel(purchase?.invoice_date)}</td><td className="px-3 py-3 text-sm text-ink">{line.quantity}</td><td className="px-3 py-3 text-sm text-ink">{line.unit}</td><td className="px-3 py-3 text-sm text-ink">{showRates ? money(line.rate) : "Restricted"}</td><td className="px-3 py-3 text-sm text-ink">{line.hsn_code || "Not recorded"}</td><td className="px-3 py-3"><StatusBadge value={line.mapping_status || "mapped"} /></td></tr>)}</tbody></table></div>{!purchaseHistory.length && <p className="mt-3 rounded-lg bg-surface/60 p-3 text-sm text-muted">No linked purchase history.</p>}</section>
  </div>;
}

function Field({ label, children, wide = false }: { label: string; children: ReactElement; wide?: boolean }) {
  return <label className={`${wide ? "md:col-span-2" : ""} text-sm font-medium text-muted`}>{label}<span className="mt-1 block [&>input]:min-h-10 [&>input]:w-full [&>input]:rounded-lg [&>input]:bg-sageSoft [&>input]:px-3 [&>input]:text-ink [&>select]:min-h-10 [&>select]:w-full [&>select]:rounded-lg [&>select]:bg-sageSoft [&>select]:px-3 [&>textarea]:min-h-20 [&>textarea]:w-full [&>textarea]:rounded-lg [&>textarea]:bg-sageSoft [&>textarea]:p-3">{children}</span></label>;
}
