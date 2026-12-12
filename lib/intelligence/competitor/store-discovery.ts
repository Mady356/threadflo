/**
 * Store discovery beyond the registry (V4).
 *
 * The V3 registry was a hand-picked list. V4 grows it from public evidence
 * that needs no search engine, sign-in or paid data:
 *
 *   1. multi-brand Shopify stores list each product's `vendor` (the brand).
 *      Brands that a multi-brand retailer stocks are plausible competitors of
 *      each other, and many run their own storefront;
 *   2. each brand name becomes a few candidate hosts (brand.com, brand.in,
 *      brand.co.in, shopbrand.com, wearbrand.com);
 *   3. a candidate joins only when its own `/meta.json` says India and INR and
 *      its public catalogue profiles into at least one known category
 *      (`buildRegistry`). Everything else is recorded with the reason.
 *
 * Guessed hosts can belong to unrelated businesses with the same name. The
 * check is that the store's own catalogue carries the vendor name or sells the
 * category, and every addition records `found_via` so a person can audit it.
 */
import { buildRegistry, type StoreRegistry } from "./pipeline";
import { catalogue, storeMeta, type SourceEnv } from "./shopify-source";

const slug = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");

/** Candidate hosts for a brand name. Kept short: each one is a request. */
export function hostsForBrand(name: string): string[] {
  const s = slug(name);
  if (s.length < 3 || s.length > 30) return [];
  return [`${s}.com`, `${s}.in`, `${s}.co.in`, `shop${s}.com`, `wear${s}.com`];
}

/** Vendors stocked by multi-brand stores, with how many products each has there. */
export async function vendorsOf(env: SourceEnv, hosts: string[], pages = 2): Promise<{ vendor: string; via: string; products: number }[]> {
  const out: { vendor: string; via: string; products: number }[] = [];
  for (const host of hosts) {
    let products;
    try {
      products = await catalogue(env, host, pages);
    } catch {
      continue;
    }
    const counts = new Map<string, number>();
    for (const p of products) if (p.vendor) counts.set(p.vendor, (counts.get(p.vendor) ?? 0) + 1);
    // A single-brand store lists itself as the only vendor: nothing to learn.
    if (counts.size < 3) continue;
    for (const [vendor, n] of counts) out.push({ vendor, via: host, products: n });
  }
  return out;
}

export type DiscoveryReport = {
  checked_at: string;
  vendors_seen: number;
  hosts_tried: number;
  added: StoreRegistry["stores"];
  excluded: { host: string; reason: string }[];
};

/**
 * Find stores that are not in `registry` yet. `seedHosts` are tried directly
 * (an analyst's list); `multiBrandHosts` are read for vendor names.
 */
export async function discoverStores(env: SourceEnv, registry: StoreRegistry, opts: { seedHosts?: { host: string; label: string }[]; multiBrandHosts?: string[]; maxHosts?: number; checkedAt: string }): Promise<DiscoveryReport> {
  const known = new Set(registry.stores.map((s) => s.host));
  const vendors = opts.multiBrandHosts?.length ? await vendorsOf(env, opts.multiBrandHosts) : [];
  const candidates: { host: string; label: string; found_via: string }[] = [];
  for (const s of opts.seedHosts ?? []) if (!known.has(s.host)) candidates.push({ ...s, found_via: "seed list" });
  for (const v of vendors.sort((a, b) => b.products - a.products)) {
    for (const h of hostsForBrand(v.vendor)) if (!known.has(h) && !candidates.some((c) => c.host === h)) candidates.push({ host: h, label: v.vendor, found_via: `vendor on ${v.via}` });
  }
  const tried = candidates.slice(0, opts.maxHosts ?? 80);
  // A guessed host must answer /meta.json before its catalogue is read; most guesses fail here cheaply.
  const reachable: typeof tried = [];
  const excluded: DiscoveryReport["excluded"] = [];
  for (const c of tried) {
    if (c.found_via === "seed list") {
      reachable.push(c);
      continue;
    }
    try {
      const m = await storeMeta(env, c.host);
      if (!m.country) throw new Error("no store metadata");
      const a = slug(m.name ?? "");
      const b = slug(c.label);
      if (!a || !(a.includes(b) || b.includes(a))) {
        excluded.push({ host: c.host, reason: `Store here is named "${m.name ?? "?"}", not the vendor "${c.label}": a different business.` });
        continue;
      }
      reachable.push(c);
    } catch {
      excluded.push({ host: c.host, reason: "No public Shopify storefront at this host." });
    }
  }
  const built = await buildRegistry(env, reachable, opts.checkedAt);
  // One brand reached through several guessed hosts: keep the first.
  const added: StoreRegistry["stores"] = [];
  for (const s of built.registry.stores) if (!added.some((a) => a.label === s.label && a.found_via !== "seed list")) added.push(s);
  return { checked_at: opts.checkedAt, vendors_seen: vendors.length, hosts_tried: tried.length, added, excluded: [...excluded, ...built.excluded] };
}
