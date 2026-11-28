/**
 * Durable research worker: imports and connection operations. Independent of any browser tab.
 *   RESEARCH_WORKER_DATABASE_URL=<research_collector login> RESEARCH_CREDENTIAL_PRIVATE_KEYS=… npm run research:worker [-- --once]
 * The only process that holds private key material. Refuses to start unless its login is research_worker-capable,
 * not a superuser or owner, and its keys are readable. Logs key ids, never keys or credentials.
 */
const { createResearchPool, verifyStore, assertLoginRole } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { drain, CheckpointInterrupted } = await import("../../lib/research/engine");
const { drainOps } = await import("../../lib/research/operations");
const { pinnedHttpsTransport } = await import("../../lib/research/http");
const { workerKeys, keyIdOf, parsePublicKey } = await import("../../lib/research/sealing");
const { localSimulatorMode, liveStatus } = await import("../../lib/research/gate");
const { WorkerConnectorRegistry } = await import("../../lib/research/local-connectors");

if (process.env.RESEARCH_FIXTURE_TESTING) throw new Error("RESEARCH_FIXTURE_TESTING is for test harnesses only; the worker refuses to start with it");
const once = process.argv.includes("--once");
const concurrency = Math.min(8, Number(process.env.RESEARCH_WORKER_CONCURRENCY || 1));
const db = createResearchPool(process.env.RESEARCH_WORKER_DATABASE_URL);
await verifyStore(db);
await assertLoginRole(db, "worker");
const keys = workerKeys();
// Production Tally remains unregistered until its Bridge transport has an independent verifier.
// An inherited origin/token must not silently activate the older production channel.
let connectors = new WorkerConnectorRegistry();
if (process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY && keyIdOf(parsePublicKey(process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY)) !== keys.current)
  throw new Error("RESEARCH_CREDENTIAL_PUBLIC_KEY does not match the worker's current private key; the web tier would seal to the wrong key");
console.log(`[research-worker] sealing key ${keys.current} (${keys.keys.size - 1} retained for rotation); live research: ${liveStatus().reason}`);

let transport = pinnedHttpsTransport;
if (process.env.RESEARCH_SIMULATORS === "1") {
  if (!localSimulatorMode()) throw new Error("Synthetic fixtures require isolated loopback development");
  const { acquireFixtureWorkerLock } = await import("../../lib/research/simulators/worker-lock");
  const { join } = await import("node:path");
  const release = acquireFixtureWorkerLock(process.env.RESEARCH_FIXTURE_STATE_FILE ?? join(process.cwd(), ".research-dev", "fixture-state.json"));
  process.once("exit", release);
  const { createAccountingFixtures } = await import("../../lib/research/simulators/accounting");
  const fixtures = createAccountingFixtures();
  transport = fixtures.transport; connectors = fixtures.connectors;
  console.log(`[research-worker] SYNTHETIC original + Tally/Zoho fixtures active (${fixtures.registry.registrations().length} exact hosts); no network fallback`);
}
const localConnector = connectors.resolver(db);
const onPage = localSimulatorMode() ? async ({ seq }: { seq: number }) => {
  const { readFileSync } = await import("node:fs");
  let interruptAt = 0;
  try { interruptAt = Number(JSON.parse(readFileSync(process.env.RESEARCH_DEV_FAULTS_FILE ?? "", "utf8")).scenario?.interruptAfterPages ?? 0); } catch { /* Optional local control. */ }
  if (Number.isSafeInteger(interruptAt) && interruptAt > 0 && seq === interruptAt) throw new CheckpointInterrupted("SYNTHETIC host interruption after an atomic checkpoint");
} : undefined;
const ac = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { console.log("[research-worker] stopping; leased work resumes after lease expiry"); ac.abort(); });
let lastRetention = 0;
while (!ac.signal.aborted) {
  for (const r of await drainOps({ db, workerId: `ops-${process.pid}`, transport, keys, localConnector })) console.log(`[research-worker] operation ${r.opId} (${r.kind}) → ${r.status}`);
  const results = await drain({ db, workerId: `worker-${process.pid}`, transport, localConnector, concurrency, onPage, pageSize: localSimulatorMode() ? 50 : undefined, signal: ac.signal, leaseSeconds: 60, keys });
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
