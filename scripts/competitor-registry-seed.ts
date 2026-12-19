/**
 * Load an observed registry check (fixtures/competitor-intelligence/registry/)
 * into the competitor intelligence store.
 *
 *   node scripts/external-intelligence-local-db.mjs
 *   THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001 \
 *     node --import tsx scripts/competitor-registry-seed.ts [file]
 *
 * Categories are derived with the pipeline's own attribute extraction from
 * the sampled products, so they use the registry's vocabulary. A sample of
 * three to five products is a floor, not the store's range: price tiers and
 * audience are left for a full catalogue read (`buildRegistry`).
 */
import { readFileSync } from "node:fs";
import { storeProfile } from "../lib/intelligence/competitor/pipeline";
import type { ShopifyProduct } from "../lib/intelligence/competitor/shopify-source";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";
import { upsertStore, type RobotsCheck } from "../lib/server/competitor-intelligence/store";

export const OBSERVED_REGISTRY = "fixtures/competitor-intelligence/registry/observed-2026-12-18.json";

type Robots = Omit<RobotsCheck, "checked_at">;
export type RegistryCheck = {
  schema: "threadflo.competitor-registry-check/v1";
  evidence_class: "observed";
  collected_on: string;
  stores: { host: string; label: string; checked_at: string; meta: { country: string | null; currency: string | null; name: string | null; published_products: number | null }; robots: Robots; sample: { title: string; product_type: string; price_min: number }[] }[];
  excluded: { host: string; label: string; checked_at: string; robots: Robots; reason: string }[];
};

const product = (s: RegistryCheck["stores"][number]["sample"][number], i: number): ShopifyProduct => ({
  id: i, handle: `sample-${i}`, title: s.title, vendor: "", product_type: s.product_type, tags: [], body_html: "", options: [],
  variants: [{ id: i, title: "", price: s.price_min, compare_at_price: null, available: true }], images: [], published_at: null, created_at: null,
});

export function sampleCategories(sample: RegistryCheck["stores"][number]["sample"]): string[] {
  return storeProfile(sample.map(product), 1).categories;
}

export async function seedObservedRegistry(file = OBSERVED_REGISTRY) {
  const check = JSON.parse(readFileSync(file, "utf8")) as RegistryCheck;
  if (check.schema !== "threadflo.competitor-registry-check/v1") throw new Error(`Not a registry check: ${check.schema}`);
  const active: string[] = [];
  const excluded: string[] = [];
  for (const s of check.stores) {
    if (s.meta.country !== "IN" || s.meta.currency !== "INR") throw new Error(`${s.host} is listed as active but is not India/INR`);
    await upsertStore(
      { host: s.host, label: s.label, categories: sampleCategories(s.sample), found_via: `seed list; checked ${check.collected_on} (categories from a ${s.sample.length}-product sample)`, verified: { country: s.meta.country, currency: s.meta.currency, checked_at: s.checked_at } },
      { robots: { ...s.robots, checked_at: s.checked_at }, status: "active" },
    );
    active.push(s.host);
  }
  for (const x of check.excluded) {
    await upsertStore({ host: x.host, label: x.label, categories: [] }, { robots: { ...x.robots, checked_at: x.checked_at }, status: "excluded", status_reason: x.reason });
    excluded.push(x.host);
  }
  return { active, excluded };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedObservedRegistry(process.argv[2])
    .then((r) => console.log(`Registry loaded: ${r.active.length} active, ${r.excluded.length} excluded.`))
    .finally(closeIntelligenceDB)
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
