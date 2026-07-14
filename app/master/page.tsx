"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useOSStore } from "@/lib/os-store";

type MasterTab = "items" | "suppliers" | "customers";

const tabs: Array<{ key: MasterTab; label: string }> = [
  { key: "items", label: "Item Master" },
  { key: "suppliers", label: "Supplier Master" },
  { key: "customers", label: "Customer Master" },
];

function normalizeTab(value: string | null): MasterTab {
  if (value === "suppliers" || value === "customers") return value;
  return "items";
}

function matchesQuery(values: Array<string | number | null | undefined>, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return values.some((value) => String(value || "").toLowerCase().includes(q));
}

function useMasterTab() {
  const [activeTab, setActiveTabState] = useState<MasterTab>("items");

  useEffect(() => {
    const readTab = () => setActiveTabState(normalizeTab(new URLSearchParams(window.location.search).get("tab")));
    readTab();
    window.addEventListener("popstate", readTab);
    return () => window.removeEventListener("popstate", readTab);
  }, []);

  const setActiveTab = (tab: MasterTab) => {
    setActiveTabState(tab);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", tab);
    window.history.replaceState(null, "", `/master?${params.toString()}`);
  };

  return { activeTab, setActiveTab };
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl bg-surface px-4 py-3 text-sm font-medium text-muted ring-1 ring-border/70">{children}</p>;
}

