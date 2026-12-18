/** Catalogue projections contain no supplier costs, invoice text or private URLs. */
export type CatalogueRow = {
  id: string;
  title: string;
  code: string;
  category: string;
  status: string;
  available: number | null;
  unit: string | null;
};
export type CatalogueDirectory = {
  rows: CatalogueRow[];
  next: number | null;
  /** Keyset cursor for the next page (designs view, when requested). */
  after?: string | null;
  at: string;
  branch: string;
  canCreate: boolean;
};
export type CatalogueContext = {
  parentId?: string | null;
  defaultPrice?: number | null;
  defaultHistory?: CatalogueContext["history"];
  id: string;
  code: string;
  barcode: string | null;
  status: string;
  unit: string | null;
  branch: string;
  aliases: { code: string; supplierId: string | null; source: string }[];
  variants: {
    id: string;
    title: string;
    code: string;
    selected: boolean;
    colour?: string;
    size?: string;
    unit?: string;
    available?: number;
    defaultPrice?: number | null;
  }[];
  price: {
    amount: number | null;
    source: string;
    editable: boolean;
    reason: string | null;
    revision: number;
  };
  wholesale?: { amount: number | null; editable: boolean };
  history: {
    id: string;
    at: string;
    actor: string;
    action: string;
    before: unknown;
    after: unknown;
    productId?: string;
    code?: string;
  }[];
};
export function canonicalCatalogueCode(p: {
  internal_code?: string | null;
  barcode?: string | null;
  metadata?: Record<string, unknown> | null;
}) {
  return (
    (typeof p.metadata?.business_product_code === "string"
      ? p.metadata.business_product_code
      : "") ||
    p.internal_code ||
    p.barcode ||
    ""
  );
}
export function catalogueSearch(query: string) {
  return query.trim().slice(0, 100);
}
