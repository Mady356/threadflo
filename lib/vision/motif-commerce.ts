import { resolveIdentity, type IdentityCatalogue } from "@/lib/vision/motif-identities";
import type { RegionGeometry } from "@/lib/vision/region-geometry";

// Phase 6A: read-only joins from human-confirmed motif identities to authoritative products and their recorded commercial activity.
// Nothing here writes, and no similarity score or model output participates.

export function motifCommerceEnabled() {
  return process.env.THREADFLO_MOTIF_COMMERCE === "1";
}

export type LinkState = "proposed" | "approved" | "rejected" | "unknown" | "withdrawn";

export type ProductMotifDecision = {
  id: string;
  product_id: string;
  product_version_id: string | null;
  attribute_type: "motif_identity";
  identity_id: string;
  proposed_value: { identityId: string; workingName: string; identityRevision: number };
  evidence_association_id: string;
  reference_id: string;
  evidence: Record<string, unknown>;
  state: LinkState;
  rationale: string | null;
  decided_by: string;
  decided_role: string;
  decided_at: string;
  superseded_at: string | null;
  operational_write: false;
};

export type LinkEvidence = {
  association_id: string;
  identity_id: string;
  reference_id: string;
  asset_id: string;
  geometry: RegionGeometry;
  description: string | null;
  decided_by: string | null;
  decided_at: string;
  evidence_eligible: boolean;
  binding: "bound" | "not_product_target" | "product_unavailable";
  product_id: string | null;
};

export type LinkedProduct = { id: string; title: string | null; internal_code: string | null; barcode: string | null; category: string | null; current_entity_id: string | null };

export type ProductLinks = { decisions: ProductMotifDecision[]; evidence: LinkEvidence[]; products: LinkedProduct[] };

export type ProductLinkRow = {
  productId: string;
  product: LinkedProduct | null;
  // `effective` is the only state that joins commercial records.
  status: "effective" | "proposed" | "rejected" | "unknown" | "withdrawn" | "stale" | "unconfirmed";
  decision: ProductMotifDecision | null;
  evidence: LinkEvidence[];
  movedFromBranch: boolean;
};

function canonicalOf(catalogue: IdentityCatalogue, id: string) {
  const resolved = resolveIdentity(catalogue.identities, id);
  return resolved && resolved.canonical.status === "confirmed" ? resolved.canonical.id : null;
}

// One row per product. Many crops, regions or merged identity members of the same product collapse into that row.
export function productLinks(catalogue: IdentityCatalogue, links: ProductLinks, identityId: string, entityId: string) {
  const canonical = canonicalOf(catalogue, identityId);
  const rows = new Map<string, ProductLinkRow>();
  const unlinked: LinkEvidence[] = [];
  if (!canonical) return { canonicalId: null, rows: [] as ProductLinkRow[], unlinked };
  const product = (id: string) => links.products.find(item => item.id === id) || null;
  const row = (productId: string) => {
    let found = rows.get(productId);
    if (!found) {
      const record = product(productId);
      found = { productId, product: record, status: "unconfirmed", decision: null, evidence: [], movedFromBranch: Boolean(record?.current_entity_id && record.current_entity_id !== entityId) };
      rows.set(productId, found);
    }
    return found;
  };
  for (const item of links.evidence) {
    if (canonicalOf(catalogue, item.identity_id) !== canonical) continue;
    if (item.binding !== "bound" || !item.product_id || !item.evidence_eligible) { unlinked.push(item); continue; }
    row(item.product_id).evidence.push(item);
  }
  const current = links.decisions
    .filter(decision => !decision.superseded_at && decision.attribute_type === "motif_identity" && canonicalOf(catalogue, decision.identity_id) === canonical)
    .sort((a, b) => a.decided_at < b.decided_at ? 1 : -1);
  for (const decision of current) {
    const target = row(decision.product_id);
    if (target.decision) continue;
    target.decision = decision;
    // Approval stays effective only while the exact crop it cited is still accepted, eligible and captured for this product.
    const pinned = target.evidence.find(item => item.association_id === decision.evidence_association_id);
    if (decision.state === "approved") target.status = pinned ? "effective" : "stale";
    else if (decision.state === "proposed") target.status = pinned ? "proposed" : "stale";
    else target.status = decision.state;
  }
  return { canonicalId: canonical, rows: [...rows.values()], unlinked };
}

export type SaleEntry = { id: string; status: string; sale_date: string; sales_visit_id: string | null; invoice_number?: string | null };
export type SaleLine = { id: string; visit_id: string; product_id: string | null; quantity: number | string; returned: number | string; total: number | string };
export type StockUnit = { id: string; product_id: string | null; status: string; quantity: number | string; location_id: string | null; metadata?: Record<string, unknown> | null };

const ISSUED = new Set(["confirmed", "returned"]);
const cents = (value: number | string) => Math.round(Number(value) * 100);

