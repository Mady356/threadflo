"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight, LogIn, Phone, Search, ShoppingBag, Sparkles, Store, UserPlus, X } from "lucide-react";
import { BulkActionBar, PassportSelectionToolbar, PassportSelectButton } from "@/components/os/BulkActionBar";
import { SoftCard } from "@/components/os/SoftCard";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";

type SalesView = "for_you" | "cart" | "all" | "discount";
type SalesBudgetFilter = "all" | "under_10000" | "10000_25000" | "25000_50000" | "50000_plus";
type SalesAction = { kind: "sell" | "discount" | "reject" | "alteration" | "return"; productId: string } | null;
type SalesProductResult = { product: T.Product; reason: string };

const salesShelfOptions: Array<{ value: SalesView; label: string; icon: typeof Sparkles }> = [
  { value: "for_you", label: "For You", icon: Sparkles },
  { value: "cart", label: "Cart", icon: ShoppingBag },
  { value: "all", label: "Inventory", icon: Store },
];
const salesViewValues = [...salesShelfOptions.map((option) => option.value), "discount"];
const salesViewAliases: Record<string, SalesView> = {
  "ready-to-sell": "all",
  ready: "all",
  catalogue: "all",
  "shown-recently": "for_you",
  "customer-feedback": "for_you",
  "record-sale": "all",
  "alteration-pending": "for_you",
  alterations: "for_you",
  "return-requested": "for_you",
  "sales-returns": "for_you",
  "discount-pending": "discount",
  "discount-approval": "discount",
  analysis: "for_you",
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

const budgetOptions: Array<{ value: SalesBudgetFilter; label: string }> = [
  { value: "all", label: "All budgets" },
  { value: "under_10000", label: "Under Rs 10k" },
  { value: "10000_25000", label: "Rs 10k-25k" },
  { value: "25000_50000", label: "Rs 25k-50k" },
  { value: "50000_plus", label: "Rs 50k+" },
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

function getSalesRecommendations(store: ReturnType<typeof useOSStore>, customer: T.CustomerPassport | null, products: T.Product[]) {
  const readyProducts = products.filter((product) => isReadyToSell(store, product));
  const asResult = (product: T.Product, reason = "Ready to sell"): SalesProductResult => ({ product, reason });
  if (!customer) {
    return {
      forCustomer: readyProducts.map((product) => asResult(product)),
      previousCart: [] as SalesProductResult[],
      similarToLiked: [] as SalesProductResult[],
      withinBudget: [] as SalesProductResult[],
      occasionPicks: [] as SalesProductResult[],
      history: [] as SalesProductResult[],
      allProducts: readyProducts.map((product) => asResult(product)),
    };
  }
  const interactions = store.interactions.filter((item) => item.customer_passport_id === customer.id || item.customer_id === customer.customer_id);
  const rejectedIds = new Set(interactions.filter((item) => item.interaction_type === "rejected").map((item) => item.product_id));
  const likedIds = new Set(interactions.filter((item) => ["liked", "shortlisted", "wishlisted", "carted", "asked_similar"].includes(item.interaction_type)).map((item) => item.product_id));
  const shownIds = new Set(interactions.filter((item) => ["shown", "liked", "rejected", "asked_similar", "carted", "removed_from_cart", "sold", "returned"].includes(item.interaction_type)).map((item) => item.product_id));
  const cart = store.getActiveCustomerCart(customer.id);
  const cartIds = new Set(store.customerCartItems.filter((item) => cart && item.customer_cart_id === cart.id && item.status === "active").map((item) => item.product_passport_id));
  const likedProducts = store.products.filter((product) => likedIds.has(product.id));
  const likedCategories = new Set(likedProducts.map((product) => product.category));
  const likedTypes = new Set(likedProducts.map((product) => product.product_type));
  const preferenceText = [
    ...customer.preferred_categories,
    ...customer.preferred_colours,
    ...customer.preferred_fabrics,
    ...customer.preferred_occasions,
    ...store.customerPreferences.filter((pref) => pref.customer_passport_id === customer.id).map((pref) => pref.preference_value),
  ].join(" ").toLowerCase();
  const reasonFor = (product: T.Product) => {
    const price = productPrice(store, product);
    const text = `${product.title} ${product.category} ${product.product_type} ${product.color_note}`.toLowerCase();
    const reasons: string[] = [];
    if (customer.preferred_budget_min || customer.preferred_budget_max) {
      const min = customer.preferred_budget_min || 0;
      const max = customer.preferred_budget_max || Number.MAX_SAFE_INTEGER;
      if (price >= min && price <= max) reasons.push("Within budget");
    }
    if (customer.preferred_categories.some((value) => text.includes(value.toLowerCase()))) reasons.push("Preferred category");
    if (customer.preferred_colours.some((value) => text.includes(value.toLowerCase()))) reasons.push("Preferred colour");
    if (customer.preferred_fabrics.some((value) => text.includes(value.toLowerCase()))) reasons.push("Preferred fabric");
    if (customer.preferred_occasions.some((value) => text.includes(value.toLowerCase()) || preferenceText.includes(value.toLowerCase()))) reasons.push(`${customer.preferred_occasions[0]} occasion`);
    if (likedCategories.has(product.category) || likedTypes.has(product.product_type)) reasons.push("Similar to liked");
    if (cartIds.has(product.id)) reasons.push("In shortlist");
    return reasons[0] || "Ready to sell";
  };
  const scoreFor = (product: T.Product) => {
    if (rejectedIds.has(product.id)) return -20;
    const reason = reasonFor(product);
    let score = reason === "Ready to sell" ? 0 : 3;
    if (likedCategories.has(product.category)) score += 2;
    if (likedTypes.has(product.product_type)) score += 1;
    if (cartIds.has(product.id)) score += 4;
    if (shownIds.has(product.id)) score -= 1;
    return score;
  };
  const ranked = readyProducts
    .map((product) => ({ product, reason: reasonFor(product), score: scoreFor(product) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score || a.product.title.localeCompare(b.product.title))
    .map(({ product, reason }) => ({ product, reason }));
  const historyIds = new Set([...Array.from(shownIds), ...Array.from(rejectedIds), ...Array.from(likedIds)]);
  return {
    forCustomer: ranked.length ? ranked : readyProducts.map((product) => asResult(product)),
    previousCart: readyProducts.filter((product) => cartIds.has(product.id)).map((product) => asResult(product, "In shortlist")),
    similarToLiked: readyProducts.filter((product) => !rejectedIds.has(product.id) && !likedIds.has(product.id) && (likedCategories.has(product.category) || likedTypes.has(product.product_type))).map((product) => asResult(product, "Similar to liked")),
    withinBudget: readyProducts.filter((product) => {
      const price = productPrice(store, product);
      const min = customer.preferred_budget_min || 0;
      const max = customer.preferred_budget_max || Number.MAX_SAFE_INTEGER;
      return !rejectedIds.has(product.id) && (customer.preferred_budget_min || customer.preferred_budget_max) && price >= min && price <= max;
    }).map((product) => asResult(product, "Within budget")),
    occasionPicks: readyProducts.filter((product) => !rejectedIds.has(product.id) && customer.preferred_occasions.some((occasion) => `${product.title} ${product.category} ${product.color_note}`.toLowerCase().includes(occasion.toLowerCase()) || preferenceText.includes(occasion.toLowerCase()))).map((product) => asResult(product, "Matches occasion")),
    history: store.products.filter((product) => historyIds.has(product.id)).map((product) => {
      const latest = interactions.find((item) => item.product_id === product.id);
      return asResult(product, latest ? formatHumanLabel(latest.interaction_type) : "Customer history");
    }),
    allProducts: readyProducts.map((product) => asResult(product, reasonFor(product))),
  };
}

function SalesFilterBar({
  query,
  onQueryChange,
  category,
  onCategoryChange,
  productType,
  onProductTypeChange,
  location,
  onLocationChange,
  budget,
  onBudgetChange,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  category: string;
  onCategoryChange: (value: string) => void;
  productType: string;
  onProductTypeChange: (value: string) => void;
  location: string;
  onLocationChange: (value: string) => void;
  budget: SalesBudgetFilter;
  onBudgetChange: (value: SalesBudgetFilter) => void;
}) {
  const s = useOSStore();
  const readyProducts = s.products.filter((product) => isReadyToSell(s, product));
  const categories = Array.from(new Set(readyProducts.map((product) => product.category).filter(Boolean))).sort();
  const productTypes = Array.from(new Set(readyProducts.map((product) => product.product_type).filter(Boolean))).sort();
  const locations = Array.from(new Set(readyProducts.map((product) => s.locations.find((item) => item.id === product.current_location_id)?.name).filter(Boolean) as string[])).sort();

  return (
    <SoftCard>
      <div className="grid gap-3">
        <label className="flex min-h-14 items-center gap-3 rounded-2xl bg-mist px-4">
          <Search size={18} className="text-ink/40" />
          <input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Search product, colour, fabric, occasion, barcode..." className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35" />
        </label>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <select value={category} onChange={(event) => onCategoryChange(event.target.value)} className="min-h-11 rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">
            <option value="all">All categories</option>
            {categories.map((item) => <option key={item} value={item}>{formatHumanLabel(item)}</option>)}
          </select>
          <select value={productType} onChange={(event) => onProductTypeChange(event.target.value)} className="min-h-11 rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">
            <option value="all">All products</option>
            {productTypes.map((item) => <option key={item} value={item}>{formatHumanLabel(item)}</option>)}
          </select>
          <select value={location} onChange={(event) => onLocationChange(event.target.value)} className="min-h-11 rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">
            <option value="all">All locations</option>
            {locations.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <select value={budget} onChange={(event) => onBudgetChange(event.target.value as SalesBudgetFilter)} className="min-h-11 rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">
            {budgetOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </div>
      </div>
    </SoftCard>
  );
}

function CustomerSelector({
  selectedPassport,
  onSelect,
}: {
  selectedPassport: T.CustomerPassport | null;
  onSelect: (passportId: string | null) => void;
}) {
  const s = useOSStore();
  const [customerQuery, setCustomerQuery] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup" | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [phoneLogin, setPhoneLogin] = useState("");
  const [customerStatus, setCustomerStatus] = useState("");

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
    setAuthMode(null);
    setCustomerStatus(`${result.passport.display_name} selected.`);
    onSelect(result.passport.id);
  };

  const findOrCreateByPhone = () => {
    const phone = phoneLogin.replace(/[^\d+]/g, "").trim();
    if (!phone) {
      setCustomerStatus("Enter a phone number.");
      return;
    }
    const existing = s.customerPassports.find((passport) => String(passport.primary_phone || "").replace(/[^\d+]/g, "") === phone)
      || s.customerPassports.find((passport) => {
        const party = s.parties.find((item) => item.id === passport.customer_id);
        return String(party?.phone || "").replace(/[^\d+]/g, "") === phone;
      });
    if (existing) {
      onSelect(existing.id);
      setAuthMode(null);
      setCustomerStatus(`${existing.display_name} selected.`);
      return;
    }
    const result = s.createCustomer({ phone, status: "active", notes: "Created from internal Sales phone lookup." });
    if (!result) {
      setCustomerStatus("Could not create customer.");
      return;
    }
    onSelect(result.passport.id);
    setAuthMode(null);
    setCustomerStatus("Customer shell created from phone.");
  };

  return (
    <SoftCard>
      <div className="flex flex-col items-start gap-2">
        <button onClick={() => setAuthMode("login")} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-ink px-4 text-xs font-black text-white">
          <LogIn size={14} />
          Login
        </button>
        <button onClick={() => setAuthMode("signup")} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-white px-4 text-xs font-black text-ink ring-1 ring-ink/10">
          <UserPlus size={14} />
          Sign up
        </button>
      </div>

      {authMode && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-4 md:items-center">
          <div className="w-full max-w-md rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/10">
            <div className="flex items-start justify-between gap-4">
              <div>
                <StatusBadge value={authMode === "login" ? "Customer Login" : "Customer Sign Up"} />
                <h2 className="mt-2 text-2xl font-black text-ink">{authMode === "login" ? "Login" : "Sign up"}</h2>
              </div>
              <button onClick={() => setAuthMode(null)} className="rounded-full bg-mist p-2 text-ink" aria-label="Close"><X size={18} /></button>
            </div>

            <div className="mt-5 grid gap-3">
              <button disabled className="flex min-h-12 items-center justify-center rounded-2xl bg-mist px-4 text-sm font-black text-ink/35">
                Continue with Google · Not configured
              </button>
              <div className="grid gap-2">
                <label className="flex min-h-12 items-center gap-3 rounded-2xl bg-mist px-4">
                  <Phone size={16} className="text-ink/40" />
                  <input value={phoneLogin} onChange={(event) => setPhoneLogin(event.target.value)} placeholder="Phone number" className="w-full bg-transparent text-sm font-black outline-none placeholder:text-ink/35" />
                </label>
                <button onClick={findOrCreateByPhone} className="min-h-12 rounded-2xl bg-ink px-4 text-sm font-black text-white">Continue with phone</button>
              </div>

              {authMode === "login" && (
                <div className="grid gap-2">
                  <input value={customerQuery} onChange={(event) => setCustomerQuery(event.target.value)} placeholder="Search existing customer" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
                  <select value={selectedPassport?.id || ""} onChange={(event) => { onSelect(event.target.value || null); if (event.target.value) setAuthMode(null); }} className="min-h-12 rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">
                    <option value="">Select customer</option>
                    {customers.map(({ passport }) => <option key={passport.id} value={passport.id}>{passport.display_name}{passport.primary_phone ? ` · ${passport.primary_phone}` : ""}</option>)}
                  </select>
                </div>
              )}

              {authMode === "signup" && (
                <div className="grid gap-2">
                  <input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Customer name" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
                  <input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="Phone" className="min-h-12 rounded-2xl bg-mist px-4 text-sm font-black outline-none" />
                  <button onClick={() => createCustomer(false)} className="min-h-12 rounded-2xl bg-healthy px-4 text-sm font-black text-white">Create customer</button>
                </div>
              )}

              <button onClick={() => createCustomer(true)} className="min-h-11 rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">Continue as walk-in customer</button>
              {customerStatus && <p className="rounded-2xl bg-mist px-3 py-2 text-sm font-black text-ink/60">{customerStatus}</p>}
              <p className="text-xs font-bold text-ink/40">Phone lookup opens or creates a Customer Passport. OTP and Google sign-in stay hidden until providers are configured.</p>
            </div>
          </div>
        </div>
      )}
    </SoftCard>
  );
}

function SalesProductCard({
  product,
  reason,
  selectedPassport,
  inCart,
  selectionMode,
  selected,
  onToggleSelected,
  onCart,
  onAction,
}: {
  product: T.Product;
  reason: string;
  selectedPassport: T.CustomerPassport | null;
  inCart: boolean;
  selectionMode: boolean;
  selected: boolean;
  onToggleSelected: () => void;
  onCart: (productId: string, nextInCart: boolean) => void;
  onAction: (action: SalesAction) => void;
}) {
  const s = useOSStore();
  const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
  const location = s.locations.find((item) => item.id === product.current_location_id || item.id === unit?.location_id);
  const version = s.getCurrentProductVersion(product.id);
  const price = productPrice(s, product);
  const imageState = getCustomerFacingProductImage(s.media.filter((item) => item.product_id === product.id));
  const passportHref = `/products/${product.id}?tab=sales${selectedPassport ? `&customer=${selectedPassport.id}` : ""}`;
  const matchNote = selectedPassport
    ? reason !== "Ready to sell" ? reason : [
        selectedPassport.preferred_categories.includes(product.category) ? product.category : null,
        selectedPassport.preferred_colours.some((colour) => product.color_note.toLowerCase().includes(colour.toLowerCase())) ? product.color_note : null,
        selectedPassport.preferred_occasions[0] || null,
      ].filter(Boolean).slice(0, 2).join(" match · ") || "No clear match yet"
    : "Select customer for match";

  return (
    <article className="overflow-hidden rounded-[24px] bg-white shadow-satva ring-1 ring-ink/5">
      <div className="grid gap-4 p-4 md:grid-cols-[120px_1fr_auto]">
        <Link href={passportHref} className="overflow-hidden rounded-2xl bg-mist">
          <div className="relative aspect-[4/5] w-full">
            {imageState.imageUrl ? (
              <img src={imageState.imageUrl} alt={product.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                <TextileVisual title={product.title} color={textileColor(product)} category={product.category} />
                <span className="absolute bottom-3 left-3 right-3 rounded-full bg-white/90 px-3 py-2 text-xs font-black text-ink shadow-sm">
                  {imageState.status === "pending_review" ? "Catalogue photo pending review" : imageState.status === "rejected" ? "Catalogue photo rejected" : "Catalogue photo needed"}
                </span>
              </div>
            )}
          </div>
        </Link>

        <div className="min-w-0">
          <div className="flex flex-wrap gap-2">
            <StatusBadge value={formatStatusLabel(version?.stage || product.status)} />
            <StatusBadge value={unit?.status || product.status} />
            <StatusBadge value="Ready to sell" />
          </div>
          <h3 className="mt-2 text-xl font-black text-ink">{product.title}</h3>
          <p className="mt-1 text-sm font-semibold text-ink/50">
            {formatHumanLabel(product.product_type)} · Rs {price.toLocaleString("en-IN")}
          </p>
          <div className="mt-3 grid gap-1 text-sm font-bold text-ink/55 sm:grid-cols-2">
            <p>{unit?.quantity ?? version?.quantity ?? 1} {version?.unit || "pcs"}</p>
            <p>{location?.name || "Location pending"}</p>
            <p className="font-mono text-xs">Code {product.id}</p>
            <p className="font-mono text-xs">Barcode {product.barcode || product.palki_sku || "—"}</p>
          </div>
          <p className="mt-3 rounded-2xl bg-mist px-3 py-2 text-xs font-black text-ink/55">{matchNote}</p>
        </div>

        <div className="flex flex-row flex-wrap gap-2 md:flex-col md:items-stretch">
          {selectionMode && <PassportSelectButton selected={selected} onToggle={onToggleSelected} />}
          <Link href={passportHref} className="inline-flex min-h-11 items-center justify-center rounded-full bg-ink px-4 text-sm font-black text-white">
            Open Passport
          </Link>
          <button onClick={() => onCart(product.id, !inCart)} className={`inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-black ${inCart ? "bg-white text-ink ring-1 ring-ink/10" : "bg-mist text-ink"}`}>
            {inCart ? "Remove Cart" : "Add to Cart"}
          </button>
          <button onClick={() => onAction({ kind: "sell", productId: product.id })} className="inline-flex min-h-11 items-center justify-center rounded-full bg-healthy px-4 text-sm font-black text-white">
            Sell
          </button>
        </div>
      </div>
    </article>
  );
}

export function SalesWorkspace() {
  const s = useOSStore();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<SalesView>("for_you");
  const [selectedPassportId, setSelectedPassportId] = useState<string | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [productTypeFilter, setProductTypeFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [budgetFilter, setBudgetFilter] = useState<SalesBudgetFilter>("all");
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

  const selectedCart = selectedPassport ? s.getActiveCustomerCart(selectedPassport.id) : null;
  const selectedCartProductIds = useMemo(() => new Set(s.customerCartItems.filter((item) => selectedCart && item.customer_cart_id === selectedCart.id && item.status === "active").map((item) => item.product_passport_id)), [s.customerCartItems, selectedCart]);
  const recommendations = useMemo(() => getSalesRecommendations(s, selectedPassport, s.products), [s, selectedPassport]);
  const productsForView = useMemo<SalesProductResult[]>(() => {
    const q = query.trim().toLowerCase();
    const discountIds = new Set(s.discountRequests.filter((item) => item.status === "pending" && (!selectedPassport || item.customer_passport_id === selectedPassport.id || item.customer_id === selectedPassport.customer_id)).map((item) => item.product_id));
    const source = !selectedPassport
      ? recommendations.allProducts
      : view === "cart"
        ? recommendations.previousCart
        : view === "all"
          ? recommendations.allProducts
          : view === "discount"
            ? recommendations.allProducts.filter((item) => discountIds.has(item.product.id))
            : recommendations.forCustomer;
    return source.filter(({ product }) => {
        const location = s.locations.find((item) => item.id === product.current_location_id)?.name || "";
        const stage = s.getCurrentProductVersion(product.id)?.stage || "";
        const price = productPrice(s, product);
        const matchesQuery = !q || [product.title, product.category, product.product_type, product.color_note, product.barcode, product.palki_sku, product.price_band, stage, location].some((value) => String(value || "").toLowerCase().includes(q));
        const matchesCategory = categoryFilter === "all" || product.category === categoryFilter;
        const matchesType = productTypeFilter === "all" || product.product_type === productTypeFilter;
        const matchesLocation = locationFilter === "all" || location === locationFilter;
        const matchesBudget =
          budgetFilter === "all"
          || (budgetFilter === "under_10000" && price < 10000)
          || (budgetFilter === "10000_25000" && price >= 10000 && price <= 25000)
          || (budgetFilter === "25000_50000" && price > 25000 && price <= 50000)
          || (budgetFilter === "50000_plus" && price > 50000);
        return matchesQuery && matchesCategory && matchesType && matchesLocation && matchesBudget;
      });
  }, [query, s, selectedPassport, view, recommendations, categoryFilter, productTypeFilter, locationFilter, budgetFilter]);

  const actionProduct = action ? s.products.find((product) => product.id === action.productId) || null : null;
  const toggleSelectedProduct = (productId: string) => {
    setSelectionMode(true);
    setSelectedProductIds((current) => current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]);
  };
  const clearSelection = () => {
    setSelectedProductIds([]);
    setSelectionMode(false);
  };
  const toggleSelectionMode = () => {
    setSelectionMode((current) => {
      if (current) setSelectedProductIds([]);
      return !current;
    });
  };
  const selectAllVisible = () => {
    setSelectionMode(true);
    setSelectedProductIds(productsForView.map((item) => item.product.id));
  };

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
  const addSelectedToCart = () => {
    if (!selectedPassport) {
      setStatus("Select or create a customer first.");
      return;
    }
    let saved = 0;
    selectedProductIds.forEach((productId) => {
      if (s.addProductToCustomerCart(selectedPassport.id, productId)) saved += 1;
    });
    setStatus(saved ? `${saved} product${saved === 1 ? "" : "s"} added to cart / shortlist.` : "Could not update cart / shortlist.");
    if (saved) clearSelection();
  };
  const toggleCustomerCart = (productId: string, addToCart: boolean) => {
    if (!selectedPassport) {
      setStatus("Select or create a customer first.");
      return;
    }
    const result = addToCart
      ? s.addProductToCustomerCart(selectedPassport.id, productId)
      : s.removeProductFromCustomerCart(selectedPassport.id, productId);
    setStatus(result ? (addToCart ? "Added to cart / shortlist." : "Removed from cart / shortlist.") : "Could not update cart / shortlist.");
  };

  return (
    <div className="space-y-5 pb-24">
      <CustomerSelector selectedPassport={selectedPassport} onSelect={setSelectedPassportId} />

      <SalesFilterBar
        query={query}
        onQueryChange={setQuery}
        category={categoryFilter}
        onCategoryChange={setCategoryFilter}
        productType={productTypeFilter}
        onProductTypeChange={setProductTypeFilter}
        location={locationFilter}
        onLocationChange={setLocationFilter}
        budget={budgetFilter}
        onBudgetChange={setBudgetFilter}
      />

      <PassportSelectionToolbar
        active={selectionMode}
        selectedCount={selectedProductIds.length}
        totalCount={productsForView.length}
        onToggle={toggleSelectionMode}
        onClear={clearSelection}
        onSelectAll={selectAllVisible}
        label="Select sales passports"
      />

      {status && <p className="rounded-2xl bg-white px-4 py-3 text-sm font-black text-ink/65 shadow-sm ring-1 ring-ink/10">{status}</p>}

      <BulkActionBar
        count={selectedProductIds.length}
        actions={[
          { label: "Add to cart", onClick: addSelectedToCart },
        ]}
        onClear={clearSelection}
      />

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
        <section className="grid gap-4">
          {productsForView.map(({ product, reason }) => (
            <SalesProductCard
              key={product.id}
              product={product}
              reason={reason}
              selectedPassport={selectedPassport}
              inCart={selectedCartProductIds.has(product.id)}
              selectionMode={selectionMode}
              selected={selectedProductIds.includes(product.id)}
              onToggleSelected={() => toggleSelectedProduct(product.id)}
              onCart={toggleCustomerCart}
              onAction={openAction}
            />
          ))}
        </section>
      ) : (
        <SoftCard>
          <div className="flex min-h-36 flex-col items-center justify-center text-center">
            <ShoppingBag className="text-ink/25" size={34} />
            <p className="mt-3 text-lg font-black text-ink">{selectedPassport && view !== "all" ? "No saved customer history yet." : "No sellable products yet."}</p>
            <p className="mt-1 text-sm font-bold text-ink/45">{selectedPassport && view !== "all" ? "Open Inventory to see all sales-ready passports." : "Tag finished goods to make products sellable."}</p>
            <Link href={selectedPassport && view !== "all" ? "/sales?view=all" : "/production"} className="mt-4 inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">{selectedPassport && view !== "all" ? "View all products" : "Open Production"}</Link>
          </div>
        </SoftCard>
      )}

      <nav className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 gap-2 rounded-full bg-white/95 p-2 shadow-satva ring-1 ring-ink/10 backdrop-blur">
        {salesShelfOptions.map((option) => {
          const Icon = option.icon;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => setView(option.value)}
              aria-label={option.label}
              title={option.label}
              className={`flex h-12 min-w-12 items-center justify-center rounded-full px-3 text-sm font-black transition ${view === option.value ? "bg-ink text-white" : "bg-mist text-ink"}`}
            >
              <Icon size={19} />
              <span className="ml-2 hidden sm:inline">{option.label}</span>
            </button>
          );
        })}
      </nav>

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
