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
  status: "effective" | "proposed" | "rejected" | "unknown" | "withdrawn" | "stale" | "unconfirmed" | "needs_review";
  decision: ProductMotifDecision | null;
  // Current decisions that disagree (typically recorded under two identities that were later merged). Empty unless status is needs_review.
  conflicts: ProductMotifDecision[];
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
      found = { productId, product: record, status: "unconfirmed", decision: null, conflicts: [], evidence: [], movedFromBranch: Boolean(record?.current_entity_id && record.current_entity_id !== entityId) };
      rows.set(productId, found);
    }
    return found;
  };
  for (const item of links.evidence) {
    if (canonicalOf(catalogue, item.identity_id) !== canonical) continue;
    if (item.binding !== "bound" || !item.product_id || !item.evidence_eligible) { unlinked.push(item); continue; }
    row(item.product_id).evidence.push(item);
  }
  const current = new Map<string, ProductMotifDecision[]>();
  for (const decision of links.decisions) {
    if (decision.superseded_at || decision.attribute_type !== "motif_identity" || canonicalOf(catalogue, decision.identity_id) !== canonical) continue;
    current.set(decision.product_id, [...(current.get(decision.product_id) || []), decision]);
  }
  for (const [productId, decisions] of current) {
    decisions.sort((a, b) => a.decided_at < b.decided_at ? 1 : a.decided_at > b.decided_at ? -1 : a.id < b.id ? 1 : -1);
    const target = row(productId);
    const decision = target.decision = decisions[0];
    // Different human answers to the same product question are never settled by timestamp. A person resolves them first.
    if (new Set(decisions.map(item => item.state)).size > 1) { target.status = "needs_review"; target.conflicts = decisions; continue; }
    // Approval stays effective only while the exact crop it cited is still accepted, eligible and captured for this product.
    const pinned = target.evidence.find(item => item.association_id === decision.evidence_association_id);
    if (decision.state === "approved") target.status = pinned ? "effective" : "stale";
    else if (decision.state === "proposed") target.status = pinned ? "proposed" : "stale";
    else target.status = decision.state;
  }
  return { canonicalId: canonical, rows: [...rows.values()], unlinked };
}

export type SaleEntry = { id: string; status: string; sale_date: string; sales_visit_id: string | null; total: number | string; invoice_number?: string | null };
export type SaleLine = { id: string; visit_id: string; product_id: string | null; quantity: number | string; returned: number | string; total: number | string; snapshot?: { unit?: unknown } | null };
export type StockUnit = { id: string; product_id: string | null; status: string; quantity: number | string; location_id: string | null; metadata?: Record<string, unknown> | null };

const ISSUED = new Set(["confirmed", "returned"]);
const cents = (value: number | string) => Math.round(Number(value) * 100);
const qty = (value: number) => Math.round(value * 1000) / 1000;
// Units are compared as recorded (trimmed). "pcs" and "pieces" stay separate rather than being guessed equal.
const unitOf = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;

// One quantity row per recorded unit. Records with no unit never enter these rows.
export type UnitQuantity = { unit: string; sold: number | null; returned: number | null; net: number | null; available: number | null; held: number | null };
// A source record with no recorded unit, kept individually. Its quantity is not comparable with any other record, so it is never summed,
// and unknown-unit sales are never set against unknown-unit stock.
export type UnknownUnitRecord =
  | { source: "sale_line"; id: string; productId: string; invoiceId: string; invoiceNumber: string | null; quantity: number; returned: number }
  | { source: "stock_unit"; id: string; productId: string; locationId: string | null; quantity: number; held: boolean };
export type ProductCommerce = { invoices: number | null; grossLineValue: number | null; quantities: UnitQuantity[]; unitNotRecorded: UnknownUnitRecord[] };
export type SalesCoverage = {
  // complete: every issued invoice in the period reconciles to product lines. incomplete: figures cover reconciled invoices only (a lower bound).
  status: "complete" | "incomplete" | "not_permitted";
  // Each unattributable invoice is counted once, under its first failing check in this order.
  reasons: { legacyWithoutVisit: number; noProductLines: number; lineWithoutProduct: number; linesDoNotReconcile: number } | null;
  unattributedInvoices: number | null;
  reconciledInvoices: number | null;
};

