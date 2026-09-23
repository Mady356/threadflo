"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Camera, CreditCard, Filter, LogIn, Phone, Search, ShoppingBag, Sparkles, Trash2, UserPlus, X } from "lucide-react";
import { BulkActionBar, PassportSelectionToolbar, PassportSelectButton } from "@/components/os/BulkActionBar";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { SoftCard } from "@/components/os/SoftCard";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { searchProductPassports, type ProductPassportSearchData } from "@/lib/product-search";
import {
  findSimilarProductsByDesiredAttributes,
  getProductSalesVisualSummary,
  type DesiredSalesAttributes,
  type SalesSimilarityData,
  type SalesVisualSummary,
} from "@/lib/sales-similar";
import { visualFingerprintOptions } from "@/lib/visualFingerprint";
import { getVisibleCustomerPassports } from "@/lib/work-items";
import { usePhase } from "@/lib/phase-context";
import type * as T from "@/lib/os-types";

type SalesView = "browse" | "cart" | "similar";
type SalesBudgetFilter = "all" | "under_10000" | "10000_25000" | "25000_50000" | "50000_plus";
type SalesSort = "recent" | "name_az" | "price_low" | "price_high" | "catalogue_ready";
type SalesAction = { kind: "discount" | "alteration"; productId: string } | null;
type SalesProductResult = { product: T.Product; reason: string };

const salesTabs: Array<{ value: SalesView; label: string; icon: typeof ShoppingBag }> = [
  { value: "browse", label: "Browse", icon: Search },
  { value: "cart", label: "Cart", icon: ShoppingBag },
  { value: "similar", label: "Similar", icon: Sparkles },
];

const salesViewAliases: Record<string, SalesView> = {
  all: "browse",
  inventory: "browse",
  catalogue: "browse",
  "ready-to-sell": "browse",
  ready: "browse",
  "for_you": "browse",
  "for-you": "browse",
  "shown-recently": "browse",
  "customer-feedback": "browse",
  "record-sale": "cart",
  cart: "cart",
  "discount-pending": "cart",
  "discount-approval": "cart",
  "alteration-pending": "cart",
  alterations: "cart",
  "return-requested": "cart",
  "sales-returns": "cart",
  similar: "similar",
  analysis: "similar",
};

const budgetOptions: Array<{ value: SalesBudgetFilter; label: string }> = [
  { value: "all", label: "All budgets" },
  { value: "under_10000", label: "Under Rs 10k" },
  { value: "10000_25000", label: "Rs 10k-25k" },
  { value: "25000_50000", label: "Rs 25k-50k" },
  { value: "50000_plus", label: "Rs 50k+" },
];

const sortOptions: Array<{ value: SalesSort; label: string }> = [
  { value: "recent", label: "Recently updated" },
  { value: "name_az", label: "Name A-Z" },
  { value: "price_low", label: "Price low-high" },
  { value: "price_high", label: "Price high-low" },
  { value: "catalogue_ready", label: "Catalogue ready" },
];

function productPrice(store: ReturnType<typeof useOSStore>, product: T.Product) {
  return store.inventoryUnits.find((unit) => unit.product_id === product.id)?.selling_price || Number(product.price_band.match(/\d+/)?.[0] || 10) * 1000;
}

function isReadyToSell(store: ReturnType<typeof useOSStore>, product: T.Product) {
  const stage = store.getCurrentProductVersion(product.id)?.stage;
  return product.status !== "sold" && ["finished_good", "ready_for_sale"].includes(stage || "");
}

function filterByBudget(price: number, budget: SalesBudgetFilter) {
  return budget === "all"
    || (budget === "under_10000" && price < 10000)
    || (budget === "10000_25000" && price >= 10000 && price <= 25000)
    || (budget === "25000_50000" && price > 25000 && price <= 50000)
    || (budget === "50000_plus" && price > 50000);
}

