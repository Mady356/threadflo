"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Plus, Search, ShoppingBag, UserRound, X } from "lucide-react";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";

type SalesView = "ready" | "shown" | "liked" | "rejected" | "sold" | "alteration" | "returns" | "discount";
type SalesAction = { kind: "sell" | "discount" | "reject" | "alteration" | "return"; productId: string } | null;

const salesViewOptions: Array<{ value: SalesView; label: string }> = [
  { value: "ready", label: "Ready to Sell" },
  { value: "shown", label: "Shown Recently" },
  { value: "liked", label: "Liked" },
  { value: "rejected", label: "Rejected" },
  { value: "sold", label: "Sold" },
  { value: "alteration", label: "Alteration Pending" },
  { value: "returns", label: "Return Requested" },
  { value: "discount", label: "Discount Pending" },
];
const salesViewValues = salesViewOptions.map((option) => option.value);
const salesViewAliases: Record<string, SalesView> = {
  "ready-to-sell": "ready",
  catalogue: "ready",
  "shown-recently": "shown",
  "customer-feedback": "shown",
  "record-sale": "ready",
  "alteration-pending": "alteration",
  alterations: "alteration",
  "return-requested": "returns",
  "sales-returns": "returns",
  "discount-pending": "discount",
  "discount-approval": "discount",
  analysis: "ready",
};

const rejectionReasons = [
  "too heavy",
  "too light",
  "color mismatch",
  "too expensive",
  "fabric expectation mismatch",
  "blouse/dupatta mismatch",
  "family rejected",
  "other",
];

const textileColor = (product: T.Product) => {
  const text = `${product.title} ${product.color_note}`.toLowerCase();
  if (text.includes("blue")) return "Peacock teal";
  if (text.includes("rani") || text.includes("pink")) return "Rani pink";
  if (text.includes("green")) return "Mehendi green";
  if (text.includes("gold")) return "Ivory gold";
  return "Ajrakh indigo";
};

function productPrice(store: ReturnType<typeof useOSStore>, product: T.Product) {
  return store.inventoryUnits.find((unit) => unit.product_id === product.id)?.selling_price || Number(product.price_band.match(/\d+/)?.[0] || 10) * 1000;
}

function isReadyToSell(store: ReturnType<typeof useOSStore>, product: T.Product) {
  const stage = store.getCurrentProductVersion(product.id)?.stage;
  return product.status !== "sold" && ["finished_good", "ready_for_sale"].includes(stage || "");
}