export type ProductCommerce = { invoices: number; soldQuantity: number; returnedQuantity: number; netQuantity: number; grossLineValue: number; availableQuantity: number | null; heldQuantity: number | null };

// Recorded sales: issued invoices only (confirmed, or returned after issue); cancelled and unconfirmed bills, sales orders and payments are
// not sales. Returns come from the line's recorded returned quantity. Each invoice, line and stock unit is counted once.
export function summarizeCommerce(productIds: string[], sales: { sales: SaleEntry[]; lines: SaleLine[] } | null, stock: StockUnit[] | null) {
  const wanted = new Set(productIds);
  const perProduct = new Map<string, { invoices: Set<string>; sold: number; returned: number; value: number; available: number; held: number }>();
  const entry = (id: string) => {
    let found = perProduct.get(id);
    if (!found) perProduct.set(id, found = { invoices: new Set(), sold: 0, returned: 0, value: 0, available: 0, held: 0 });
    return found;
  };
  for (const id of wanted) entry(id);
  const invoices = new Set<string>();
  let legacyInvoices = 0;
  if (sales) {
    const byVisit = new Map<string, SaleEntry>();
    const seenSales = new Set<string>();
    for (const sale of sales.sales) {
      if (!ISSUED.has(sale.status) || seenSales.has(sale.id)) continue;
      seenSales.add(sale.id);
      // An invoice with no line record (imported or legacy) cannot be attributed to a product. It is coverage missing, not "not sold".
      if (!sale.sales_visit_id) legacyInvoices++;
      else byVisit.set(sale.sales_visit_id, sale);
    }
    const seenLines = new Set<string>();
    for (const line of sales.lines) {
      if (seenLines.has(line.id)) continue;
      seenLines.add(line.id);
      const sale = byVisit.get(line.visit_id);
      if (!sale || !line.product_id || !wanted.has(line.product_id)) continue;
      const target = entry(line.product_id);
      const quantity = Number(line.quantity);
      target.invoices.add(sale.id);
      invoices.add(sale.id);
      target.sold += quantity;
      target.returned += Math.min(Math.max(Number(line.returned) || 0, 0), quantity);
      target.value += cents(line.total);
    }
  }
  if (stock) {
    const seenUnits = new Set<string>();
    for (const unit of stock) {
      if (seenUnits.has(unit.id) || !unit.product_id || !wanted.has(unit.product_id)) continue;
      seenUnits.add(unit.id);
      const quantity = Number(unit.quantity);
      if (unit.status !== "in_stock" || !(quantity > 0)) continue;
      // Same availability rule as the existing unsold report: reserved or condition-flagged stock is held, not available.
      if (unit.metadata?.reservation || unit.metadata?.condition) entry(unit.product_id).held += quantity;
      else entry(unit.product_id).available += quantity;
    }
  }
  const products: Record<string, ProductCommerce> = {};
  let sold = 0, returned = 0, value = 0, available = 0, held = 0;
  for (const [id, item] of perProduct) {
    products[id] = {
      invoices: item.invoices.size, soldQuantity: item.sold, returnedQuantity: item.returned, netQuantity: item.sold - item.returned, grossLineValue: item.value / 100,
      availableQuantity: stock ? item.available : null, heldQuantity: stock ? item.held : null,
    };
    sold += item.sold; returned += item.returned; value += item.value; available += item.available; held += item.held;
  }
  return {
    products,
    totals: {
      productCount: wanted.size,
      invoices: sales ? invoices.size : null,
      soldQuantity: sales ? sold : null,
      returnedQuantity: sales ? returned : null,
      netQuantity: sales ? sold - returned : null,
      grossLineValue: sales ? value / 100 : null,
      availableQuantity: stock ? available : null,
      heldQuantity: stock ? held : null,
    },
    coverage: { legacyInvoicesWithoutLines: sales ? legacyInvoices : null, salesComplete: sales ? legacyInvoices === 0 : null },
  };
}

export const COMMERCE_RULES = [
  "Recorded sales are issued invoices (confirmed, or later returned) dated in the period. Sales orders, drafts, cancelled bills and payments are not counted.",
  "An unpaid issued invoice is still a recorded sale. Payment status is not shown here.",
  "Returned quantity is the quantity recorded as returned on those invoice lines. Net quantity is sold minus returned.",
  "Gross line value is the recorded line total including tax, before returns. It is not cash, profit or margin.",
  "Invoices without product lines (imported or legacy) cannot be attributed to a product and are reported as missing coverage, not as zero sales.",
  "Available stock is this branch's in-stock units with positive quantity and no reservation or condition hold.",
  "Each invoice, line and stock unit is counted once, however many crops, regions or motif decisions point at the product.",
  "Only products with an effective human approval are joined. A shared motif shows association in records, not that the motif caused a sale.",
];