function ItemMasterTab() {
  const store = useOSStore();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ item_name: "", business_item_code: "", item_type: "Fabric", category: "Fabric", default_unit: "pcs", supplier_id: "", supplier_item_code: "", hsn_sac: "", default_rate: "" });
  const canSeeRates = ["owner", "admin", "manager", "purchase"].includes(store.activeUser.role);
  const suppliers = store.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));

  const rows = useMemo(() => {
    return store.itemMasters
      .filter((item) =>
        matchesQuery(
          [
            item.item_name,
            item.business_item_code,
            item.barcode,
            item.supplier_item_code,
            item.supplier_item_description,
            item.category,
            item.category_code,
            item.item_type,
            item.supplier_name,
          ],
          query,
        ),
      )
      .slice(0, 80);
  }, [query, store.itemMasters]);

  const saveItem = () => {
    if (!form.item_name.trim()) return;
    store.createItemMaster({
      item_name: form.item_name,
      business_item_code: form.business_item_code || null,
      item_type: form.item_type,
      category: form.category,
      default_unit: form.default_unit || "pcs",
      supplier_id: form.supplier_id || null,
      supplier_item_code: form.supplier_item_code || null,
      hsn_sac: form.hsn_sac || null,
      default_rate: form.default_rate ? Number(form.default_rate) : null,
      last_purchase_rate: form.default_rate ? Number(form.default_rate) : null,
    });
    setForm({ item_name: "", business_item_code: "", item_type: "Fabric", category: "Fabric", default_unit: "pcs", supplier_id: "", supplier_item_code: "", hsn_sac: "", default_rate: "" });
    setAdding(false);
  };

  return (
    <section className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search item, product code, supplier item code or barcode..."
            className="min-h-10 w-full rounded-xl bg-sageSoft/60 pl-9 pr-3 text-sm font-medium text-ink outline-none ring-1 ring-transparent placeholder:text-muted focus:bg-card focus:ring-sage/40"
          />
        </label>
        <button type="button" onClick={() => setAdding((open) => !open)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white hover:bg-sageDark">
          <Plus size={15} />
          Add item
        </button>
      </div>

      {adding && (
        <div className="grid gap-2 rounded-2xl bg-card p-4 ring-1 ring-border/80 md:grid-cols-4">
          <input value={form.item_name} onChange={(event) => setForm((current) => ({ ...current, item_name: event.target.value }))} placeholder="Item name" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40 md:col-span-2" />
          <input value={form.business_item_code} onChange={(event) => setForm((current) => ({ ...current, business_item_code: event.target.value }))} placeholder="Business item code" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <select value={form.supplier_id} onChange={(event) => setForm((current) => ({ ...current, supplier_id: event.target.value }))} className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40">
            <option value="">Supplier</option>
            {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </select>
          <input value={form.item_type} onChange={(event) => setForm((current) => ({ ...current, item_type: event.target.value }))} placeholder="Item type" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <input value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))} placeholder="Category" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <input value={form.default_unit} onChange={(event) => setForm((current) => ({ ...current, default_unit: event.target.value }))} placeholder="Unit" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <input value={form.default_rate} onChange={(event) => setForm((current) => ({ ...current, default_rate: event.target.value }))} placeholder="Rate" type="number" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <input value={form.supplier_item_code} onChange={(event) => setForm((current) => ({ ...current, supplier_item_code: event.target.value }))} placeholder="Supplier item code" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <input value={form.hsn_sac} onChange={(event) => setForm((current) => ({ ...current, hsn_sac: event.target.value }))} placeholder="HSN/SAC" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <button type="button" onClick={saveItem} disabled={!form.item_name.trim()} className="min-h-10 rounded-xl bg-sage px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-muted">Save item</button>
        </div>
      )}

      {rows.length ? (
        <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border/80">
          <div className={`grid gap-3 border-b border-border/70 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted ${canSeeRates ? "md:grid-cols-[1.8fr_1.1fr_1fr_0.8fr_0.7fr]" : "md:grid-cols-[1.8fr_1.1fr_1fr_0.8fr]"}`}>
            <span>Item</span>
            <span>Codes</span>
            <span>Category</span>
            <span>Stock</span>
            {canSeeRates && <span>Rate</span>}
          </div>
          {rows.map((item) => (
            <Link
              key={item.id}
              href={`/inventory/items/${item.id}`}
              className={`grid gap-3 border-b border-border/50 px-4 py-3 text-sm last:border-b-0 hover:bg-sageSoft/60 ${canSeeRates ? "md:grid-cols-[1.8fr_1.1fr_1fr_0.8fr_0.7fr]" : "md:grid-cols-[1.8fr_1.1fr_1fr_0.8fr]"}`}
            >
              <span className="min-w-0">
                <span className="block truncate font-semibold text-ink">{item.item_name}</span>
                <span className="block truncate text-xs font-medium text-muted">{item.supplier_name || item.item_type}</span>
              </span>
              <span className="text-muted">
                <span className="block truncate">{item.business_item_code || item.barcode || "Code pending"}</span>
                <span className="block truncate text-xs">Supplier: {item.supplier_item_code || "not set"}</span>
              </span>
              <span className="text-muted">
                <span className="block truncate">{item.category}</span>
                <span className="block truncate text-xs">{item.hsn_sac || item.category_code || "No HSN/code"}</span>
              </span>
              <span className="text-muted">
                {(item.current_stock_quantity ?? 0).toLocaleString()} {item.default_unit || "unit"}
                <span className="block text-xs">{item.status}</span>
              </span>
              {canSeeRates && <span className="text-muted">Rs {Number(item.last_purchase_rate ?? item.default_rate ?? 0).toLocaleString()}</span>}
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState>No matching items.</EmptyState>
      )}
    </section>
  );
}

function SupplierMasterTab() {
  const store = useOSStore();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", supplier_code: "", gstin: "", phone: "", location: "", default_payment_terms: "", notes: "" });

  const suppliers = useMemo(() => {
    return store.parties
      .filter((party) => ["supplier", "manufacturer"].includes(party.party_type))
      .filter((party) => matchesQuery([party.name, party.supplier_code, party.gstin, party.phone, party.location, party.notes], query))
      .slice(0, 80);
  }, [query, store.parties]);

  const saveSupplier = () => {
    const created = store.createExternalParty({
      name: form.name,
      party_type: "supplier",
      supplier_code: form.supplier_code || null,
      gstin: form.gstin || null,
      phone: form.phone || null,
      location: form.location || null,
      default_payment_terms: form.default_payment_terms || null,
      notes: form.notes || null,
    });
    if (!created) return;
    setForm({ name: "", supplier_code: "", gstin: "", phone: "", location: "", default_payment_terms: "", notes: "" });
    setAdding(false);
  };

  return (
    <section className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search supplier, supplier code, GSTIN or phone..."
            className="min-h-10 w-full rounded-xl bg-sageSoft/60 pl-9 pr-3 text-sm font-medium text-ink outline-none ring-1 ring-transparent placeholder:text-muted focus:bg-card focus:ring-sage/40"
          />
        </label>
        <button type="button" onClick={() => setAdding((open) => !open)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white hover:bg-sageDark">
          <Plus size={15} />
          Add supplier
        </button>
      </div>

      {adding && (
        <div className="grid gap-2 rounded-2xl bg-card p-4 ring-1 ring-border/80 md:grid-cols-3">
          {[
            ["name", "Supplier name"],
            ["supplier_code", "Supplier code"],
            ["gstin", "GSTIN"],
            ["phone", "Phone"],
            ["location", "Location"],
            ["default_payment_terms", "Payment terms"],
          ].map(([key, label]) => (
            <input
              key={key}
              value={form[key as keyof typeof form]}
              onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))}
              placeholder={label}
              className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40"
            />
          ))}
          <input
            value={form.notes}
            onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
            placeholder="Notes"
            className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40 md:col-span-2"
          />
          <button type="button" onClick={saveSupplier} disabled={!form.name.trim()} className="min-h-10 rounded-xl bg-sage px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-muted">
            Save supplier
          </button>
        </div>
      )}

      {suppliers.length ? (
        <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border/80">
          <div className="grid gap-3 border-b border-border/70 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted md:grid-cols-[1.4fr_0.8fr_1fr_1fr_0.7fr]">
            <span>Supplier</span>
            <span>Code</span>
            <span>GST / Phone</span>
            <span>Location</span>
            <span>Profile</span>
          </div>
          {suppliers.map((supplier) => {
            const linkedItems = store.itemMasters.filter((item) => item.supplier_id === supplier.id || item.supplier_name === supplier.name).length;
            const person = store.personForParty(supplier.id);
            return (
              <div key={supplier.id} className="grid gap-3 border-b border-border/50 px-4 py-3 text-sm last:border-b-0 md:grid-cols-[1.4fr_0.8fr_1fr_1fr_0.7fr]">
                <span>
                  <span className="block font-semibold text-ink">{supplier.name}</span>
                  <span className="text-xs font-medium text-muted">{linkedItems} linked items</span>
                </span>
                <span className="text-muted">{supplier.supplier_code || "Not set"}</span>
                <span className="text-muted">
                  <span className="block">{supplier.gstin || "GSTIN pending"}</span>
                  <span className="block text-xs">{supplier.phone || "No phone"}</span>
                </span>
                <span className="text-muted">{supplier.location || "No location"}</span>
                <span>{person ? <Link href={`/profiles/${person.id}`} className="text-sm font-semibold text-sageDark hover:underline">Open</Link> : <span className="text-muted">Linked</span>}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState>No matching suppliers.</EmptyState>
      )}
    </section>
  );
}

function CustomerMasterTab() {
  const store = useOSStore();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", notes: "" });

  const customers = useMemo(() => {
    return store.customerPassports
      .filter((passport) => matchesQuery([passport.display_name, passport.primary_phone, passport.status, passport.internal_notes], query))
      .slice(0, 80);
  }, [query, store.customerPassports]);

  const saveCustomer = () => {
    const created = store.createCustomer({ name: form.name, phone: form.phone || null, status: form.phone ? "active" : "walk_in", notes: form.notes || null });
    if (!created) return;
    setForm({ name: "", phone: "", notes: "" });
    setAdding(false);
  };

  return (
    <section className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search customer name or phone..."
            className="min-h-10 w-full rounded-xl bg-sageSoft/60 pl-9 pr-3 text-sm font-medium text-ink outline-none ring-1 ring-transparent placeholder:text-muted focus:bg-card focus:ring-sage/40"
          />
        </label>
        <button type="button" onClick={() => setAdding((open) => !open)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white hover:bg-sageDark">
          <Plus size={15} />
          Add customer
        </button>
      </div>

      {adding && (
        <div className="grid gap-2 rounded-2xl bg-card p-4 ring-1 ring-border/80 md:grid-cols-4">
          <input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Customer name" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <input value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} placeholder="Phone" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <input value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Notes" className="min-h-10 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:bg-card focus:ring-sage/40" />
          <button type="button" onClick={saveCustomer} disabled={!form.name.trim() && !form.phone.trim()} className="min-h-10 rounded-xl bg-sage px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-muted">
            Save customer
          </button>
        </div>
      )}

      {customers.length ? (
        <div className="overflow-hidden rounded-2xl bg-card ring-1 ring-border/80">
          <div className="grid gap-3 border-b border-border/70 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted md:grid-cols-[1.4fr_1fr_1.1fr_1fr_0.7fr]">
            <span>Customer</span>
            <span>Phone</span>
            <span>Preferences</span>
            <span>Activity</span>
            <span>Workspace</span>
          </div>
          {customers.map((customer) => {
            const interactions = store.interactions.filter((interaction) => interaction.customer_passport_id === customer.id || interaction.customer_id === customer.customer_id);
            const preferences = [
              ...customer.preferred_colours,
              ...customer.preferred_fabrics,
              ...customer.preferred_occasions,
              ...customer.preferred_categories,
            ].slice(0, 3);
            return (
              <div key={customer.id} className="grid gap-3 border-b border-border/50 px-4 py-3 text-sm last:border-b-0 md:grid-cols-[1.4fr_1fr_1.1fr_1fr_0.7fr]">
                <span>
                  <span className="block font-semibold text-ink">{customer.display_name}</span>
                  <span className="text-xs font-medium text-muted">{customer.status}</span>
                </span>
                <span className="text-muted">{customer.primary_phone || "No phone"}</span>
                <span className="text-muted">{preferences.length ? preferences.join(", ") : "No preferences yet"}</span>
                <span className="text-muted">{interactions.length} interactions</span>
                <span><Link href={`/sales?customer=${customer.id}`} className="text-sm font-semibold text-sageDark hover:underline">Open</Link></span>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState>No matching customers.</EmptyState>
      )}
    </section>
  );
}

export default function MasterPage() {
  const { activeTab, setActiveTab } = useMasterTab();

  return (
    <div className="grid gap-4">
      <nav className="flex flex-wrap gap-2" aria-label="Master tabs">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`inline-flex min-h-10 items-center rounded-xl px-3 text-sm font-semibold ring-1 ring-border/80 ${
              activeTab === tab.key ? "bg-sage text-white" : "bg-card text-ink hover:bg-sageSoft"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === "items" && <ItemMasterTab />}
      {activeTab === "suppliers" && <SupplierMasterTab />}
      {activeTab === "customers" && <CustomerMasterTab />}
    </div>
  );
}
