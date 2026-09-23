import { createHash } from "node:crypto";
import manifest from "@/satvaseekr_demo_seed/demo_manifest.json";
import fixture from "@/satvaseekr_demo_seed/satvaseekr_synthetic_demo.json";

export const DEMO_SEED_SLUG = "demo-palki-2026";
export const DEMO_SEED_VERSION = String(
  (fixture as { meta?: { version?: string | number } }).meta?.version ?? manifest.as_of ?? "2026-09-22",
);

export function computeDemoManifestChecksum() {
  const body = JSON.stringify({
    as_of: manifest.as_of,
    business_id: manifest.business_id,
    counts: manifest.counts,
    expected_owner_metrics: manifest.expected_owner_metrics,
    fixture_meta: (fixture as { meta?: unknown }).meta || null,
  });
  return createHash("sha256").update(body).digest("hex");
}

export function getDemoSeedMeta() {
  return {
    slug: DEMO_SEED_SLUG,
    version: DEMO_SEED_VERSION,
    checksum: computeDemoManifestChecksum(),
    asOf: manifest.as_of,
    counts: manifest.counts,
    expectedOwnerMetrics: manifest.expected_owner_metrics,
  };
}
