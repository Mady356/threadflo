/**
 * Research foundation benchmark on SYNTHETIC data and a throwaway local PostgreSQL 17 cluster.
 *   npm run research:bench [-- 1000,10000,50000]
 * Writes docs/integrations/research/evidence/benchmark-results.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCluster } from "../security-pg17-harness";

// The benchmark plays both tiers in one process, so it holds a throwaway key pair.
const { generateSealingKeyPair } = await import("../../lib/research/sealing");
const kp = generateSealingKeyPair();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = kp.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = kp.privateKey;
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[k];
const { createResearchPool, migrate } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { enqueueRun, drain } = await import("../../lib/research/engine");
const { requestConnect, beginOAuth, completeOAuth, awaitOperation } = await import("../../lib/research/connections");
const { drainOps } = await import("../../lib/research/operations");
const { computeProfile } = await import("../../lib/research/profile");
const { runComparison } = await import("../../lib/research/compare");
const { StorefrontSim, LedgerSim, simulatorTransport } = await import("../../lib/research/simulators/index");

const sizes = (process.argv[2] ?? "1000,10000,50000").split(",").map(Number);
let peakRss = 0;
const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 50);
const results: any[] = [];
const cluster = await startCluster("research_bench");
if (typeof cluster === "string") { console.error(`BLOCKED: ${cluster}`); process.exit(2); }
// Keep WAL small so the throwaway cluster does not consume disk the measurements do not need.
await cluster.client.query("alter system set max_wal_size = '96MB'");
await cluster.client.query("select pg_reload_conf()");

try {
  for (const n of sizes) {
    const dbName = `bench_${n}`;
    const db = createResearchPool(`postgresql://postgres@127.0.0.1:${cluster.port}/${dbName}`, 10);
    await (await cluster.connect(dbName)).end();
    await migrate(db, { fixtureOnly: true });
    const actor = (await db.query(`insert into research.researchers(external_user_id, display_name) values ('bench','bench') returning id`)).rows[0].id;
    const tenant = (await db.query(`insert into research.tenants(label, consent_reference, consent_recorded_at) values ('Synthetic bench','SYNTHETIC',now()) returning id`)).rows[0].id;
    await db.query(`insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason) values ($1,$2,'{read,import,manage}','bench','bench')`, [actor, tenant]);
    const shop = new StorefrontSim({ orders: n, products: 10, customers: 100 }, 3);
    const books = new LedgerSim({ vouchers: n }, 4);
    const transport = simulatorTransport({ storefront: shop, ledger: books });
    const { state } = await beginOAuth(db, actor, { tenantId: tenant, provider: "synthetic.storefront", redirectUri: "https://bench.local/cb" });
    const viaWorker = async (q: Promise<{ operation: string }>) => { const { operation } = await q; await drainOps({ db, workerId: "bench-ops", transport }); return (await awaitOperation(db, actor, operation, { timeoutMs: 0 })) as any; };
    const sc = (await viaWorker(completeOAuth(db, actor, { state, code: "synthetic-auth-code" }))).connection.id;
    const lc = (await viaWorker(requestConnect(db, actor, { tenantId: tenant, provider: "synthetic.ledger", credentials: { api_key: "synthetic-ledger-key", company_code: "SYNCO" } }))).connection.id;
    const W = { db, workerId: "bench", transport, sleep: async () => undefined, concurrency: 2 };
    const timed = async <T>(fn: () => Promise<T>) => { peakRss = process.memoryUsage().rss; const t = performance.now(); const r = await fn(); return { ms: Math.round(performance.now() - t), peakRssMb: Math.round(peakRss / 1048576), r }; };
    const collect = async (conn: string, dataset: string, mode: any = "full") => { await enqueueRun(db, actor, { connectionId: conn, dataset, mode }); const out = await drain({ ...W, pageSize: dataset === "orders" ? 250 : 100 }); return out; };
    const size = async () => (await db.query(`select sum(pg_total_relation_size(c.oid))::bigint b from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'research' and c.relkind = 'r'`)).rows[0].b;
    const s0 = await size();
    const initial = await timed(() => collect(sc, "orders"));
    const s1 = await size();
    const repeat = await timed(() => collect(sc, "orders"));
    const s2 = await size();
    const changed = Math.max(1, Math.floor(n / 100));
    const ids = [...shop.orders.keys()];
    for (let i = 0; i < changed; i++) shop.touchOrder(ids[i * 97 % ids.length], { financial_status: "refunded", tags: `bench-${i}` });
    const incremental = await timed(() => collect(sc, "orders", "incremental"));
    const ledger = await timed(() => collect(lc, "vouchers"));
    const ds = async (conn: string, key: string) => (await db.query("select id from research.datasets where connection_id = $1 and dataset_key = $2", [conn, key])).rows[0].id;
    const prof = await timed(async () => computeProfile(db, actor, await ds(sc, "orders")));
    const cmp = await timed(async () => runComparison(db, actor, { left: { datasetId: await ds(sc, "orders"), keyPath: "name" }, right: { datasetId: await ds(lc, "vouchers"), keyPath: "reference" }, normalize: ["trim"] }));
    const counts = (await db.query(`select (select count(*) from research.source_records)::int records, (select count(*) from research.record_versions)::int versions, (select count(*) from research.record_observations)::int observations`)).rows[0];
    const row = {
      orders: n, vouchers: n,
      initial_import: { ms: initial.ms, records_per_s: Math.round(n / (initial.ms / 1000)), peak_rss_mb: initial.peakRssMb, storage_growth_mb: +((s1 - s0) / 1048576).toFixed(1) },
      repeat_unchanged_import: { ms: repeat.ms, new_versions: 0, storage_growth_mb: +((s2 - s1) / 1048576).toFixed(1), peak_rss_mb: repeat.peakRssMb },
      incremental_1pct_changed: { changed, ms: incremental.ms, peak_rss_mb: incremental.peakRssMb },
      ledger_page_import: { ms: ledger.ms },
      profile_full: { ms: prof.ms, paths: (prof.r as any).fields.length, peak_rss_mb: prof.peakRssMb },
      comparison: { ms: cmp.ms, counts: (cmp.r as any).summary.counts, peak_rss_mb: cmp.peakRssMb },
      totals: { ...counts, research_schema_mb: +((await size()) / 1048576).toFixed(1) },
    };
    results.push(row);
    console.log(JSON.stringify(row));
    await db.end();
  }
} finally {
  clearInterval(sampler);
  await cluster.stop();
  const dir = join(process.cwd(), "docs/integrations/research/evidence");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "benchmark-results.json"), JSON.stringify({ ran_at: new Date().toISOString(), node: process.version, machine: `${process.platform}/${process.arch}`, postgres: "17 local throwaway, default settings", synthetic: true, note: "single process: simulator + worker + profiler share one Node heap", results }, null, 2) + "\n");
}