function CustomerSelector({
  selectedPassport,
  onSelect,
  openCreateSignal = 0,
}: {
  selectedPassport: T.CustomerPassport | null;
  onSelect: (passportId: string | null) => void;
  openCreateSignal?: number;
}) {
  const s = useOSStore();
  const [customerQuery, setCustomerQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerStatus, setCustomerStatus] = useState("");
  const [prefs, setPrefs] = useState({
    budgetMin: selectedPassport?.preferred_budget_min ? String(selectedPassport.preferred_budget_min) : "",
    budgetMax: selectedPassport?.preferred_budget_max ? String(selectedPassport.preferred_budget_max) : "",
    categories: selectedPassport?.preferred_categories.join(", ") || "",
    colours: selectedPassport?.preferred_colours.join(", ") || "",
    fabrics: selectedPassport?.preferred_fabrics.join(", ") || "",
    occasions: selectedPassport?.preferred_occasions.join(", ") || "",
    notes: selectedPassport?.style_notes || "",
  });

  useEffect(() => {
    setPrefs({
      budgetMin: selectedPassport?.preferred_budget_min ? String(selectedPassport.preferred_budget_min) : "",
      budgetMax: selectedPassport?.preferred_budget_max ? String(selectedPassport.preferred_budget_max) : "",
      categories: selectedPassport?.preferred_categories.join(", ") || "",
      colours: selectedPassport?.preferred_colours.join(", ") || "",
      fabrics: selectedPassport?.preferred_fabrics.join(", ") || "",
      occasions: selectedPassport?.preferred_occasions.join(", ") || "",
      notes: selectedPassport?.style_notes || "",
    });
  }, [selectedPassport]);

  useEffect(() => {
    if (openCreateSignal > 0) setShowCreate(true);
  }, [openCreateSignal]);

  const customers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    return s.customerPassports
      .map((passport) => ({ passport, party: s.parties.find((party) => party.id === passport.customer_id) || null }))
      .filter(({ passport, party }) => !q || [passport.display_name, passport.primary_phone, party?.phone, party?.notes].some((value) => String(value || "").toLowerCase().includes(q)))
      .sort((a, b) => a.passport.display_name.localeCompare(b.passport.display_name));
  }, [customerQuery, s.customerPassports, s.parties]);

  const createCustomer = (walkIn = false) => {
    const result = s.createCustomer({
      name: walkIn ? "Walk-in customer" : customerName,
      phone: walkIn ? null : customerPhone,
      status: walkIn ? "walk_in" : "active",
      notes: walkIn ? "Created from Sales workspace." : null,
    });
    if (!result) {
      setCustomerStatus("Add a name or phone.");
      return;
    }
    setCustomerName("");
    setCustomerPhone("");
    setShowCreate(false);
    setCustomerStatus(`${result.passport.display_name} selected.`);
    onSelect(result.passport.id);
  };

  const savePreferences = () => {
    if (!selectedPassport) return;
    const split = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
    const updated = s.updateCustomerPassport(selectedPassport.id, {
      preferred_budget_min: prefs.budgetMin ? Number(prefs.budgetMin) : null,
      preferred_budget_max: prefs.budgetMax ? Number(prefs.budgetMax) : null,
      preferred_categories: split(prefs.categories),
      preferred_colours: split(prefs.colours),
      preferred_fabrics: split(prefs.fabrics),
      preferred_occasions: split(prefs.occasions),
      style_notes: prefs.notes || null,
    });
    setCustomerStatus(updated ? "Preferences saved." : "Could not save preferences.");
    if (updated) setShowPrefs(false);
  };

  const selectedParty = selectedPassport ? s.parties.find((party) => party.id === selectedPassport.customer_id) || null : null;
  const selectedInteractions = selectedPassport ? s.interactions.filter((item) => item.customer_passport_id === selectedPassport.id || item.customer_id === selectedPassport.customer_id) : [];
  const selectedPurchases = selectedPassport ? s.saleEntries.filter((sale) => sale.customer_passport_id === selectedPassport.id || sale.customer_id === selectedPassport.customer_id) : [];

  return (
    <SoftCard>
      <div className="grid gap-3 lg:grid-cols-[1fr_auto_auto]">
        <label className="flex min-h-14 items-center gap-3 rounded-2xl bg-mist px-4">
          <UserRound size={18} className="text-ink/40" />
          <input value={customerQuery} onChange={(event) => setCustomerQuery(event.target.value)} placeholder="Search customer name or phone..." className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35" />
        </label>
        <select value={selectedPassport?.id || ""} onChange={(event) => onSelect(event.target.value || null)} className="min-h-14 rounded-2xl bg-white px-4 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">
          <option value="">No customer selected</option>
          {customers.map(({ passport }) => <option key={passport.id} value={passport.id}>{passport.display_name}{passport.primary_phone ? ` · ${passport.primary_phone}` : ""}</option>)}
        </select>
        <button onClick={() => setShowCreate((value) => !value)} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-ink px-5 text-sm font-black text-white">
          <Plus size={18} />
          Create customer
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => createCustomer(true)} className="rounded-full bg-mist px-4 py-2 text-sm font-black text-ink">Walk-in customer</button>
        {selectedPassport && <button onClick={() => onSelect(null)} className="rounded-full bg-white px-4 py-2 text-sm font-black text-ink ring-1 ring-ink/10">Clear customer</button>}
      </div>

      {showCreate && (
        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto]">
          <input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Customer name" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
          <input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="Phone" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
          <button onClick={() => createCustomer(false)} className="rounded-2xl bg-healthy px-5 text-sm font-black text-white">Save</button>
        </div>
      )}

      {selectedPassport && (
        <div className="mt-4 rounded-[24px] bg-mist p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap gap-2"><StatusBadge value={selectedPassport.status} />{selectedPassport.otp_verified_at && <StatusBadge value="OTP verified" />}</div>
              <h2 className="mt-2 text-2xl font-black text-ink">{selectedPassport.display_name}</h2>
              <p className="mt-1 text-sm font-bold text-ink/55">{selectedPassport.primary_phone || selectedParty?.phone || "Phone pending"}</p>
              <p className="mt-2 text-sm font-bold text-ink/60">
                Budget: {selectedPassport.preferred_budget_min || selectedPassport.preferred_budget_max ? `Rs ${(selectedPassport.preferred_budget_min || 0).toLocaleString("en-IN")} - Rs ${(selectedPassport.preferred_budget_max || 0).toLocaleString("en-IN")}` : "Not set"}
              </p>
              <p className="mt-1 text-sm font-bold text-ink/60">Likes: {[...selectedPassport.preferred_colours, ...selectedPassport.preferred_fabrics, ...selectedPassport.preferred_occasions].slice(0, 5).join(", ") || "Not captured yet"}</p>
              <p className="mt-1 text-sm font-bold text-ink/60">Recent: {selectedInteractions.filter((item) => item.interaction_type === "liked").length} liked, {selectedPurchases.length} purchase, {s.alterationRequests.filter((item) => item.customer_passport_id === selectedPassport.id || item.customer_id === selectedPassport.customer_id).length} alteration</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/sales/customers/${selectedPassport.id}`} className="inline-flex min-h-11 items-center rounded-full bg-ink px-4 text-sm font-black text-white">Open Customer Passport</Link>
              <button onClick={() => setShowPrefs((value) => !value)} className="inline-flex min-h-11 items-center rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">Edit preferences</button>
            </div>
          </div>
          {showPrefs && (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <input value={prefs.budgetMin} onChange={(event) => setPrefs({ ...prefs, budgetMin: event.target.value })} placeholder="Budget min" className="min-h-11 rounded-2xl bg-white px-3 text-sm font-black outline-none" />
              <input value={prefs.budgetMax} onChange={(event) => setPrefs({ ...prefs, budgetMax: event.target.value })} placeholder="Budget max" className="min-h-11 rounded-2xl bg-white px-3 text-sm font-black outline-none" />
              <input value={prefs.categories} onChange={(event) => setPrefs({ ...prefs, categories: event.target.value })} placeholder="Categories" className="min-h-11 rounded-2xl bg-white px-3 text-sm font-black outline-none" />
              <input value={prefs.colours} onChange={(event) => setPrefs({ ...prefs, colours: event.target.value })} placeholder="Colours" className="min-h-11 rounded-2xl bg-white px-3 text-sm font-black outline-none" />
              <input value={prefs.fabrics} onChange={(event) => setPrefs({ ...prefs, fabrics: event.target.value })} placeholder="Fabrics" className="min-h-11 rounded-2xl bg-white px-3 text-sm font-black outline-none" />
              <input value={prefs.occasions} onChange={(event) => setPrefs({ ...prefs, occasions: event.target.value })} placeholder="Occasions" className="min-h-11 rounded-2xl bg-white px-3 text-sm font-black outline-none" />
              <textarea value={prefs.notes} onChange={(event) => setPrefs({ ...prefs, notes: event.target.value })} placeholder="Style notes" className="min-h-20 rounded-2xl bg-white px-3 py-3 text-sm font-black outline-none md:col-span-2" />
              <button onClick={savePreferences} className="min-h-11 rounded-full bg-healthy px-4 text-sm font-black text-white md:col-span-2">Save preferences</button>
            </div>
          )}
        </div>
      )}
      {customerStatus && <p className="mt-3 rounded-2xl bg-white px-3 py-2 text-sm font-black text-ink/60 ring-1 ring-ink/10">{customerStatus}</p>}
    </SoftCard>
  );
}

function SalesProductCard({
  product,
  selectedPassport,
  currentView,
  onAction,
  onStatus,
}: {
  product: T.Product;
  selectedPassport: T.CustomerPassport | null;
  currentView: SalesView;
  onAction: (action: SalesAction) => void;
  onStatus: (message: string) => void;
}) {
  const s = useOSStore();
  const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
  const location = s.locations.find((item) => item.id === product.current_location_id || item.id === unit?.location_id);
  const version = s.getCurrentProductVersion(product.id);
  const price = productPrice(s, product);
  const hasSale = s.saleLines.some((line) => line.product_id === product.id && s.saleEntries.some((sale) => sale.id === line.sale_entry_id));
  const matchNote = selectedPassport
    ? [
        selectedPassport.preferred_categories.includes(product.category) ? product.category : null,
        selectedPassport.preferred_colours.some((colour) => product.color_note.toLowerCase().includes(colour.toLowerCase())) ? product.color_note : null,
        selectedPassport.preferred_occasions[0] || null,
      ].filter(Boolean).slice(0, 2).join(" match · ") || "No clear match yet"
    : "Select customer for match";

  const record = (interaction_type: T.InteractionType, reason?: string) => {
    if (!selectedPassport && ["liked", "rejected", "asked_similar", "shortlisted"].includes(interaction_type)) {
      onStatus("Select or create a customer first.");
      return;
    }
    const result = s.recordCustomerInteraction({ customer_passport_id: selectedPassport?.id || null, product_id: product.id, interaction_type, reason });
    onStatus(result ? `${formatHumanLabel(interaction_type)} saved.` : "Could not save action.");
  };

  return (
    <article className="overflow-hidden rounded-[28px] bg-white shadow-satva ring-1 ring-ink/8">
      <div className="relative aspect-[4/3] overflow-hidden bg-mist">
        <TextileVisual title={product.title} color={textileColor(product)} category={product.category} />
        <div className="absolute left-3 top-3 flex flex-wrap gap-2"><StatusBadge value={formatStatusLabel(version?.stage || product.status)} /></div>
      </div>
      <div className="space-y-4 p-4">
        <div>
          <h2 className="text-xl font-black text-ink">{product.title}</h2>
          <p className="mt-1 text-sm font-bold text-ink/50">{location?.name || "Location pending"} · {unit?.status || product.status}</p>
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm font-black">
          <div className="rounded-2xl bg-mist p-3">Rs {price.toLocaleString("en-IN")}<br /><span className="text-xs text-ink/45">Price</span></div>
          <div className="rounded-2xl bg-mist p-3">{product.barcode || product.palki_sku || product.id}<br /><span className="text-xs text-ink/45">Code</span></div>
        </div>
        <p className="rounded-2xl bg-mist px-3 py-2 text-xs font-black text-ink/55">{matchNote}</p>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => record("shown")} className="min-h-11 rounded-full bg-mist px-3 text-sm font-black text-ink">Shown</button>
          <button onClick={() => record("liked")} className="min-h-11 rounded-full bg-mist px-3 text-sm font-black text-ink">Liked</button>
          <button onClick={() => onAction({ kind: "reject", productId: product.id })} className="min-h-11 rounded-full bg-mist px-3 text-sm font-black text-ink">Rejected</button>
          <button onClick={() => record("asked_similar")} className="min-h-11 rounded-full bg-mist px-3 text-sm font-black text-ink">Asked Similar</button>
        </div>
        <div className="grid gap-2">
          <button onClick={() => onAction({ kind: "sell", productId: product.id })} className="min-h-12 rounded-full bg-healthy px-4 text-sm font-black text-white">Sell</button>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <button onClick={() => onAction({ kind: "discount", productId: product.id })} className="min-h-10 rounded-full bg-white px-3 text-xs font-black text-ink ring-1 ring-ink/10">Discount</button>
            {selectedPassport && <button onClick={() => onAction({ kind: "alteration", productId: product.id })} className="min-h-10 rounded-full bg-white px-3 text-xs font-black text-ink ring-1 ring-ink/10">Alteration</button>}
            {(hasSale || currentView === "sold") && <button onClick={() => onAction({ kind: "return", productId: product.id })} className="min-h-10 rounded-full bg-white px-3 text-xs font-black text-ink ring-1 ring-ink/10">Return</button>}
            <Link href={`/products/${product.id}`} className="inline-flex min-h-10 items-center justify-center rounded-full bg-white px-3 text-xs font-black text-ink ring-1 ring-ink/10">Passport</Link>
          </div>
        </div>
      </div>
    </article>
  );
}

export function SalesWorkspace() {
  const s = useOSStore();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<SalesView>("ready");
  const [selectedPassportId, setSelectedPassportId] = useState<string | null>(null);
  const [createCustomerSignal, setCreateCustomerSignal] = useState(0);
  const [action, setAction] = useState<SalesAction>(null);
  const [status, setStatus] = useState("");
  const [salePrice, setSalePrice] = useState("");
  const [discount, setDiscount] = useState("0");
  const [occasion, setOccasion] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<"paid" | "pending_payment">("paid");
  const [discountPrice, setDiscountPrice] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [alterationInstructions, setAlterationInstructions] = useState("");
  const [alterationPay, setAlterationPay] = useState<T.AlterationRequest["charging_decision"]>("customer_pays");
  const [returnReason, setReturnReason] = useState("Fit issue");
  const [returnInventoryStatus, setReturnInventoryStatus] = useState<"Back to stock" | "Needs alteration" | "Damaged" | "Write-off">("Back to stock");
  const [rejectReason, setRejectReason] = useState(rejectionReasons[0]);
  const selectedPassport = selectedPassportId ? s.getCustomerPassport(selectedPassportId) : null;

  useEffect(() => {
    const requested = searchParams.get("view");
    if (!requested) return;
    const normalized = salesViewAliases[requested] || requested;
    if (salesViewValues.includes(normalized as SalesView)) setView(normalized as SalesView);
  }, [searchParams]);

  const productsForView = useMemo(() => {
    const q = query.trim().toLowerCase();
    const selectedInteractionIds = new Set(
      s.interactions
        .filter((interaction) => !selectedPassport || interaction.customer_passport_id === selectedPassport.id || interaction.customer_id === selectedPassport.customer_id)
        .filter((interaction) => {
          if (view === "shown") return interaction.interaction_type === "shown";
          if (view === "liked") return ["liked", "wishlisted", "shortlisted"].includes(interaction.interaction_type);
          if (view === "rejected") return interaction.interaction_type === "rejected";
          return false;
        })
        .map((interaction) => interaction.product_id)
    );
    const soldIds = new Set(s.saleLines.filter((line) => s.saleEntries.some((sale) => sale.id === line.sale_entry_id && (!selectedPassport || sale.customer_passport_id === selectedPassport.id || sale.customer_id === selectedPassport.customer_id))).map((line) => line.product_id));
    const alterationIds = new Set(s.alterationRequests.filter((item) => !["delivered", "cancelled"].includes(item.status) && (!selectedPassport || item.customer_passport_id === selectedPassport.id || item.customer_id === selectedPassport.customer_id)).map((item) => item.product_id));
    const returnIds = new Set(s.salesReturns.filter((item) => !selectedPassport || item.customer_passport_id === selectedPassport.id || item.customer_id === selectedPassport.customer_id).map((item) => item.product_id));
    const discountIds = new Set(s.discountRequests.filter((item) => item.status === "pending" && (!selectedPassport || item.customer_passport_id === selectedPassport.id || item.customer_id === selectedPassport.customer_id)).map((item) => item.product_id));
    return s.products
      .filter((product) => {
        if (view === "ready") return isReadyToSell(s, product);
        if (["shown", "liked", "rejected"].includes(view)) return selectedInteractionIds.has(product.id);
        if (view === "sold") return soldIds.has(product.id) || product.status === "sold";
        if (view === "alteration") return alterationIds.has(product.id);
        if (view === "returns") return returnIds.has(product.id);
        if (view === "discount") return discountIds.has(product.id);
        return true;
      })
      .filter((product) => {
        const location = s.locations.find((item) => item.id === product.current_location_id)?.name || "";
        const customerText = selectedPassport ? `${selectedPassport.display_name} ${selectedPassport.primary_phone}` : "";
        return !q || [product.title, product.category, product.color_note, product.barcode, product.palki_sku, location, customerText].some((value) => String(value || "").toLowerCase().includes(q));
      });
  }, [query, s, selectedPassport, view]);

  const actionProduct = action ? s.products.find((product) => product.id === action.productId) || null : null;

  const openAction = (next: SalesAction) => {
    setAction(next);
    setStatus("");
    if (next?.productId) {
      const product = s.products.find((item) => item.id === next.productId);
      if (product) {
        const price = productPrice(s, product);
        setSalePrice(String(price));
        setDiscountPrice(String(Math.max(0, price - 1000)));
      }
    }
  };

  const closeAction = () => {
    setAction(null);
    setDiscount("0");
    setOccasion("");
    setDiscountReason("");
    setAlterationInstructions("");
    setReturnReason("Fit issue");
    setReturnInventoryStatus("Back to stock");
    setRejectReason(rejectionReasons[0]);
  };

  const submitAction = () => {
    if (!action || !actionProduct) return;
    if (action.kind === "reject") {
      if (!selectedPassport) {
        setStatus("Select or create a customer first.");
        return;
      }
      const result = s.recordCustomerInteraction({ customer_passport_id: selectedPassport.id, product_id: actionProduct.id, interaction_type: "rejected", reason: rejectReason });
      setStatus(result ? "Rejection saved." : "Could not save rejection.");
      if (result) closeAction();
      return;
    }
    if (action.kind === "sell") {
      const result = s.recordPassportSale({ customer_passport_id: selectedPassport?.id || null, product_id: actionProduct.id, sale_price: Number(salePrice || 0), discount: Number(discount || 0), occasion, payment_status: paymentStatus });
      setStatus(result ? "Sale recorded." : "Could not record sale.");
      if (result) closeAction();
      return;
    }
    if (action.kind === "discount") {
      const result = s.createDiscountRequest({ customer_passport_id: selectedPassport?.id || null, product_id: actionProduct.id, requested_price: Number(discountPrice || 0), reason: discountReason });
      setStatus(result ? "Discount request saved." : "Add requested price and reason.");
      if (result) closeAction();
      return;
    }
    if (action.kind === "alteration") {
      if (!selectedPassport) {
        setStatus("Select or create a customer first.");
        return;
      }
      const result = s.createPassportAlteration({ customer_passport_id: selectedPassport.id, product_id: actionProduct.id, instructions: alterationInstructions, charging_decision: alterationPay });
      setStatus(result ? "Alteration request created." : "Add alteration instructions.");
      if (result) closeAction();
      return;
    }
    if (action.kind === "return") {
      const saleLine = s.saleLines.find((line) => line.product_id === actionProduct.id && s.saleEntries.some((sale) => sale.id === line.sale_entry_id && (!selectedPassport || sale.customer_passport_id === selectedPassport.id || sale.customer_id === selectedPassport.customer_id)));
      const sale = saleLine ? s.saleEntries.find((entry) => entry.id === saleLine.sale_entry_id) : null;
      if (!sale) {
        setStatus("No completed sale found for this return.");
        return;
      }
      const result = s.createPassportSalesReturn({ customer_passport_id: selectedPassport?.id || sale.customer_passport_id || null, sale_id: sale.id, product_id: actionProduct.id, reason: returnReason, inventory_status_after_return: returnInventoryStatus });
      setStatus(result ? "Return recorded." : "Could not record return.");
      if (result) closeAction();
    }
  };

  const pendingDiscounts = s.discountRequests.filter((item) => item.status === "pending");

  return (
    <div className="space-y-5">
      <SoftCard>
        <div className="grid gap-3 lg:grid-cols-[1fr_auto]">
          <label className="flex min-h-14 items-center gap-3 rounded-2xl bg-mist px-4">
            <Search size={18} className="text-ink/40" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search products, customers, phone, barcode..." className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35" />
          </label>
          <button onClick={() => { setSelectedPassportId(null); setCreateCustomerSignal((value) => value + 1); }} className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-ink px-5 text-sm font-black text-white">
            <UserRound size={18} />
            New customer
          </button>
        </div>
        <div className="mt-4 max-w-sm">
          <FilterDropdown label="View" value={view} options={salesViewOptions} onChange={setView} />
        </div>
      </SoftCard>

      <CustomerSelector selectedPassport={selectedPassport} onSelect={setSelectedPassportId} openCreateSignal={createCustomerSignal} />

      {status && <p className="rounded-2xl bg-white px-4 py-3 text-sm font-black text-ink/65 shadow-sm ring-1 ring-ink/10">{status}</p>}

      {view === "discount" && pendingDiscounts.length > 0 && (
        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {pendingDiscounts.map((request) => {
            const product = s.products.find((item) => item.id === request.product_id);
            const customer = request.customer_passport_id ? s.getCustomerPassport(request.customer_passport_id) : null;
            return (
              <article key={request.id} className="rounded-[24px] bg-white p-4 shadow-satva ring-1 ring-ink/5">
                <StatusBadge value="Discount Pending" />
                <h3 className="mt-3 text-lg font-black text-ink">{product?.title || "Product"}</h3>
                <p className="mt-1 text-sm font-bold text-ink/55">{customer?.display_name || "No customer"} · Rs {request.original_price.toLocaleString("en-IN")} to Rs {request.requested_price.toLocaleString("en-IN")}</p>
                <p className="mt-2 rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60">{request.reason}</p>
                <div className="mt-4 flex gap-2">
                  <button onClick={() => s.decideDiscountRequest(request.id, "approved")} className="min-h-10 rounded-full bg-healthy px-4 text-sm font-black text-white">Approve</button>
                  <button onClick={() => s.decideDiscountRequest(request.id, "rejected")} className="min-h-10 rounded-full bg-urgent px-4 text-sm font-black text-white">Reject</button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {productsForView.length ? (
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {productsForView.map((product) => (
            <SalesProductCard key={product.id} product={product} selectedPassport={selectedPassport} currentView={view} onAction={openAction} onStatus={setStatus} />
          ))}
        </section>
      ) : (
        <SoftCard>
          <div className="flex min-h-36 flex-col items-center justify-center text-center">
            <ShoppingBag className="text-ink/25" size={34} />
            <p className="mt-3 text-lg font-black text-ink">No products in this view</p>
            <Link href="/production" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">Open Production</Link>
          </div>
        </SoftCard>
      )}

      {action && actionProduct && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 md:items-center">
          <div className="w-full max-w-xl rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/10">
            <div className="flex items-start justify-between gap-4">
              <div>
                <StatusBadge value={formatHumanLabel(action.kind)} />
                <h2 className="mt-2 text-2xl font-black text-ink">{actionProduct.title}</h2>
                <p className="mt-1 text-sm font-bold text-ink/50">{selectedPassport?.display_name || "Walk-in customer"}</p>
              </div>
              <button onClick={closeAction} className="rounded-full bg-mist p-2 text-ink" aria-label="Close"><X size={18} /></button>
            </div>

            {action.kind === "reject" && (
              <div className="mt-5 grid gap-3">
                <select value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none">
                  {rejectionReasons.map((reason) => <option key={reason} value={reason}>{formatHumanLabel(reason)}</option>)}
                </select>
              </div>
            )}

            {action.kind === "sell" && (
              <div className="mt-5 grid gap-3 md:grid-cols-2">
                <input value={salePrice} onChange={(event) => setSalePrice(event.target.value)} type="number" placeholder="Sale price" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
                <input value={discount} onChange={(event) => setDiscount(event.target.value)} type="number" placeholder="Discount" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
                <input value={occasion} onChange={(event) => setOccasion(event.target.value)} placeholder="Occasion" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
                <select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as "paid" | "pending_payment")} className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none">
                  <option value="paid">Paid</option>
                  <option value="pending_payment">Pending payment</option>
                </select>
              </div>
            )}

            {action.kind === "discount" && (
              <div className="mt-5 grid gap-3">
                <input value={discountPrice} onChange={(event) => setDiscountPrice(event.target.value)} type="number" placeholder="Requested price" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
                <textarea value={discountReason} onChange={(event) => setDiscountReason(event.target.value)} placeholder="Reason" className="min-h-24 rounded-2xl bg-mist px-4 py-3 text-sm font-black outline-none" />
              </div>
            )}

            {action.kind === "alteration" && (
              <div className="mt-5 grid gap-3">
                <textarea value={alterationInstructions} onChange={(event) => setAlterationInstructions(event.target.value)} placeholder="Alteration instructions" className="min-h-24 rounded-2xl bg-mist px-4 py-3 text-sm font-black outline-none" />
                <select value={alterationPay} onChange={(event) => setAlterationPay(event.target.value as T.AlterationRequest["charging_decision"])} className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none">
                  <option value="customer_pays">Customer pays</option>
                  <option value="store_absorbs">Store absorbs</option>
                  <option value="production_fault_free">Production fault/free</option>
                </select>
              </div>
            )}

            {action.kind === "return" && (
              <div className="mt-5 grid gap-3">
                <select value={returnReason} onChange={(event) => setReturnReason(event.target.value)} className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none">
                  {["Fit issue", "Color issue", "Defect", "Changed mind", "Family rejected", "Late delivery", "Other"].map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                </select>
                <select value={returnInventoryStatus} onChange={(event) => setReturnInventoryStatus(event.target.value as typeof returnInventoryStatus)} className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none">
                  <option value="Back to stock">Back to stock</option>
                  <option value="Needs alteration">Needs alteration</option>
                  <option value="Damaged">Damaged</option>
                  <option value="Write-off">Write-off</option>
                </select>
              </div>
            )}

            <button onClick={submitAction} className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-healthy px-5 text-sm font-black text-white">
              Save <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
