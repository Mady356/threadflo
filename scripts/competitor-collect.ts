/**
 * Live competitor collection into the competitor intelligence store.
 *
 * Runs the real browser bundle in headless Chromium (so pages are parsed by a
 * real DOM) and serves its requests from Node, one at a time per host. Every
 * request still passes the bundle's robots.txt check first. Responses are
 * cached for the run, so a store's catalogue is fetched once however many
 * anchors need it.
 *
 *   node scripts/external-intelligence-local-db.mjs
 *   NODE_USE_ENV_PROXY=1 THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001 \
 *     node --import tsx scripts/competitor-collect.ts --out .tmp/competitor-collect [--seeds candidates.json] [--anchors 12] [--pages 2] [--skip-snapshots] [--skip-eval] [--run-key v4.live-YYYY-MM-DD]
 *
 * Steps: build the registry from the observed seed hosts, store one snapshot
 * per store, then (unless --skip-eval) run the V4 evaluation over a spread of
 * anchors and store the run. Writes a run report, the evaluation run and its
 * blind sheet under --out. Nothing is written to a hosted database: the store
 * module refuses anything but the loopback fixture when the test URL is set.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { blindSheet, EVAL_SCHEMA, type EvalRecord, type EvalRun } from "../lib/intelligence/competitor/evaluate";
import { PIPELINE_VERSION, type StoreRegistry } from "../lib/intelligence/competitor/pipeline";
import type { RobotsLog } from "../lib/intelligence/competitor/robots";
import type { StoreSnapshot } from "../lib/intelligence/competitor/watch";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { importEvalRun, registry as storedRegistry, saveSnapshot, upsertStore } from "../lib/server/competitor-intelligence/store";
import { OBSERVED_REGISTRY, type RegistryCheck } from "./competitor-registry-seed";

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const has = (name: string) => process.argv.includes(`--${name}`);
const OUT = arg("out", ".tmp/competitor-collect")!;
const ANCHORS = Number(arg("anchors", "12"));
const PAGES = Number(arg("pages", "2"));
const GAP_MS = Number(arg("gap-ms", "600"));
const USER_AGENT = "ThreadfloResearch/0.1 (low-volume competitor research; honours robots.txt)";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!intelligenceLocalDB()) throw new Error("Set THREADFLO_INTELLIGENCE_TEST_DATABASE_URL to the loopback fixture database");
  mkdirSync(OUT, { recursive: true });
  execFileSync("npm", ["run", "-s", "build:competitor-browser"], { stdio: "pipe" });
  const bundle = readFileSync("scripts/.competitor-pipeline.bundle.js", "utf8");
  const observed = JSON.parse(readFileSync(OBSERVED_REGISTRY, "utf8")) as RegistryCheck;
  // Seeds: the stores already observed, plus any candidate list given with --seeds ({ stores: [{ host, label }] }).
  const seedFile = arg("seeds");
  const candidates = seedFile ? (JSON.parse(readFileSync(seedFile, "utf8")).stores as { host: string; label: string }[]) : [];
  const seeds: { host: string; label: string; found_via: string }[] = [
    ...observed.stores.map((s) => ({ host: s.host, label: s.label, found_via: "seed list (fixtures)" })),
    ...candidates.filter((c) => !observed.stores.some((s) => s.host === c.host)).map((c) => ({ host: c.host, label: c.label, found_via: `candidate list (${seedFile!.split("/").pop()})` })),
  ];
  const started_at = new Date().toISOString();

  // Network: one request at a time per host, spaced, cached for the run.
  const cache = new Map<string, { status: number; type: string; body: Buffer }>();
  const lastAt = new Map<string, number>();
  const queue = new Map<string, Promise<unknown>>();
  const log: { url: string; status: number; bytes: number; ms: number }[] = [];
  const get = (url: string, accept: string) => {
    const hit = cache.get(url);
    if (hit) return Promise.resolve(hit);
    const host = new URL(url).host;
    const work = (queue.get(host) ?? Promise.resolve()).then(async () => {
      const again = cache.get(url);
      if (again) return again;
      await sleep(Math.max(0, (lastAt.get(host) ?? 0) + GAP_MS - Date.now()));
      const t0 = Date.now();
      let res: { status: number; type: string; body: Buffer };
      try {
        const r = await fetch(url, { headers: { "user-agent": USER_AGENT, accept }, redirect: "follow", signal: AbortSignal.timeout(45_000) });
        res = { status: r.status, type: r.headers.get("content-type") ?? "text/plain", body: Buffer.from(await r.arrayBuffer()) };
      } catch (e) {
        res = { status: 599, type: "text/plain", body: Buffer.from(String((e as Error)?.message ?? e)) };
      }
      lastAt.set(host, Date.now());
      log.push({ url, status: res.status, bytes: res.body.length, ms: Date.now() - t0 });
      if (res.status < 500) cache.set(url, res);
      return res;
    });
    queue.set(host, work.catch(() => undefined));
    return work;
  };

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://**/*", async (route) => {
      const url = route.request().url();
      if (new URL(url).host === "collector.invalid") return route.fulfill({ status: 200, contentType: "text/html", body: "<html><body>collector</body></html>" });
      if (route.request().resourceType() === "image") return route.abort(); // colour sampling is not part of this run
      const r = await get(url, route.request().headers()["accept"] ?? "*/*"); // the bundle says whether it wants JSON or the page
      return route.fulfill({ status: r.status, headers: { "access-control-allow-origin": "*", "content-type": r.type }, body: r.body });
    });
    await page.goto("https://collector.invalid/");
    await page.addScriptTag({ content: bundle });
    page.setDefaultTimeout(0);
    const call = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).ThreadfloCompetitor[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;

    // 1. Registry from the observed seed hosts.
    const built = await call<{ registry: StoreRegistry; excluded: { host: string; reason: string }[] }>(
      "buildRegistry",
      seeds,
      started_at,
      1,
    );
    let robots = await call<RobotsLog>("robotsSummary");
    for (const s of built.registry.stores) {
      const r = robots.hosts[s.host];
      await upsertStore(s, { ...(r ? { robots: { ...r, checked_at: started_at } } : {}), status: "active" });
    }
    for (const x of built.excluded) {
      const s = seeds.find((y) => y.host === x.host)!;
      await upsertStore({ host: x.host, label: s.label, categories: [] }, { status: "excluded", status_reason: x.reason.slice(0, 500) });
    }
    console.log(`registry: ${built.registry.stores.length} active, ${built.excluded.length} excluded`);

    // 2. One snapshot per active store.
    const snapshots: { host: string; observed_at: string; products: number; complete: boolean; failures: string[]; stored: string }[] = [];
    for (const s of has("skip-snapshots") ? [] : built.registry.stores) {
      const snap = await call<StoreSnapshot>("takeSnapshot", s.host, { pages: PAGES });
      const saved = snap.products.length ? await saveSnapshot(snap, "observed") : { status: "not_stored" };
      snapshots.push({ host: s.host, observed_at: snap.observed_at, products: snap.products.length, complete: snap.catalogue_complete, failures: snap.failures, stored: saved.status });
      console.log(`snapshot ${s.host}: ${snap.products.length} products, complete=${snap.catalogue_complete}, ${snap.failures.length} failures`);
    }

    // 3. V4 evaluation over a spread of anchors: one per (store, category), round-robin across stores.
    let run: EvalRun | null = null;
    if (!has("skip-eval")) {
      const reg = await storedRegistry();
      const scoped: StoreRegistry = { ...reg, stores: reg.stores.filter((s) => built.registry.stores.some((b) => b.host === s.host)) };
      const perStore: { host: string; handle: string; category: string }[][] = [];
      for (const s of scoped.stores) {
        const byCat = await call<Record<string, { handle: string }[]>>("listAnchors", s.host, { pages: 1, perCategory: 1 });
        perStore.push(Object.entries(byCat).filter(([c]) => c !== "non-product").map(([category, l]) => ({ host: s.host, handle: l[0].handle, category })));
      }
      const anchors: { host: string; handle: string; category: string }[] = [];
      for (let i = 0; anchors.length < ANCHORS && perStore.some((l) => l[i]); i++) for (const l of perStore) if (l[i] && anchors.length < ANCHORS) anchors.push(l[i]);
      const records: EvalRecord[] = [];
      for (const a of anchors) {
        const rec = await call<EvalRecord>("evaluateAnchor", scoped, { host: a.host, handle: a.handle });
        records.push(rec);
        console.log(`anchor ${a.host}/${a.handle} [${a.category}]: ${rec.error ? `error ${rec.error}` : `${rec.metrics.competitors} competitors, ${rec.items.length} items`}`);
      }
      run = { schema: EVAL_SCHEMA, pipeline_version: PIPELINE_VERSION, started_at, split: "evaluation", records };
      const key = arg("run-key", `v4.live-${started_at.slice(0, 10)}`)!;
      const imported = await importEvalRun(key, run, "observed");
      writeFileSync(join(OUT, "eval-run.json"), JSON.stringify(run, null, 1) + "\n");
      writeFileSync(join(OUT, "eval-sheet.json"), JSON.stringify(blindSheet(run), null, 1) + "\n");
      console.log(`evaluation run ${key}: ${imported.status}, ${records.length} anchors`);
    }

    robots = await call<RobotsLog>("robotsSummary");
    const byHost: Record<string, { requests: number; bytes: number; errors: number }> = {};
    for (const l of log) {
      const h = (byHost[new URL(l.url).host] ??= { requests: 0, bytes: 0, errors: 0 });
      h.requests++;
      h.bytes += l.bytes;
      if (l.status >= 400) h.errors++;
    }
    const report = {
      schema: "threadflo.competitor-collection-report/v1",
      evidence_class: "observed",
      started_at,
      finished_at: new Date().toISOString(),
      user_agent: USER_AGENT,
      gap_ms: GAP_MS,
      catalogue_pages: PAGES,
      registry: built.registry,
      excluded: built.excluded,
      robots,
      snapshots,
      evaluation: run ? { anchors: run.records.length, failed: run.records.filter((r) => r.error).length, items: run.records.reduce((n, r) => n + r.items.length, 0), competitors: run.records.reduce((n, r) => n + r.metrics.competitors, 0) } : null,
      requests: { total: log.length, by_host: byHost, non_2xx: log.filter((l) => l.status >= 400).map((l) => ({ url: l.url, status: l.status })) },
    };
    writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 1) + "\n");
    console.log(`requests: ${log.length}; robots skipped: ${robots.skipped.length}; report in ${OUT}/report.json`);
  } finally {
    await browser.close();
    await closeIntelligenceDB();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
