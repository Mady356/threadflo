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
  assert.equal(rows["product-3"].status, "proposed");
  assert.equal(view.links.unlinked.length, 1);
  assert.deepEqual(view.commerce.totals, { productCount: 2, invoices: 2, soldQuantity: 4, returnedQuantity: 1, netQuantity: 3, grossLineValue: 10500, availableQuantity: 3, heldQuantity: 1 });
  assert.equal(view.commerce.coverage.legacyInvoicesWithoutLines, 1);
  console.log("PASS one row per product, only approved links join, and the synthetic totals follow the counting rules");

  const sources = syntheticCommerceSources();
  const doubled = summarizeCommerce(["product-1", "product-2", "product-1"], { sales: [...sources.sales, ...sources.sales], lines: [...sources.lines, ...sources.lines] }, [...sources.stock, ...sources.stock]);
  assert.deepEqual(doubled.totals, view.commerce.totals);
  console.log("PASS repeated products, invoices, lines and stock units never inflate the figures");

  const hidden = summarizeCommerce(["product-1"], null, null);
  assert.deepEqual([hidden.totals.invoices, hidden.totals.soldQuantity, hidden.totals.availableQuantity, hidden.coverage.salesComplete], [null, null, null, null]);
  const empty = summarizeCommerce([], sources, sources.stock);
  assert.deepEqual([empty.totals.productCount, empty.totals.invoices, empty.totals.soldQuantity], [0, 0, 0]);
  console.log("PASS figures a role may not see are null, never zero, and no approved product means no commercial join");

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
