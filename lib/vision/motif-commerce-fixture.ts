import { identityView } from "@/lib/vision/motif-identities";
import { syntheticIdentityCatalogue } from "@/lib/vision/motif-identity-fixture";
import { COMMERCE_RULES, productLinks, summarizeCommerce, type LinkEvidence, type ProductLinks, type ProductMotifDecision, type SaleEntry, type SaleLine, type StockUnit } from "@/lib/vision/motif-commerce";

// Clearly synthetic: no business product, invoice or stock record. Built with the real join and aggregation functions.
export const SYNTHETIC_ENTITY = "synthetic-branch";
const box = { kind: "rectangle" as const, x: 0.3, y: 0.3, width: 0.3, height: 0.3 };

function evidence(associationId: string, identityId: string, referenceId: string, productId: string | null, patch: Partial<LinkEvidence> = {}): LinkEvidence {
  return { association_id: associationId, identity_id: identityId, reference_id: referenceId, asset_id: `synthetic-asset-${referenceId}`, geometry: box, description: `Synthetic crop ${referenceId.toUpperCase()}`, decided_by: "synthetic-manager", decided_at: "2026-01-01T00:01:00.000Z", evidence_eligible: true, binding: productId ? "bound" : "not_product_target", product_id: productId, ...patch };
}

function decision(id: string, productId: string, associationId: string, state: ProductMotifDecision["state"], patch: Partial<ProductMotifDecision> = {}): ProductMotifDecision {
  return { id, product_id: productId, product_version_id: null, attribute_type: "motif_identity", identity_id: "y", proposed_value: { identityId: "y", workingName: "Synthetic peacock drawing", identityRevision: 5 }, evidence_association_id: associationId, reference_id: "ref", evidence: {}, state, rationale: null, decided_by: "synthetic-manager", decided_role: "manager", decided_at: "2026-01-02T00:00:00.000Z", superseded_at: null, operational_write: false, ...patch };
}

export function syntheticProductLinks(): ProductLinks {
  return {
    evidence: [
      evidence("ax", "x", "a", "product-1"),
      evidence("by", "y", "b", "product-1"),
      evidence("cy", "y", "c", "product-2"),
      evidence("gy", "y", "g", "product-3"),
      evidence("hy", "y", "h", null),
    ],
    decisions: [
      decision("d1", "product-1", "by", "approved"),
      decision("d2", "product-2", "cy", "approved"),
      decision("d3", "product-3", "gy", "proposed", { decided_role: "purchase" }),
      // Recorded under x before x was merged into y; it disagrees with d3, so product-3 needs review.
      decision("d4", "product-3", "ax", "rejected", { identity_id: "x", proposed_value: { identityId: "x", workingName: "Synthetic peacock, earlier", identityRevision: 2 }, rationale: "Border differs", decided_at: "2026-01-01T12:00:00.000Z" }),
    ],
    products: [
      { id: "product-1", title: "Synthetic saree one", internal_code: "SYN-1", barcode: null, category: "Saree", current_entity_id: SYNTHETIC_ENTITY },
      { id: "product-2", title: "Synthetic saree two", internal_code: "SYN-2", barcode: null, category: "Saree", current_entity_id: "another-branch" },
      { id: "product-3", title: "Synthetic saree three", internal_code: "SYN-3", barcode: null, category: "Saree", current_entity_id: SYNTHETIC_ENTITY },
    ],
  };
}

export function syntheticCommerceSources(): { sales: SaleEntry[]; lines: SaleLine[]; stock: StockUnit[] } {
  return {
    sales: [
      { id: "s1", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: "v1", total: 8000 },
      { id: "s2", status: "returned", sale_date: "2026-01-06", sales_visit_id: "v2", total: 2500 },
      { id: "s3", status: "cancelled", sale_date: "2026-01-07", sales_visit_id: "v3", total: 9000 },
      { id: "s4", status: "confirmed", sale_date: "2026-01-08", sales_visit_id: null, total: 1200 },
    ],
    lines: [
      { id: "l1", visit_id: "v1", product_id: "product-1", quantity: 2, returned: 0, total: 5000, snapshot: { unit: "pcs" } },
      { id: "l2", visit_id: "v1", product_id: "product-2", quantity: 1.5, returned: 0, total: 3000, snapshot: { unit: "m" } },
      { id: "l3", visit_id: "v2", product_id: "product-1", quantity: 1, returned: 1, total: 2500, snapshot: { unit: "pcs" } },
      { id: "l4", visit_id: "v3", product_id: "product-2", quantity: 5, returned: 0, total: 9000, snapshot: { unit: "m" } },
    ],
    stock: [
      { id: "u1", product_id: "product-1", status: "in_stock", quantity: 3, location_id: "shop", metadata: { unit: "pcs" } },
      { id: "u2", product_id: "product-1", status: "in_stock", quantity: 1, location_id: "godown", metadata: { unit: "pcs", reservation: { order: "synthetic" } } },
      { id: "u3", product_id: "product-2", status: "sold", quantity: 1, location_id: "shop", metadata: { unit: "m" } },
      { id: "u4", product_id: "product-2", status: "in_stock", quantity: 12.25, location_id: "shop", metadata: { unit: "m" } },
    ],
  };
}

export function syntheticCommerceView() {
  const catalogue = syntheticIdentityCatalogue();
  const view = identityView(catalogue, "x")!;
  const links = productLinks(catalogue, syntheticProductLinks(), "x", SYNTHETIC_ENTITY);
  const sources = syntheticCommerceSources();
  const effective = links.rows.filter(row => row.status === "effective").map(row => row.productId);
  return {
    identity: { requested: view.requested, historical: view.historical, id: view.identity.id, workingName: view.identity.working_name, status: view.identity.status, representative: view.representative.slice(0, 1) },
    links,
    commerce: summarizeCommerce(effective, sources, sources.stock),
    access: { sales: "permitted" as const, stock: "permitted" as const },
    period: { from: "2026-01-01", to: "2026-03-31" },
    asOf: "2026-04-01T00:00:00.000Z",
    rules: COMMERCE_RULES,
    retrievalQuality: "NOT_EVALUATED — insufficient independently reviewed real-garment evidence",
  };
}
