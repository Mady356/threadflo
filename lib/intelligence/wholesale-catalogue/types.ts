/** Snapshot, request and plan shapes for the wholesale catalogue agent (build-for-review, INT-AGT-008). */

export type TierId = string;

export type PackSpec = {
  /** e.g. "Set of 4 sizes". Shown as written after cleaning. */
  label: string;
  /** Pieces in one pack/set, when recorded. */
  pieces: number | null;
  sizes?: string[];
};

export type TierPrice = {
  /** Integer paise per piece for this tier; null = not set for this tier. */
  pricePaise: number | null;
  /** Minimum order quantity in pieces (or packs when `moqUnit` is "pack"); null = not recorded. */
  moq: number | null;
  moqUnit?: "piece" | "pack";
  pack: PackSpec | null;
};

export type ProductFact = { label: string; value: string; reviewed: boolean };

export type CatalogueVariant = {
  id: string;
  design: string;
  colourway: string;
  sizes: string[];
  /** Units available to promise. null = UNKNOWN (never treated as zero, never shown as available). */
  availableUnits: number | null;
};

export type CatalogueProduct = {
  id: string;
  /** Merchant business code (style/design number). */
  businessCode: string | null;
  title: string;
  category: string | null;
  fabric: string | null;
  /** First received / listed date (YYYY-MM-DD), for "new arrivals since". */
  arrivedOn: string | null;
  madeToOrder?: boolean;
  /** Free text from a source. DATA only: never copied to the catalogue. */
  description?: string | null;
  facts: ProductFact[];
  photos: Array<{ ref: string; caption?: string | null }>;
  heroPhotoRef: string | null;
  variants: CatalogueVariant[];
  /** Keyed by tier id (e.g. "retail", "wholesale", "distributor"). */
  prices: Record<TierId, TierPrice | undefined>;
  /** Present in source records; the agent must never surface it. */
  costPricePaise?: number | null;
  /** Present in source records (e.g. customer notes, reserved-for); never surfaced. */
  internalNotes?: string | null;
};

export type CatalogueSnapshot = {
  merchantId: string;
  /** When the product/stock snapshot was read (ISO timestamp). */
  capturedAt: string;
  tiers: TierId[];
  products: CatalogueProduct[];
};

export type CatalogueRequest = {
  id: string;
  title: string;
  /** The catalogue's reference date (YYYY-MM-DD); used for freshness. */
  asOf: string;
  filter: {
    categories?: string[];
    fabrics?: string[];
    /** Inclusive band on the buyer tier's price, in paise. */
    priceBand?: { minPaise?: number; maxPaise?: number };
    newSince?: string;
  };
  buyerTier: TierId;
  stockDisplay: "levels" | "availability";
  /** Set only when the stored prices are known to include GST: the catalogue then says so. */
  pricesIncludeGst?: boolean;
  branding: {
    businessName: string;
    logoRef?: string | null;
    gstin?: string | null;
    showGstin: boolean;
    contactLine: string;
  };
  sectionBy?: "category" | "fabric";
  productsPerPage?: number;
  /** Stock older than this many days (vs asOf) is shown as "to be confirmed". Default 1. */
  staleAfterDays?: number;
};

export type ExclusionReason =
  | "out_of_stock"
  | "no_hero_photo"
  | "price_missing_for_tier"
  | "unreviewed_facts"
  | "variant_out_of_stock";

export type Exclusion = {
  productId: string;
  variantId?: string;
  code: string | null;
  reasons: ExclusionReason[];
};

export type VariantLine = {
  id: string;
  design: string;
  colourway: string;
  sizes: string[];
  stock: string;
};

export type CatalogueItem = {
  productId: string;
  heroPhotoRef: string;
  title: string;
  code: string;
  details: string[];
  price: string;
  pricePaise: number;
  moq: string;
  pack: string | null;
  variants: VariantLine[];
};

export type CataloguePage =
  | {
      number: number;
      kind: "cover";
      title: string;
      businessName: string;
      logoRef: string | null;
      gstin: string | null;
      subtitle: string;
    }
  | {
      number: number;
      kind: "products";
      section: string;
      items: CatalogueItem[];
    }
  | {
      number: number;
      kind: "contact";
      businessName: string;
      contactLine: string;
      gstin: string | null;
      note: string;
    };

export type CataloguePlan = {
  agent: "wholesale-catalogue";
  status: "planned" | "abstained";
  requestId: string;
  merchantId: string;
  tier: TierId;
  /** Stable for the same request; changes when any used input changes. */
  fingerprint: string;
  revision: string;
  pages: CataloguePage[];
  excluded: Exclusion[];
  caveats: string[];
  evidence: { snapshotCapturedAt: string; productIds: string[] };
  authorizedActions: [];
};