type Bucket = { sold: number; returned: number; available: number; held: number };

// Recorded sales: issued invoices only (confirmed, or returned after issue); cancelled and unconfirmed bills, sales orders and payments are
// not sales. An invoice contributes only when its product lines reconcile to its recorded total, the rule the existing category and unsold
// reports use. Returns come from the line's recorded returned quantity. Each invoice, line and stock unit is counted once, and quantities
// are kept per unit.
export function summarizeCommerce(productIds: string[], sales: { sales: SaleEntry[]; lines: SaleLine[] } | null, stock: StockUnit[] | null) {
  const wanted = new Set(productIds);
  const perProduct = new Map<string, { invoices: Set<string>; value: number; units: Map<string, Bucket>; unknown: UnknownUnitRecord[] }>();
  const productOf = (productId: string) => {
    let found = perProduct.get(productId);
    if (!found) perProduct.set(productId, found = { invoices: new Set(), value: 0, units: new Map(), unknown: [] });
    return found;
  };
  const bucket = (productId: string, unit: string) => {
    const found = productOf(productId);
    let item = found.units.get(unit);
    if (!item) found.units.set(unit, item = { sold: 0, returned: 0, available: 0, held: 0 });
    return { product: found, item };
  };
  for (const id of wanted) productOf(id);
  const invoices = new Set<string>();
  const reasons = { legacyWithoutVisit: 0, noProductLines: 0, lineWithoutProduct: 0, linesDoNotReconcile: 0 };
  let reconciled = 0;
  if (sales) {
    const linesByVisit = new Map<string, SaleLine[]>();
    const seenLines = new Set<string>();
    for (const line of sales.lines) {
      if (seenLines.has(line.id)) continue;
      seenLines.add(line.id);
      linesByVisit.set(line.visit_id, [...(linesByVisit.get(line.visit_id) || []), line]);
    }
    const seenSales = new Set<string>();
    for (const sale of sales.sales) {
      if (!ISSUED.has(sale.status) || seenSales.has(sale.id)) continue;
      seenSales.add(sale.id);
      const group = sale.sales_visit_id ? linesByVisit.get(sale.sales_visit_id) || [] : [];
      // Unknown product activity is coverage missing, never "not sold".
      if (!sale.sales_visit_id) { reasons.legacyWithoutVisit++; continue; }
      if (!group.length) { reasons.noProductLines++; continue; }
      if (group.some(line => !line.product_id)) { reasons.lineWithoutProduct++; continue; }
      if (group.reduce((sum, line) => sum + cents(line.total), 0) !== cents(sale.total)) { reasons.linesDoNotReconcile++; continue; }
      reconciled++;
      for (const line of group) {
        if (!wanted.has(line.product_id!)) continue;
        const quantity = Number(line.quantity);
        const returnedQuantity = Math.min(Math.max(Number(line.returned) || 0, 0), quantity);
        const product = productOf(line.product_id!);
        // Invoice counts and money do not depend on the unit; quantities do.
        product.invoices.add(sale.id);
        invoices.add(sale.id);
        product.value += cents(line.total);
        const unit = unitOf(line.snapshot?.unit);
        if (!unit) { product.unknown.push({ source: "sale_line", id: line.id, productId: line.product_id!, invoiceId: sale.id, invoiceNumber: sale.invoice_number || null, quantity: qty(quantity), returned: qty(returnedQuantity) }); continue; }
        const { item } = bucket(line.product_id!, unit);
        item.sold += quantity;
        item.returned += returnedQuantity;
      }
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
      const held = Boolean(unit.metadata?.reservation || unit.metadata?.condition);
      const recorded = unitOf(unit.metadata?.unit);
      if (!recorded) { productOf(unit.product_id).unknown.push({ source: "stock_unit", id: unit.id, productId: unit.product_id, locationId: unit.location_id, quantity: qty(quantity), held }); continue; }
      const { item } = bucket(unit.product_id, recorded);
      if (held) item.held += quantity;
      else item.available += quantity;
    }
  }
  const quantities = (units: Map<string, Bucket>): UnitQuantity[] => [...units]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([unit, item]) => ({
      unit,
      sold: sales ? qty(item.sold) : null, returned: sales ? qty(item.returned) : null, net: sales ? qty(item.sold - item.returned) : null,
      available: stock ? qty(item.available) : null, held: stock ? qty(item.held) : null,
    }));
  const products: Record<string, ProductCommerce> = {};
  const allUnits = new Map<string, Bucket>();
  const unknown: UnknownUnitRecord[] = [];
  let value = 0;
  for (const [id, product] of perProduct) {
    products[id] = { invoices: sales ? product.invoices.size : null, grossLineValue: sales ? product.value / 100 : null, quantities: quantities(product.units), unitNotRecorded: product.unknown };
    unknown.push(...product.unknown);
    value += product.value;
    for (const [unit, item] of product.units) {
      const sum = allUnits.get(unit) || { sold: 0, returned: 0, available: 0, held: 0 };
      allUnits.set(unit, { sold: sum.sold + item.sold, returned: sum.returned + item.returned, available: sum.available + item.available, held: sum.held + item.held });
    }
  }
  const unattributed = Object.values(reasons).reduce((sum, count) => sum + count, 0);
  const totalQuantities = quantities(allUnits);
  return {
    products,
    totals: {
      productCount: wanted.size,
      invoices: sales ? invoices.size : null,
      // Money is added across units: every line total is in the business's single recorded currency (INR); quantities never are.
      grossLineValue: sales ? value / 100 : null,
      quantities: totalQuantities,
      recordedUnits: totalQuantities.length,
      // Counts and the individual records only: no quantity total exists for records without a unit.
      unitNotRecorded: { saleLines: unknown.filter(item => item.source === "sale_line").length, stockUnits: unknown.filter(item => item.source === "stock_unit").length, records: unknown },
    },
    coverage: {
      status: sales ? (unattributed ? "incomplete" : "complete") : "not_permitted",
      reasons: sales ? reasons : null,
      unattributedInvoices: sales ? unattributed : null,
      reconciledInvoices: sales ? reconciled : null,
    } satisfies SalesCoverage,
  };
}