function getSalesRecommendations(store: ReturnType<typeof useOSStore>, customer: T.CustomerPassport | null, products: T.Product[]) {
  const readyProducts = products.filter((product) => isReadyToSell(store, product));
  const asResult = (product: T.Product, reason = "Ready to sell"): SalesProductResult => ({ product, reason });
  if (!customer) return readyProducts.map((product) => asResult(product));

  const interactions = store.interactions.filter((item) => item.customer_passport_id === customer.id || item.customer_id === customer.customer_id);
  const rejectedIds = new Set(interactions.filter((item) => item.interaction_type === "rejected").map((item) => item.product_id));
  const cart = store.getActiveCustomerCart(customer.id);
  const cartIds = new Set(store.customerCartItems.filter((item) => cart && item.customer_cart_id === cart.id && item.status === "active").map((item) => item.product_passport_id));
  const likedIds = new Set(interactions.filter((item) => ["liked", "shortlisted", "wishlisted", "carted", "asked_similar"].includes(item.interaction_type)).map((item) => item.product_id));
  const likedProducts = store.products.filter((product) => likedIds.has(product.id));
  const likedCategories = new Set(likedProducts.map((product) => product.category));
  const likedTypes = new Set(likedProducts.map((product) => product.product_type));

  const reasonFor = (product: T.Product) => {
    const price = productPrice(store, product);
    const text = `${product.title} ${product.category} ${product.product_type} ${product.color_note}`.toLowerCase();
    if (customer.preferred_budget_min || customer.preferred_budget_max) {
      const min = customer.preferred_budget_min || 0;
      const max = customer.preferred_budget_max || Number.MAX_SAFE_INTEGER;
      if (price >= min && price <= max) return "Within budget";
    }
    if (customer.preferred_categories.some((value) => text.includes(value.toLowerCase()))) return "Preferred category";
    if (customer.preferred_colours.some((value) => text.includes(value.toLowerCase()))) return "Preferred colour";
    if (customer.preferred_fabrics.some((value) => text.includes(value.toLowerCase()))) return "Preferred fabric";
    if (customer.preferred_occasions.some((value) => text.includes(value.toLowerCase()))) return `${customer.preferred_occasions[0]} occasion`;
    if (likedCategories.has(product.category) || likedTypes.has(product.product_type)) return "Similar to liked";
    if (cartIds.has(product.id)) return "In cart";
    return "Ready to sell";
  };

  return readyProducts
    .filter((product) => !rejectedIds.has(product.id))
    .map((product) => ({ product, reason: reasonFor(product) }))
    .sort((a, b) => {
      const aCart = cartIds.has(a.product.id) ? 2 : 0;
      const bCart = cartIds.has(b.product.id) ? 2 : 0;
      const aMatch = a.reason === "Ready to sell" ? 0 : 1;
      const bMatch = b.reason === "Ready to sell" ? 0 : 1;
      return bCart + bMatch - (aCart + aMatch) || a.product.title.localeCompare(b.product.title);
    });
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
  sort,
  onSortChange,
  resultCount,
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
  sort: SalesSort;
  onSortChange: (value: SalesSort) => void;
  resultCount: number;
}) {
  const s = useOSStore();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const readyProducts = s.products.filter((product) => isReadyToSell(s, product));
  const categories = Array.from(new Set(readyProducts.map((product) => product.category).filter(Boolean))).sort();
  const productTypes = Array.from(new Set(readyProducts.map((product) => product.product_type).filter(Boolean))).sort();
  const locations = Array.from(new Set(readyProducts.map((product) => s.locations.find((item) => item.id === product.current_location_id)?.name).filter(Boolean) as string[])).sort();
  const activeFilters = [
    category !== "all" ? { label: formatHumanLabel(category), clear: () => onCategoryChange("all") } : null,
    productType !== "all" ? { label: formatHumanLabel(productType), clear: () => onProductTypeChange("all") } : null,
    location !== "all" ? { label: location, clear: () => onLocationChange("all") } : null,
    budget !== "all" ? { label: budgetOptions.find((item) => item.value === budget)?.label || "Budget", clear: () => onBudgetChange("all") } : null,
  ].filter((item): item is { label: string; clear: () => void } => Boolean(item));

  return (
    <SoftCard className="shadow-none">
      <div className="grid gap-3">
        <div className="grid gap-2 md:grid-cols-[1fr_auto_auto_auto]">
          <label className="flex min-h-11 items-center gap-3 rounded-xl bg-sageSoft px-3.5">
            <Search size={18} className="text-ink/40" />
            <input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Search product, colour, fabric, occasion, barcode..." className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-ink/35" />
          </label>
          <button type="button" onClick={() => setFiltersOpen((current) => !current)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-medium text-ink ring-1 ring-border/80">
            <Filter size={17} className="text-sageDark" />
            Filters
          </button>
          <select value={sort} onChange={(event) => onSortChange(event.target.value as SalesSort)} className="min-h-11 rounded-xl bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/80">
            {sortOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <button type="button" onClick={() => setScannerOpen(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-medium text-ink ring-1 ring-border/80" aria-label="Scan barcode or QR code">
            <Camera size={17} className="text-sageDark" />
            Scan
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ink/45">{resultCount} result{resultCount === 1 ? "" : "s"}</span>
          {activeFilters.map((filter) => (
            <button key={filter.label} type="button" onClick={filter.clear} className="inline-flex min-h-7 items-center gap-1 rounded-full bg-white px-2.5 text-xs font-medium text-ink ring-1 ring-border/70">
              {filter.label}
              <X size={12} />
            </button>
          ))}
        </div>

        {filtersOpen && (
          <div className="grid gap-2 rounded-2xl bg-surface/45 p-3 ring-1 ring-border/60 sm:grid-cols-2 xl:grid-cols-4">
            <select value={category} onChange={(event) => onCategoryChange(event.target.value)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              <option value="all">All categories</option>
              {categories.map((item) => <option key={item} value={item}>{formatHumanLabel(item)}</option>)}
            </select>
            <select value={productType} onChange={(event) => onProductTypeChange(event.target.value)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              <option value="all">All product types</option>
              {productTypes.map((item) => <option key={item} value={item}>{formatHumanLabel(item)}</option>)}
            </select>
            <select value={location} onChange={(event) => onLocationChange(event.target.value)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              <option value="all">All locations</option>
              {locations.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <select value={budget} onChange={(event) => onBudgetChange(event.target.value as SalesBudgetFilter)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
              {budgetOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </div>
        )}
      </div>
      <ProductCodeScannerDialog open={scannerOpen} onClose={() => setScannerOpen(false)} title="Scan product QR or barcode" />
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
  const { isInternalMode } = usePhase();
  const [customerQuery, setCustomerQuery] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup" | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [phoneLogin, setPhoneLogin] = useState("");
  const [customerStatus, setCustomerStatus] = useState("");

  const visibleCustomerPassports = useMemo(
    () => getVisibleCustomerPassports(s.customerPassports, { isInternalMode }),
    [isInternalMode, s.customerPassports],
  );

  const customers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    return visibleCustomerPassports
      .map((passport) => ({ passport, party: s.parties.find((party) => party.id === passport.customer_id) || null }))
      .filter(({ passport, party }) => !q || [passport.display_name, passport.primary_phone, party?.phone, party?.notes].some((value) => String(value || "").toLowerCase().includes(q)))
      .sort((a, b) => a.passport.display_name.localeCompare(b.passport.display_name));
  }, [customerQuery, s.parties, visibleCustomerPassports]);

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
    const existing = visibleCustomerPassports.find((passport) => String(passport.primary_phone || "").replace(/[^\d+]/g, "") === phone)
      || visibleCustomerPassports.find((passport) => {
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
    <SoftCard className="shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/35">Customer</p>
          {selectedPassport ? (
            <>
              <p className="mt-1 text-lg font-semibold text-ink">{selectedPassport.display_name}</p>
              <p className="text-sm font-medium text-ink/55">
                {selectedPassport.primary_phone || "No phone"} · {selectedPassport.status === "walk_in" ? "Walk-in sale" : "Customer Passport active"}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm font-medium text-ink/55">Select a customer or add products to start a walk-in cart.</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {selectedPassport && <button type="button" onClick={() => onSelect(null)} className="min-h-9 rounded-full bg-white px-4 text-xs font-semibold text-ink ring-1 ring-border">Clear</button>}
          <button onClick={() => setAuthMode("login")} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-sage px-4 text-xs font-semibold text-white">
            <LogIn size={14} />
            Login
          </button>
          <button onClick={() => setAuthMode("signup")} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-white px-4 text-xs font-semibold text-ink ring-1 ring-border">
            <UserPlus size={14} />
            Sign up
          </button>
        </div>
      </div>

      {authMode && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-sage/40 p-4 md:items-center">
          <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-lg ring-1 ring-border/70">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/35">Customer</p>
                <h2 className="mt-2 text-2xl font-semibold text-ink">{authMode === "login" ? "Login" : "Sign up"}</h2>
              </div>
              <button onClick={() => setAuthMode(null)} className="rounded-full bg-sageSoft p-2 text-ink" aria-label="Close"><X size={18} /></button>
            </div>

            <div className="mt-5 grid gap-3">
              <button disabled className="flex min-h-10 items-center justify-center rounded-xl bg-sageSoft px-3.5 text-sm font-medium text-ink/35">
                Continue with Google · Not configured
              </button>
              <div className="grid gap-2">
                <label className="flex min-h-10 items-center gap-3 rounded-xl bg-sageSoft px-3.5">
                  <Phone size={16} className="text-ink/40" />
                  <input value={phoneLogin} onChange={(event) => setPhoneLogin(event.target.value)} placeholder="Phone number" className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-ink/35" />
                </label>
                <button onClick={findOrCreateByPhone} className="min-h-10 rounded-xl bg-sage px-3.5 text-sm font-medium text-white">Continue with phone</button>
              </div>

              {authMode === "login" && (
                <div className="grid gap-2">
                  <input value={customerQuery} onChange={(event) => setCustomerQuery(event.target.value)} placeholder="Search existing customer" className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium outline-none" />
                  <select value={selectedPassport?.id || ""} onChange={(event) => { onSelect(event.target.value || null); if (event.target.value) setAuthMode(null); }} className="min-h-10 rounded-xl bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">
                    <option value="">Select customer</option>
                    {customers.map(({ passport }) => <option key={passport.id} value={passport.id}>{passport.display_name}{passport.primary_phone ? ` · ${passport.primary_phone}` : ""}</option>)}
                  </select>
                </div>
              )}

              {authMode === "signup" && (
                <div className="grid gap-2">
                  <input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Customer name" className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium outline-none" />
                  <input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="Phone" className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium outline-none" />
                  <button onClick={() => createCustomer(false)} className="min-h-10 rounded-xl bg-sage px-3.5 text-sm font-medium text-white">Create customer</button>
                </div>
              )}

              <button onClick={() => createCustomer(true)} className="min-h-10 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">Continue as walk-in customer</button>
              {customerStatus && <p className="rounded-2xl bg-sageSoft px-3 py-2 text-sm font-semibold text-ink/60">{customerStatus}</p>}
              <p className="text-xs font-medium text-ink/40">Phone lookup opens or creates a Customer Passport. OTP and Google sign-in stay hidden until providers are configured.</p>
            </div>
          </div>
        </div>
      )}
    </SoftCard>
  );
}

function CustomerFacingImage({ product, className = "" }: { product: T.Product; className?: string }) {
  const s = useOSStore();
  const imageState = getCustomerFacingProductImage(s.media.filter((item) => item.product_id === product.id));
  if (imageState.imageUrl) {
    return <img src={imageState.imageUrl} alt={product.title} className={`h-full w-full object-cover ${className}`} />;
  }
  return (
    <div className={`flex h-full w-full items-center justify-center bg-sageSoft p-2 text-center text-[11px] font-medium text-ink/45 ${className}`}>
      Catalogue photo needed
    </div>
  );
}

function SummaryPills({ summary }: { summary: SalesVisualSummary }) {
  const items = [
    summary.productType,
    summary.colourPalette[0],
    summary.fabric,
    summary.workType,
    summary.occasion,
    summary.workDensity,
  ].filter(Boolean).slice(0, 6);
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.length ? items.map((item) => (
        <span key={item} className="rounded-full bg-sageSoft px-2 py-1 text-[11px] font-medium text-ink/60 ring-1 ring-border/50">{item}</span>
      )) : <span className="text-xs font-medium text-ink/40">Visual Fingerprint summary pending</span>}
    </div>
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
}: {
  product: T.Product;
  reason: string;
  selectedPassport: T.CustomerPassport | null;
  inCart: boolean;
  selectionMode: boolean;
  selected: boolean;
  onToggleSelected: () => void;
  onCart: (productId: string, nextInCart: boolean) => void;
}) {
  const s = useOSStore();
  const router = useRouter();
  const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
  const location = s.locations.find((item) => item.id === product.current_location_id || item.id === unit?.location_id);
  const price = productPrice(s, product);
  const passportHref = `/products/${product.id}?tab=sales&source=sales${selectedPassport ? `&customer=${selectedPassport.id}` : ""}`;

  return (
    <article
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
      className="cursor-pointer rounded-2xl bg-card p-3 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70 transition hover:bg-surface/20"
      aria-label={`Open ${product.title} passport`}
    >
      <div className="grid gap-3 md:grid-cols-[76px_1fr_auto] md:items-center">
        <div className="h-20 w-20 overflow-hidden rounded-xl ring-1 ring-border/70 md:h-[76px] md:w-[76px]">
          <CustomerFacingImage product={product} />
        </div>

        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-ink">{product.title}</h3>
          <p className="mt-1 text-sm font-medium text-muted">
            Rs {price.toLocaleString("en-IN")} · {formatHumanLabel(product.product_type || product.category)}
          </p>
          <p className="mt-1 text-sm font-medium text-muted">
            {location?.name || "Location pending"} · {unit?.status === "sold" ? "Sold" : "Available"}
          </p>
          {selectedPassport && <p className="mt-2 text-xs font-medium text-sageDark">{reason}</p>}
        </div>

        <div className="flex flex-wrap gap-2 md:justify-end" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          {selectionMode && <PassportSelectButton selected={selected} onToggle={onToggleSelected} />}
          <button onClick={() => onCart(product.id, !inCart)} className={`inline-flex min-h-10 items-center justify-center rounded-full px-4 text-sm font-semibold ${inCart ? "bg-white text-ink ring-1 ring-border/70" : "bg-sage text-white"}`}>
            {inCart ? "Remove from Cart" : "Add to Cart"}
          </button>
        </div>
      </div>
    </article>
  );
}

function CartItemCard({
  product,
  selectedPassport,
  data,
  inCart,
  onRemove,
  onAddAlternative,
  onAction,
}: {
  product: T.Product;
  selectedPassport: T.CustomerPassport | null;
  data: SalesSimilarityData;
  inCart: Set<string>;
  onRemove: (productId: string) => void;
  onAddAlternative: (productId: string) => void;
  onAction: (action: SalesAction) => void;
}) {
  const s = useOSStore();
  const price = productPrice(s, product);
  const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
  const location = s.locations.find((item) => item.id === product.current_location_id || item.id === unit?.location_id);
  const summary = getProductSalesVisualSummary(product, data);
  const alternatives = findSimilarProductsByDesiredAttributes({
    baseProduct: product,
    desiredAttributes: { catalogue_ready: false },
    products: s.products,
    data,
    customerContext: selectedPassport,
  }).filter((item) => !inCart.has(item.product.id)).slice(0, 3);

  return (
    <article className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
      <div className="grid gap-3 md:grid-cols-[76px_1fr_auto]">
        <div className="h-20 w-20 overflow-hidden rounded-xl ring-1 ring-border/70 md:h-[76px] md:w-[76px]">
          <CustomerFacingImage product={product} />
        </div>
        <div>
          <h3 className="text-base font-semibold text-ink">{product.title}</h3>
          <p className="mt-1 text-sm font-medium text-muted">{product.id} · Rs {price.toLocaleString("en-IN")}</p>
          <p className="mt-1 text-sm font-medium text-muted">{location?.name || "Location pending"} · {unit?.quantity || 1} pcs available</p>
          <div className="mt-3">
            <SummaryPills summary={summary} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2 md:flex-col md:items-stretch">
          <Link href={`/products/${product.id}?tab=sales&source=sales`} className="inline-flex min-h-9 items-center justify-center rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">View details</Link>
          <button type="button" onClick={() => onAction({ kind: "discount", productId: product.id })} className="inline-flex min-h-9 items-center justify-center rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">Discount</button>
          {selectedPassport && <button type="button" onClick={() => onAction({ kind: "alteration", productId: product.id })} className="inline-flex min-h-9 items-center justify-center rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70">Alteration</button>}
          <button type="button" onClick={() => onRemove(product.id)} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-full bg-urgentSoft px-3.5 text-sm font-medium text-urgent">
            <Trash2 size={14} />
            Remove
          </button>
        </div>
      </div>

      {alternatives.length > 0 && (
        <div className="mt-3 rounded-2xl bg-surface/45 p-3">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink/35">Similar alternatives</p>
          <div className="mt-2 grid gap-2 md:grid-cols-3">
            {alternatives.map((match) => (
              <button key={match.product.id} type="button" onClick={() => onAddAlternative(match.product.id)} className="rounded-xl bg-white p-2 text-left ring-1 ring-border/70">
                <p className="truncate text-sm font-semibold text-ink">{match.product.title}</p>
                <p className="mt-1 text-xs font-medium text-muted">{match.reasons[0] || "Similar product"}</p>
              </button>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

export function SalesWorkspace() {
  const s = useOSStore();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<SalesView>("browse");
  const [selectedPassportId, setSelectedPassportId] = useState<string | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [productTypeFilter, setProductTypeFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [budgetFilter, setBudgetFilter] = useState<SalesBudgetFilter>("all");
  const [sort, setSort] = useState<SalesSort>("recent");
  const [status, setStatus] = useState("");
  const [action, setAction] = useState<SalesAction>(null);
  const [discountPrice, setDiscountPrice] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [alterationInstructions, setAlterationInstructions] = useState("");
  const [alterationPay, setAlterationPay] = useState<T.AlterationRequest["charging_decision"]>("customer_pays");
  const [cartDiscount, setCartDiscount] = useState("0");
  const [paymentStatus, setPaymentStatus] = useState<"paid" | "pending_payment">("paid");
  const [paymentMode, setPaymentMode] = useState("cash");
  const [checkoutNote, setCheckoutNote] = useState("");
  const [baseProductId, setBaseProductId] = useState("");
  const [desiredAttributes, setDesiredAttributes] = useState<DesiredSalesAttributes>({});
  const selectedPassport = selectedPassportId ? s.getCustomerPassport(selectedPassportId) : null;

  useEffect(() => {
    const requested = searchParams.get("view") || searchParams.get("tab");
    if (!requested) return;
    const normalized = salesViewAliases[requested] || salesViewAliases[requested.toLowerCase()];
    if (normalized) setView(normalized);
  }, [searchParams]);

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
    customerCarts: s.customerCarts,
    customerCartItems: s.customerCartItems,
    visualFingerprints: s.visualFingerprints,
    visualAttributes: s.visualAttributes,
    visualComponents: s.visualComponents,
    media: s.media,
  }), [s]);

  const similarityData = useMemo<SalesSimilarityData>(() => ({
    productVersions: s.productVersions,
    inventoryUnits: s.inventoryUnits,
    visualFingerprints: s.visualFingerprints,
    visualAttributes: s.visualAttributes,
    media: s.media,
    interactions: s.interactions,
  }), [s.productVersions, s.inventoryUnits, s.visualFingerprints, s.visualAttributes, s.media, s.interactions]);

  const indexedSearchIds = useMemo(() => new Set(searchProductPassports(s.products, query, {}, "sales", searchData).map((result) => result.product.id)), [query, s.products, searchData]);
  const selectedCart = selectedPassport ? s.getActiveCustomerCart(selectedPassport.id) : null;
  const activeCartItems = useMemo(() => s.customerCartItems.filter((item) => selectedCart && item.customer_cart_id === selectedCart.id && item.status === "active"), [s.customerCartItems, selectedCart]);
  const cartProducts = useMemo(() => activeCartItems.map((item) => s.products.find((product) => product.id === item.product_passport_id)).filter((product): product is T.Product => Boolean(product)), [activeCartItems, s.products]);
  const cartProductIds = useMemo(() => new Set(cartProducts.map((product) => product.id)), [cartProducts]);
  const recommendations = useMemo(() => getSalesRecommendations(s, selectedPassport, s.products), [s, selectedPassport]);

  const browseProducts = useMemo<SalesProductResult[]>(() => {
    const source = recommendations;
    const filtered = source.filter(({ product }) => {
      const location = s.locations.find((item) => item.id === product.current_location_id)?.name || "";
      const price = productPrice(s, product);
      const matchesQuery = !query.trim() || indexedSearchIds.has(product.id);
      const matchesCategory = categoryFilter === "all" || product.category === categoryFilter;
      const matchesType = productTypeFilter === "all" || product.product_type === productTypeFilter;
      const matchesLocation = locationFilter === "all" || location === locationFilter;
      return matchesQuery && matchesCategory && matchesType && matchesLocation && filterByBudget(price, budgetFilter);
    });
    return [...filtered].sort((a, b) => {
      if (sort === "name_az") return a.product.title.localeCompare(b.product.title);
      if (sort === "price_low") return productPrice(s, a.product) - productPrice(s, b.product);
      if (sort === "price_high") return productPrice(s, b.product) - productPrice(s, a.product);
      if (sort === "catalogue_ready") {
        const aReady = getCustomerFacingProductImage(s.media.filter((item) => item.product_id === a.product.id)).status === "available" ? 1 : 0;
        const bReady = getCustomerFacingProductImage(s.media.filter((item) => item.product_id === b.product.id)).status === "available" ? 1 : 0;
        return bReady - aReady || a.product.title.localeCompare(b.product.title);
      }
      return b.product.updated_at.localeCompare(a.product.updated_at);
    });
  }, [recommendations, s, query, indexedSearchIds, categoryFilter, productTypeFilter, locationFilter, budgetFilter, sort]);

  const actionProduct = action ? s.products.find((product) => product.id === action.productId) || null : null;
  const subtotal = cartProducts.reduce((sum, product) => sum + productPrice(s, product), 0);
  const discountAmount = Math.max(0, Math.min(subtotal, Number(cartDiscount || 0)));
  const total = Math.max(0, subtotal - discountAmount);

  const ensureCartPassport = () => {
    if (selectedPassport) return selectedPassport;
    const result = s.createCustomer({ name: "Walk-in customer", status: "walk_in", notes: "Created for Sales cart." });
    if (!result) return null;
    setSelectedPassportId(result.passport.id);
    return result.passport;
  };

  const toggleCustomerCart = async (productId: string, addToCart: boolean) => {
    const passport = addToCart ? ensureCartPassport() : selectedPassport;
    if (!passport) {
      setStatus("Select or create a customer first.");
      return;
    }
    const result = addToCart
      ? (await s.submitOperationalForm<ReturnType<typeof s.addProductToCustomerCart>>("add_to_cart", { customer_passport_id: passport.id, customer_passport: passport, product_id: productId })).primaryRecord
      : s.removeProductFromCustomerCart(passport.id, productId);
    setStatus(result ? (addToCart ? "Added to cart." : "Removed from cart.") : "Could not update cart.");
  };

  const addSelectedToCart = async () => {
    const passport = ensureCartPassport();
    if (!passport) {
      setStatus("Could not start cart.");
      return;
    }
    let saved = 0;
    for (const productId of selectedProductIds) {
      const result = (await s.submitOperationalForm<ReturnType<typeof s.addProductToCustomerCart>>("add_to_cart", { customer_passport_id: passport.id, customer_passport: passport, product_id: productId })).primaryRecord;
      if (result) saved += 1;
    }
    setStatus(saved ? `${saved} product${saved === 1 ? "" : "s"} added to cart.` : "Could not update cart.");
    if (saved) {
      setSelectedProductIds([]);
      setSelectionMode(false);
      setView("cart");
    }
  };

  const removeFromCart = (productId: string) => {
    if (!selectedPassport) return;
    const result = s.removeProductFromCustomerCart(selectedPassport.id, productId);
    setStatus(result ? "Removed from cart." : "Could not remove product.");
  };

  const toggleSelectedProduct = (productId: string) => {
    setSelectionMode(true);
    setSelectedProductIds((current) => current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]);
  };

  const clearSelection = () => {
    setSelectedProductIds([]);
    setSelectionMode(false);
  };

  const selectAllVisible = () => {
    setSelectionMode(true);
    setSelectedProductIds(browseProducts.map((item) => item.product.id));
  };

  const openAction = (next: SalesAction) => {
    setAction(next);
    setStatus("");
    if (next?.kind === "discount") {
      const product = s.products.find((item) => item.id === next.productId);
      if (product) setDiscountPrice(String(Math.max(0, productPrice(s, product) - 1000)));
    }
  };

  const closeAction = () => {
    setAction(null);
    setDiscountPrice("");
    setDiscountReason("");
    setAlterationInstructions("");
    setAlterationPay("customer_pays");
  };

  const submitAction = () => {
    if (!action || !actionProduct) return;
    if (action.kind === "discount") {
      const result = s.createDiscountRequest({ customer_passport_id: selectedPassport?.id || null, product_id: actionProduct.id, requested_price: Number(discountPrice || 0), reason: discountReason });
      setStatus(result ? "Discount request saved." : "Add requested price and reason.");
      if (result) closeAction();
      return;
    }
    if (action.kind === "alteration") {
      const passport = selectedPassport || ensureCartPassport();
      if (!passport) {
        setStatus("Select or create a customer first.");
        return;
      }
      const result = s.createPassportAlteration({ customer_passport_id: passport.id, product_id: actionProduct.id, instructions: alterationInstructions, charging_decision: alterationPay });
      setStatus(result ? "Alteration request created." : "Add alteration instructions.");
      if (result) closeAction();
    }
  };

  const checkoutCart = async () => {
    const passport = selectedPassport || ensureCartPassport();
    if (!passport || cartProducts.length === 0) {
      setStatus("Add products to cart before checkout.");
      return;
    }
    const discountFor = (price: number) => subtotal > 0 ? Math.round((discountAmount * price / subtotal) * 100) / 100 : 0;
    const lines = cartProducts.map((product) => {
      const price = productPrice(s, product);
      return { product_id: product.id, quantity: 1, rate: price, discount: discountFor(price), hsn_code: "6214", gst_rate: 5 };
    });
    const submission = await s.submitOperationalForm<Awaited<ReturnType<typeof s.createSaleEntry>>>("checkout", {
      customer_name: passport.display_name || "Walk-in customer",
      customer_phone: passport.primary_phone || "",
      occasion: passport.preferred_occasions[0] || null,
      looking_for: passport.preferred_categories[0] || null,
      sale_channel: "retail",
      lines,
      notes: checkoutNote || null,
      payment_amount: paymentStatus === "paid" ? total : 0,
      payment_mode: paymentStatus === "paid" ? paymentMode : "pending",
    });
    const result = submission.primaryRecord;
    if (!result) {
      setStatus("Could not complete checkout.");
      return;
    }
    cartProducts.forEach((product) => s.removeProductFromCustomerCart(passport.id, product.id));
    setCartDiscount("0");
    setCheckoutNote("");
    setStatus(`Sale recorded: ${result.invoiceNumber}`);
    setView("browse");
  };

  const similarBaseProduct = baseProductId ? s.products.find((product) => product.id === baseProductId) || null : cartProducts[0] || browseProducts[0]?.product || null;
  const similarMatches = useMemo(() => findSimilarProductsByDesiredAttributes({
    baseProduct: similarBaseProduct,
    desiredAttributes,
    products: s.products,
    data: similarityData,
    customerContext: selectedPassport,
  }), [similarBaseProduct, desiredAttributes, s.products, similarityData, selectedPassport]);

  return (
    <div className="space-y-5 pb-24">
      <CustomerSelector selectedPassport={selectedPassport} onSelect={setSelectedPassportId} />

      {view === "browse" && (
        <>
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
            sort={sort}
            onSortChange={setSort}
            resultCount={browseProducts.length}
          />

          <PassportSelectionToolbar
            active={selectionMode}
            selectedCount={selectedProductIds.length}
            totalCount={browseProducts.length}
            onToggle={() => {
              setSelectionMode((current) => {
                if (current) setSelectedProductIds([]);
                return !current;
              });
            }}
            onClear={clearSelection}
            onSelectAll={selectAllVisible}
            label="Select sales passports"
          />
        </>
      )}

      {status && <p className="rounded-2xl bg-white px-4 py-3 text-sm font-semibold text-ink/65 shadow-sm ring-1 ring-border">{status}</p>}

      <BulkActionBar
        count={selectedProductIds.length}
        actions={[{ label: "Add to Cart", onClick: addSelectedToCart }]}
        onClear={clearSelection}
      />

      {view === "browse" && (
        browseProducts.length ? (
          <section className="grid gap-3">
            {browseProducts.map(({ product, reason }) => (
              <SalesProductCard
                key={product.id}
                product={product}
                reason={reason}
                selectedPassport={selectedPassport}
                inCart={cartProductIds.has(product.id)}
                selectionMode={selectionMode}
                selected={selectedProductIds.includes(product.id)}
                onToggleSelected={() => toggleSelectedProduct(product.id)}
                onCart={toggleCustomerCart}
              />
            ))}
          </section>
        ) : (
          <SoftCard className="shadow-none">
            <div className="flex min-h-36 flex-col items-center justify-center text-center">
              <ShoppingBag className="text-ink/25" size={34} />
              <p className="mt-3 text-lg font-semibold text-ink">No sellable products found.</p>
              <p className="mt-1 text-sm font-medium text-ink/45">Adjust filters or tag finished goods to make products sellable.</p>
              <Link href="/production" className="mt-4 inline-flex min-h-10 items-center rounded-full bg-sage px-5 text-sm font-semibold text-white">Open Production</Link>
            </div>
          </SoftCard>
        )
      )}

      {view === "cart" && (
        <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
          <section className="grid gap-3">
            <SoftCard className="shadow-none">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/35">Cart</p>
                  <h2 className="mt-1 text-xl font-semibold text-ink">{selectedPassport?.display_name || "Walk-in sale"}</h2>
                  <p className="mt-1 text-sm font-medium text-muted">
                    {selectedPassport?.primary_phone || "No phone"} · {cartProducts.length} item{cartProducts.length === 1 ? "" : "s"}
                  </p>
                </div>
                <button type="button" onClick={() => setView("browse")} className="min-h-9 rounded-full bg-white px-4 text-sm font-medium text-ink ring-1 ring-border/70">Browse products</button>
              </div>
              {selectedPassport && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {[selectedPassport.preferred_occasions[0], selectedPassport.preferred_categories[0], selectedPassport.preferred_colours[0], selectedPassport.preferred_fabrics[0]].filter(Boolean).map((item) => (
                    <span key={item} className="rounded-full bg-sageSoft px-2.5 py-1 text-xs font-medium text-ink/60 ring-1 ring-border/50">{item}</span>
                  ))}
                </div>
              )}
            </SoftCard>

            {cartProducts.length ? cartProducts.map((product) => (
              <CartItemCard
                key={product.id}
                product={product}
                selectedPassport={selectedPassport}
                data={similarityData}
                inCart={cartProductIds}
                onRemove={removeFromCart}
                onAddAlternative={(productId) => toggleCustomerCart(productId, true)}
                onAction={openAction}
              />
            )) : (
              <SoftCard className="shadow-none">
                <div className="flex min-h-40 flex-col items-center justify-center text-center">
                  <ShoppingBag className="text-ink/25" size={34} />
                  <p className="mt-3 text-lg font-semibold text-ink">No products in cart yet.</p>
                  <p className="mt-1 text-sm font-medium text-muted">Browse products and add items for this customer or walk-in sale.</p>
                  <button type="button" onClick={() => setView("browse")} className="mt-4 min-h-10 rounded-full bg-sage px-5 text-sm font-semibold text-white">Browse products</button>
                </div>
              </SoftCard>
            )}
          </section>

          <aside className="h-fit rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgba(33,30,25,0.05)] ring-1 ring-border/70">
            <div className="flex items-center gap-2">
              <CreditCard size={18} className="text-sageDark" />
              <h3 className="font-semibold text-ink">Checkout</h3>
            </div>
            <div className="mt-4 grid gap-3 text-sm">
              <div className="flex justify-between text-muted"><span>Subtotal</span><strong className="text-ink">Rs {subtotal.toLocaleString("en-IN")}</strong></div>
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-[0.12em] text-ink/35">
                Discount
                <input value={cartDiscount} onChange={(event) => setCartDiscount(event.target.value)} type="number" className="min-h-10 rounded-xl bg-sageSoft px-3 text-sm font-medium text-ink outline-none" />
              </label>
              <div className="flex justify-between border-t border-border pt-3 text-base"><span className="font-semibold text-ink">Final total</span><strong className="text-ink">Rs {total.toLocaleString("en-IN")}</strong></div>
              <select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as "paid" | "pending_payment")} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="paid">Paid now</option>
                <option value="pending_payment">Pending payment</option>
              </select>
              {paymentStatus === "paid" && (
                <select value={paymentMode} onChange={(event) => setPaymentMode(event.target.value)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank transfer</option>
                </select>
              )}
              <textarea value={checkoutNote} onChange={(event) => setCheckoutNote(event.target.value)} placeholder="Sale note" className="min-h-20 rounded-xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink outline-none" />
              <button type="button" onClick={checkoutCart} disabled={!cartProducts.length} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-sage px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-45">
                Checkout <ArrowRight size={16} />
              </button>
              <p className="text-xs font-medium text-muted">Checkout writes the sale, sale lines, sale movement, sold versions, and customer purchase interactions.</p>
            </div>
          </aside>
        </div>
      )}

      {view === "similar" && (
        <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
          <SoftCard className="h-fit shadow-none">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/35">Similar Finder</p>
            <h2 className="mt-1 text-xl font-semibold text-ink">Desired look</h2>
            <p className="mt-1 text-sm font-medium text-muted">Adjust desired attributes to find similar available products. This is deterministic matching only.</p>
            <div className="mt-4 grid gap-3">
              <select value={baseProductId} onChange={(event) => setBaseProductId(event.target.value)} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="">Use cart/current product as base</option>
                {s.products.filter((product) => isReadyToSell(s, product)).map((product) => <option key={product.id} value={product.id}>{product.title}</option>)}
              </select>
              <select value={desiredAttributes.product_type || ""} onChange={(event) => setDesiredAttributes((current) => ({ ...current, product_type: event.target.value || undefined }))} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="">Product type</option>
                {visualFingerprintOptions.product_type.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
              <select value={desiredAttributes.colour_family || ""} onChange={(event) => setDesiredAttributes((current) => ({ ...current, colour_family: event.target.value || undefined }))} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="">Colour family</option>
                {visualFingerprintOptions.colour_family.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
              <select value={desiredAttributes.fabric_type || ""} onChange={(event) => setDesiredAttributes((current) => ({ ...current, fabric_type: event.target.value || undefined }))} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="">Fabric</option>
                {visualFingerprintOptions.fabric_type.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
              <select value={desiredAttributes.work_type || ""} onChange={(event) => setDesiredAttributes((current) => ({ ...current, work_type: event.target.value || undefined }))} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="">Work type</option>
                {visualFingerprintOptions.work_type.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
              <select value={desiredAttributes.work_density || ""} onChange={(event) => setDesiredAttributes((current) => ({ ...current, work_density: event.target.value || undefined }))} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="">Work density</option>
                {visualFingerprintOptions.work_density.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
              <select value={desiredAttributes.occasion || ""} onChange={(event) => setDesiredAttributes((current) => ({ ...current, occasion: event.target.value || undefined }))} className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink ring-1 ring-border/70">
                <option value="">Occasion</option>
                {visualFingerprintOptions.occasion.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
              <input value={desiredAttributes.budget_max || ""} onChange={(event) => setDesiredAttributes((current) => ({ ...current, budget_max: event.target.value ? Number(event.target.value) : null }))} type="number" placeholder="Max budget" className="min-h-10 rounded-xl bg-white px-3 text-sm font-medium text-ink outline-none ring-1 ring-border/70" />
              <label className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-medium text-ink ring-1 ring-border/70">
                <input type="checkbox" checked={Boolean(desiredAttributes.catalogue_ready)} onChange={(event) => setDesiredAttributes((current) => ({ ...current, catalogue_ready: event.target.checked }))} />
                Catalogue-ready only
              </label>
              <button type="button" onClick={() => setDesiredAttributes({})} className="min-h-10 rounded-full bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border/70">Clear attributes</button>
            </div>
          </SoftCard>

          <section className="grid gap-3">
            {similarBaseProduct && (
              <div className="rounded-2xl bg-sageSoft px-4 py-3 text-sm font-medium text-ink/65 ring-1 ring-border/70">
                Base: <strong className="text-ink">{similarBaseProduct.title}</strong>
              </div>
            )}
            {similarMatches.length ? similarMatches.slice(0, 20).map((match) => (
              <SalesProductCard
                key={match.product.id}
                product={match.product}
                reason={match.reasons.join(" · ") || "Similar product"}
                selectedPassport={selectedPassport}
                inCart={cartProductIds.has(match.product.id)}
                selectionMode={false}
                selected={false}
                onToggleSelected={() => undefined}
                onCart={toggleCustomerCart}
              />
            )) : (
              <SoftCard className="shadow-none">
                <div className="flex min-h-40 flex-col items-center justify-center text-center">
                  <Sparkles className="text-ink/25" size={34} />
                  <p className="mt-3 text-lg font-semibold text-ink">No similar products found yet.</p>
                  <p className="mt-1 text-sm font-medium text-muted">Adjust desired attributes or fill Visual Fingerprint details on more products.</p>
                </div>
              </SoftCard>
            )}
          </section>
        </div>
      )}

      <nav className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 gap-2 rounded-full bg-white/95 p-1.5 shadow-[0_1px_8px_rgba(33,30,25,0.10)] ring-1 ring-border backdrop-blur">
        {salesTabs.map((option) => {
          const Icon = option.icon;
          const active = view === option.value;
          return (
            <button key={option.value} type="button" onClick={() => setView(option.value)} className={`flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-sm font-semibold transition ${active ? "bg-sage text-white" : "bg-sageSoft text-ink"}`}>
              <Icon size={18} />
              <span className="ml-2 hidden sm:inline">{option.label}{option.value === "cart" && cartProducts.length ? ` (${cartProducts.length})` : ""}</span>
            </button>
          );
        })}
      </nav>

      {action && actionProduct && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-sage/40 p-4 md:items-center">
          <div className="w-full max-w-xl rounded-2xl bg-white p-4 shadow-lg ring-1 ring-border/70">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/35">{action.kind === "discount" ? "Discount request" : "Alteration request"}</p>
                <h2 className="mt-2 text-2xl font-semibold text-ink">{actionProduct.title}</h2>
                <p className="mt-1 text-sm font-medium text-ink/50">{selectedPassport?.display_name || "Walk-in customer"}</p>
              </div>
              <button onClick={closeAction} className="rounded-full bg-sageSoft p-2 text-ink" aria-label="Close"><X size={18} /></button>
            </div>

            {action.kind === "discount" && (
              <div className="mt-4 grid gap-3">
                <input value={discountPrice} onChange={(event) => setDiscountPrice(event.target.value)} type="number" placeholder="Requested price" className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium outline-none" />
                <textarea value={discountReason} onChange={(event) => setDiscountReason(event.target.value)} placeholder="Reason" className="min-h-24 rounded-xl bg-sageSoft px-3.5 py-2 text-sm font-medium outline-none" />
              </div>
            )}

            {action.kind === "alteration" && (
              <div className="mt-4 grid gap-3">
                <textarea value={alterationInstructions} onChange={(event) => setAlterationInstructions(event.target.value)} placeholder="Alteration instructions" className="min-h-24 rounded-xl bg-sageSoft px-3.5 py-2 text-sm font-medium outline-none" />
                <select value={alterationPay} onChange={(event) => setAlterationPay(event.target.value as T.AlterationRequest["charging_decision"])} className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium outline-none">
                  <option value="customer_pays">Customer pays</option>
                  <option value="store_absorbs">Store absorbs</option>
                  <option value="production_fault_free">Production fault/free</option>
                </select>
              </div>
            )}

            <button onClick={submitAction} className="mt-4 flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-sage px-4 text-sm font-medium text-white">
              Save <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
