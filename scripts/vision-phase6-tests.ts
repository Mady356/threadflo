import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { motifCommerceEnabled, productLinks, summarizeCommerce } from "../lib/vision/motif-commerce";
import { SYNTHETIC_ENTITY, syntheticCommerceSources, syntheticCommerceView, syntheticProductLinks } from "../lib/vision/motif-commerce-fixture";
import { syntheticIdentityCatalogue } from "../lib/vision/motif-identity-fixture";

async function main() {
  delete process.env.THREADFLO_MOTIF_COMMERCE;
  process.env.THREADFLO_MOTIF_IDENTITIES = "1";
  assert.equal(motifCommerceEnabled(), false);
  delete process.env.THREADFLO_MOTIF_IDENTITIES;
  console.log("PASS Phase 6 flag is off by default and separate from the Phase 4 flag");

  const view = syntheticCommerceView();
  assert.equal(view.identity.id, "y");
  assert.equal(view.identity.historical, true);
  const rows = Object.fromEntries(view.links.rows.map(row => [row.productId, row]));
  assert.equal(rows["product-1"].status, "effective");
  assert.equal(rows["product-1"].evidence.length, 2, "crop A via merged identity x and crop B both support product-1 in one row");
  assert.equal(rows["product-2"].movedFromBranch, true);
  assert.equal(rows["product-3"].status, "needs_review", "d3 (proposed under y) and d4 (rejected under merged x) disagree");
  assert.deepEqual(rows["product-3"].conflicts.map(item => item.id), ["d3", "d4"]);
  assert.equal(view.links.unlinked.length, 1);
  assert.deepEqual(view.commerce.totals, {
    productCount: 2, invoices: 2, grossLineValue: 10500, recordedUnits: 2, unitNotRecorded: { saleLines: 0, stockUnits: 0, records: [] },
    quantities: [
      { unit: "m", sold: 1.5, returned: 0, net: 1.5, available: 12.25, held: 0 },
      { unit: "pcs", sold: 3, returned: 1, net: 2, available: 3, held: 1 },
    ],
  });
  assert.deepEqual(view.commerce.coverage, { status: "incomplete", reasons: { legacyWithoutVisit: 1, noProductLines: 0, lineWithoutProduct: 0, linesDoNotReconcile: 0 }, unattributedInvoices: 1, reconciledInvoices: 2 });
  console.log("PASS one row per product, only approved links join, and the synthetic totals follow the counting rules");

  const sources = syntheticCommerceSources();
  const doubled = summarizeCommerce(["product-1", "product-2", "product-1"], { sales: [...sources.sales, ...sources.sales], lines: [...sources.lines, ...sources.lines] }, [...sources.stock, ...sources.stock]);
  assert.deepEqual(doubled.totals, view.commerce.totals);
  assert.deepEqual(doubled.coverage, view.commerce.coverage);
  console.log("PASS repeated products, invoices, lines and stock units never inflate the figures");

  const hidden = summarizeCommerce(["product-1"], null, null);
  assert.deepEqual([hidden.totals.invoices, hidden.totals.grossLineValue, hidden.totals.quantities, hidden.coverage.status, hidden.coverage.unattributedInvoices], [null, null, [], "not_permitted", null]);
  const stockOnly = summarizeCommerce(["product-1"], null, sources.stock);
  assert.deepEqual(stockOnly.totals.quantities, [{ unit: "pcs", sold: null, returned: null, net: null, available: 3, held: 1 }]);
  const empty = summarizeCommerce([], sources, sources.stock);
  assert.deepEqual([empty.totals.productCount, empty.totals.invoices, empty.totals.quantities], [0, 0, []]);
  console.log("PASS figures a role may not see are null, never zero, and no approved product means no commercial join");

  // Coverage: every issued invoice must reconcile to named product lines before it contributes; each gap has one reason.
  const gaps = summarizeCommerce(["product-1"], {
    sales: [
      { id: "ok", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: "v-ok", total: 1000 },
      { id: "no-lines", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: "v-empty", total: 700 },
      { id: "no-product", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: "v-unnamed", total: 900 },
      { id: "off", status: "returned", sale_date: "2026-01-05", sales_visit_id: "v-off", total: 2000 },
      { id: "legacy", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: null, total: 300 },
    ],
    lines: [
      { id: "a", visit_id: "v-ok", product_id: "product-1", quantity: 1, returned: 0, total: 1000, snapshot: { unit: "pcs" } },
      { id: "b", visit_id: "v-unnamed", product_id: "product-1", quantity: 1, returned: 0, total: 500, snapshot: { unit: "pcs" } },
      { id: "c", visit_id: "v-unnamed", product_id: null, quantity: 1, returned: 0, total: 400, snapshot: { unit: "pcs" } },
      { id: "d", visit_id: "v-off", product_id: "product-1", quantity: 4, returned: 0, total: 1500, snapshot: { unit: "pcs" } },
    ],
  }, null);
  assert.deepEqual(gaps.coverage, { status: "incomplete", reasons: { legacyWithoutVisit: 1, noProductLines: 1, lineWithoutProduct: 1, linesDoNotReconcile: 1 }, unattributedInvoices: 4, reconciledInvoices: 1 });
  assert.deepEqual([gaps.totals.invoices, gaps.totals.grossLineValue, gaps.totals.quantities[0].sold], [1, 1000, 1], "lines on unattributable invoices never count, even when they name the product");
  const whole = summarizeCommerce(["product-1"], { sales: [{ id: "ok", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: "v-ok", total: 1000 }], lines: [{ id: "a", visit_id: "v-ok", product_id: "product-1", quantity: 1, returned: 0, total: 1000, snapshot: { unit: "pcs" } }] }, null);
  assert.equal(whole.coverage.status, "complete");
  console.log("PASS invoices without lines, with unnamed lines, with unreconciled totals or imported without visits are missing coverage, not zero sales");

  // Units: incompatible units stay separate and missing units are their own explicit row.
  const units = summarizeCommerce(["p1", "p2"], {
    sales: [{ id: "s", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: "v", total: 600 }],
    lines: [
      { id: "1", visit_id: "v", product_id: "p1", quantity: 2, returned: 0, total: 100, snapshot: { unit: "pcs" } },
      { id: "2", visit_id: "v", product_id: "p2", quantity: 3.5, returned: 0.5, total: 200, snapshot: { unit: "m" } },
      { id: "3", visit_id: "v", product_id: "p2", quantity: 1.2, returned: 0, total: 200, snapshot: { unit: "kg" } },
      { id: "4", visit_id: "v", product_id: "p1", quantity: 7, returned: 0, total: 100, snapshot: {} },
    ],
  }, [{ id: "u", product_id: "p2", status: "in_stock", quantity: 40, location_id: null, metadata: { unit: " m " } }, { id: "w", product_id: "p1", status: "in_stock", quantity: 5, location_id: null, metadata: {} }]);
  assert.deepEqual(units.totals.quantities, [
    { unit: "kg", sold: 1.2, returned: 0, net: 1.2, available: 0, held: 0 },
    { unit: "m", sold: 3.5, returned: 0.5, net: 3, available: 40, held: 0 },
    { unit: "pcs", sold: 2, returned: 0, net: 2, available: 0, held: 0 },
  ]);
  assert.deepEqual([units.totals.recordedUnits, units.totals.grossLineValue, units.totals.unitNotRecorded.saleLines, units.totals.unitNotRecorded.stockUnits], [3, 600, 1, 1]);
  assert.equal(units.products.p2.quantities.length, 2, "one product sold in metres and kilograms keeps both rows");
  assert.equal("soldQuantity" in units.totals, false, "there is no single cross-unit quantity");
  console.log("PASS quantities are kept per unit, incompatible units never add, and missing units are explicit");

  // Missing units on products that are really in different units (sarees in pieces, fabric in metres): nothing is summed or compared.
  const missing = summarizeCommerce(["saree", "fabric"], {
    sales: [{ id: "inv", status: "confirmed", sale_date: "2026-01-05", sales_visit_id: "v", total: 1000, invoice_number: "SI-77" }],
    lines: [
      { id: "s-saree", visit_id: "v", product_id: "saree", quantity: 2, returned: 1, total: 600, snapshot: {} },
      { id: "s-fabric", visit_id: "v", product_id: "fabric", quantity: 4.5, returned: 0, total: 400, snapshot: { unit: "  " } },
    ],
  }, [
    { id: "k-saree", product_id: "saree", status: "in_stock", quantity: 3, location_id: "shop", metadata: null },
    { id: "k-fabric", product_id: "fabric", status: "in_stock", quantity: 10, location_id: "shop", metadata: { reservation: { order: "o" } } },
  ]);
  assert.deepEqual(missing.totals.quantities, [], "no comparable quantity row exists without a unit");
  assert.deepEqual(missing.totals.unitNotRecorded, { saleLines: 2, stockUnits: 2, records: [
    { source: "sale_line", id: "s-saree", productId: "saree", invoiceId: "inv", invoiceNumber: "SI-77", quantity: 2, returned: 1 },
    { source: "stock_unit", id: "k-saree", productId: "saree", locationId: "shop", quantity: 3, held: false },
    { source: "sale_line", id: "s-fabric", productId: "fabric", invoiceId: "inv", invoiceNumber: "SI-77", quantity: 4.5, returned: 0 },
    { source: "stock_unit", id: "k-fabric", productId: "fabric", locationId: "shop", quantity: 10, held: true },
  ] });
  assert.equal(/\b6\.5\b|\b13\b|\b5\.5\b/.test(JSON.stringify(missing.totals)), false, "no sum of unknown-unit sales or stock (6.5, 13) and no sales-vs-stock difference appears");
  assert.deepEqual([missing.totals.invoices, missing.totals.grossLineValue, missing.coverage.status], [1, 1000, "complete"], "invoice counts, money and reconciliation are unchanged");
  assert.deepEqual([missing.products.saree.quantities, missing.products.saree.unitNotRecorded.length, missing.products.fabric.unitNotRecorded.length], [[], 2, 2]);
  const duplicated = summarizeCommerce(["saree", "fabric"], null, [{ id: "k-saree", product_id: "saree", status: "in_stock", quantity: 3, location_id: "shop" }, { id: "k-saree", product_id: "saree", status: "in_stock", quantity: 3, location_id: "shop" }]);
  assert.deepEqual([duplicated.totals.unitNotRecorded.stockUnits, duplicated.totals.unitNotRecorded.saleLines], [1, 0], "repeated unknown-unit records are listed once, and sales records are absent when sales are not permitted");
  console.log("PASS records without a unit are listed individually with provenance, never summed or set against each other");

  // Conflict after merge: needs_review stays out of totals; a single later decision resolves it and keeps the originals in history.
  const linksWithConflict = syntheticProductLinks();
  linksWithConflict.decisions.push({ ...linksWithConflict.decisions[0], id: "d5", identity_id: "x", evidence_association_id: "ax", state: "rejected", rationale: "Pallu differs", decided_at: "2026-01-01T00:00:00.000Z" });
  const conflicted = productLinks(syntheticIdentityCatalogue(), linksWithConflict, "y", SYNTHETIC_ENTITY).rows.find(row => row.productId === "product-1")!;
  assert.equal(conflicted.status, "needs_review", "an older rejection is not overridden by a newer approval");
  const agreeing = syntheticProductLinks();
  agreeing.decisions.push({ ...agreeing.decisions[0], id: "d6", identity_id: "x", evidence_association_id: "ax", decided_at: "2026-01-01T00:00:00.000Z" });
  assert.equal(productLinks(syntheticIdentityCatalogue(), agreeing, "y", SYNTHETIC_ENTITY).rows.find(row => row.productId === "product-1")!.status, "effective", "two approvals agree");
  const resolved = syntheticProductLinks();
  resolved.decisions = [...linksWithConflict.decisions.map(item => item.product_id === "product-1" ? { ...item, superseded_at: "2026-02-01T00:00:00.000Z" } : item),
    { ...linksWithConflict.decisions[0], id: "d7", state: "approved", rationale: "Same drawing on both", decided_at: "2026-02-01T00:00:00.000Z" }];
  assert.equal(productLinks(syntheticIdentityCatalogue(), resolved, "y", SYNTHETIC_ENTITY).rows.find(row => row.productId === "product-1")!.status, "effective");
  console.log("PASS disagreeing decisions after a merge need review and stay out of totals until one human decision resolves them");

  const catalogue = syntheticIdentityCatalogue();
  const unmerged = { ...catalogue, identities: catalogue.identities.map(identity => identity.id === "x" ? { ...identity, status: "confirmed" as const, canonical_id: null } : identity) };
  const separate = productLinks(unmerged, syntheticProductLinks(), "y", SYNTHETIC_ENTITY);
  assert.equal(separate.rows.find(row => row.productId === "product-1")!.evidence.length, 1, "after unmerge, crop A belongs to x again");
  const revoked = syntheticProductLinks();
  revoked.evidence = revoked.evidence.filter(item => item.association_id !== "by");
  assert.equal(productLinks(catalogue, revoked, "y", SYNTHETIC_ENTITY).rows.find(row => row.productId === "product-1")!.status, "stale", "the cited crop is gone, even though another crop of the product remains");
  const ineligible = syntheticProductLinks();
  ineligible.evidence = ineligible.evidence.map(item => item.association_id === "cy" ? { ...item, evidence_eligible: false } : item);
  assert.equal(productLinks(catalogue, ineligible, "y", SYNTHETIC_ENTITY).rows.find(row => row.productId === "product-2")!.status, "stale");
  const archived = { ...catalogue, identities: catalogue.identities.map(identity => identity.id === "y" ? { ...identity, status: "archived" as const } : identity) };
  assert.deepEqual(productLinks(archived, syntheticProductLinks(), "y", SYNTHETIC_ENTITY).rows, []);
  console.log("PASS unmerge, removed or ineligible evidence, and an archived identity all stop a link from joining");

  const files = ["../lib/vision/motif-commerce.ts", "../lib/server/motif-commerce.ts", "../components/vision/motif-commerce/MotifCommerce.tsx", "../app/api/vision/motif-commerce/route.ts"];
  for (const file of files) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    assert.equal(/\.(insert|update|upsert|delete)\(/.test(source), false, file);
    assert.equal(/from\(["'](products|sale_entries|sales_\w+|inventory_\w+|purchase_\w+)/.test(source), false, file);
    assert.equal(/cosine|similarity\s*[:=]/i.test(source), false, file);
  }
  const server = await readFile(new URL("../lib/server/motif-commerce.ts", import.meta.url), "utf8");
  assert.deepEqual([...server.matchAll(/rpc\("([a-z_]+)"/g)].map(match => match[1]).sort(), ["decide_product_motif_link", "intelligence_report_source", "read_product_motif_links"]);
  assert.ok(server.includes('permitted(actor, query.entityId, "sales")') && server.includes('permitted(actor, query.entityId, "inventory")'));
  console.log("PASS the Phase 6 code path has no operational writes, no score, and reads commerce only through the existing report source");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
