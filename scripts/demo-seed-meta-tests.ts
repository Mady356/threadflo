/**
 * Demo seed meta / checksum unit test (no DB required).
 * Run: npm run test:demo-seed-meta
 */
import assert from "node:assert/strict";
import { computeDemoManifestChecksum, getDemoSeedMeta, DEMO_SEED_SLUG } from "../lib/demo/seed-meta";
import { buildSyntheticDemoBundle } from "../lib/demo/map-synthetic-demo";
import { SYNTHETIC_DEMO_BUSINESS_ID } from "../lib/demo/synthetic-tenant";

function main() {
  const meta = getDemoSeedMeta();
  assert.equal(meta.slug, DEMO_SEED_SLUG);
  assert.ok(meta.checksum.length === 64);
  assert.equal(meta.checksum, computeDemoManifestChecksum());

  const bundle = buildSyntheticDemoBundle();
  assert.equal(bundle.businessGroup.id, SYNTHETIC_DEMO_BUSINESS_ID);
  assert.equal(bundle.businessGroup.is_demo, true);
  assert.ok((bundle.products?.length || 0) > 0);
  assert.ok((bundle.inventoryUnits?.length || 0) > 0);
  assert.ok((bundle.saleEntries?.length || 0) > 0);

  // Idempotent checksum: stable across calls
  assert.equal(computeDemoManifestChecksum(), computeDemoManifestChecksum());

  console.log(JSON.stringify({
    ok: true,
    slug: meta.slug,
    version: meta.version,
    checksum: meta.checksum.slice(0, 12),
    products: bundle.products?.length,
    units: bundle.inventoryUnits?.length,
    sales: bundle.saleEntries?.length,
  }));
}

main();
