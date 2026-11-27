/**
 * Durable research worker: imports and connection operations. Independent of any browser tab.
 *   RESEARCH_WORKER_DATABASE_URL=<research_collector login> RESEARCH_CREDENTIAL_PRIVATE_KEYS=… npm run research:worker [-- --once]
 * The only process that holds private key material. Refuses to start unless its login is research_worker-capable,
 * not a superuser or owner, and its keys are readable. Logs key ids, never keys or credentials.
 */
const { createResearchPool, verifyStore, assertLoginRole } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { drain } = await import("../../lib/research/engine");
const { drainOps } = await import("../../lib/research/operations");
const { pinnedHttpsTransport } = await import("../../lib/research/http");
const { workerKeys, keyIdOf, parsePublicKey } = await import("../../lib/research/sealing");
const { liveStatus } = await import("../../lib/research/gate");
const { WorkerConnectorRegistry } = await import("../../lib/research/local-connectors");

if (process.env.RESEARCH_FIXTURE_TESTING) throw new Error("RESEARCH_FIXTURE_TESTING is for test harnesses only; the worker refuses to start with it");
const once = process.argv.includes("--once");
const concurrency = Math.min(8, Number(process.env.RESEARCH_WORKER_CONCURRENCY || 2));
const db = createResearchPool(process.env.RESEARCH_WORKER_DATABASE_URL);
await verifyStore(db);
await assertLoginRole(db, "worker");
const keys = workerKeys();
const connectors = new WorkerConnectorRegistry();
if (liveStatus().live && process.env.RESEARCH_TALLY_BRIDGE_ORIGIN) {
  const { createAuthorizedTallyConnector } = await import("../../lib/research/hosts/tally-bridge-http");
  connectors.register("tally.bridge", createAuthorizedTallyConnector);
}
if (process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY && keyIdOf(parsePublicKey(process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY)) !== keys.current)
  throw new Error("RESEARCH_CREDENTIAL_PUBLIC_KEY does not match the worker's current private key; the web tier would seal to the wrong key");
console.log(`[research-worker] sealing key ${keys.current} (${keys.keys.size - 1} retained for rotation); live research: ${liveStatus().reason}`);

let transport = pinnedHttpsTransport;
if (process.env.RESEARCH_SIMULATORS === "1" && process.env.NODE_ENV !== "production") {
  const { StorefrontSim, LedgerSim, simulatorTransport, applyDevFaults } = await import("../../lib/research/simulators/index");
  const storefront = new StorefrontSim(), ledger = new LedgerSim();
  const inner = simulatorTransport({ storefront, ledger });
  transport = async (req, limits) => { storefront.codes.add("synthetic-auth-code"); applyDevFaults(storefront, ledger); return inner(req, limits); };
  console.log("[research-worker] SYNTHETIC simulators active (development only)");
}
const ac = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { console.log("[research-worker] stopping; leased work resumes after lease expiry"); ac.abort(); });
let lastRetention = 0;
while (!ac.signal.aborted) {
  for (const r of await drainOps({ db, workerId: `ops-${process.pid}`, transport, keys, localConnector: connectors.resolver(db) })) console.log(`[research-worker] operation ${r.opId} (${r.kind}) → ${r.status}`);
  const results = await drain({ db, workerId: `worker-${process.pid}`, transport, concurrency, signal: ac.signal, leaseSeconds: 60, keys, localConnector: connectors.resolver(db) });
  for (const r of results) console.log(`[research-worker] run ${r.runId} → ${r.status}`);
  if (Date.now() - lastRetention > 3_600_000) {
    lastRetention = Date.now();
    const c = await db.connect();
    try { await c.query("begin"); await c.query("set local role research_worker"); const n = (await c.query("select research.apply_retention() as n")).rows[0].n; await c.query("commit"); if (n) console.log(`[research-worker] retention purged ${n} tenant(s)`); }
    catch (e) { await c.query("rollback"); console.error("[research-worker] retention failed", (e as Error).message); } finally { c.release(); }
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, 1000));
}
await db.end();
