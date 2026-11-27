/**
 * Durable research collection worker. Independent of any browser tab.
 *   RESEARCH_DATABASE_URL=… RESEARCH_CREDENTIAL_KEY=… npm run research:worker [-- --once]
 * Runs bounded concurrent claims, recovers expired leases, applies tenant retention.
 */
const { researchPool } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { drain } = await import("../../lib/research/engine");
const { pinnedHttpsTransport } = await import("../../lib/research/http");

const once = process.argv.includes("--once");
const concurrency = Math.min(8, Number(process.env.RESEARCH_WORKER_CONCURRENCY || 2));
const db = await researchPool();
let transport = pinnedHttpsTransport;
if (process.env.RESEARCH_SIMULATORS === "1" && process.env.NODE_ENV !== "production") {
  const { StorefrontSim, LedgerSim, simulatorTransport, applyDevFaults } = await import("../../lib/research/simulators/index");
  const storefront = new StorefrontSim(), ledger = new LedgerSim();
  const inner = simulatorTransport({ storefront, ledger });
  transport = async (req, limits) => { applyDevFaults(storefront, ledger); return inner(req, limits); };
  console.log("[research-worker] SYNTHETIC simulators active (development only)");
}
const ac = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { console.log("[research-worker] stopping; leased runs resume after lease expiry"); ac.abort(); });
let lastRetention = 0;
while (!ac.signal.aborted) {
  const results = await drain({ db, workerId: `worker-${process.pid}`, transport, concurrency, signal: ac.signal, leaseSeconds: 60 });
  for (const r of results) console.log(`[research-worker] run ${r.runId} → ${r.status}`);
  if (Date.now() - lastRetention > 3_600_000) {
    lastRetention = Date.now();
    const c = await db.connect();
    try { await c.query("begin"); await c.query("set local role research_worker"); const n = (await c.query("select research.apply_retention() as n")).rows[0].n; await c.query("commit"); if (n) console.log(`[research-worker] retention purged ${n} tenant(s)`); }
    catch (e) { await c.query("rollback"); console.error("[research-worker] retention failed", (e as Error).message); } finally { c.release(); }
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, 2000));
}
await db.end();