export const COMMERCE_RULES = [
  "Recorded sales are issued invoices (confirmed, or later returned) dated in the period. Sales orders, drafts, cancelled bills and payments are not counted.",
  "An unpaid issued invoice is still a recorded sale. Payment status is not shown here.",
  "Returned quantity is the quantity recorded as returned on those invoice lines. Net quantity is sold minus returned.",
  "Gross line value is the recorded line total including tax, before returns, in the business currency (INR). It may be added across products and units because it is money; it is not cash, profit or margin.",
  "An invoice is attributed to products only when it has product lines, every line names a product, and the line totals reconcile to the invoice total, the same rule as the existing category and unsold reports. Other invoices (including imported or legacy ones) are reported as missing coverage with a reason. While any are missing, figures are a lower bound from reconciled invoices only, never zero sales.",
  "Quantities are kept per recorded unit (pieces, metres, kilograms and so on) and never added across units. Sale lines or stock without a recorded unit are listed one by one as unit unknown; they are never added together or compared with each other.",
  "Available stock is this branch's in-stock units with positive quantity and no reservation or condition hold.",
  "Each invoice, line and stock unit is counted once, however many crops, regions or motif decisions point at the product.",
  "If decisions recorded under motifs that were later merged disagree about a product, the product needs review and is not joined until a manager records one decision.",
  "Only products with an effective human approval are joined. A shared motif shows association in records, not that the motif caused a sale.",
];
