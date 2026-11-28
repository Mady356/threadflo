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

if (process.env.RESEARCH_FIXTURE_TESTING) throw new Error("RESEARCH_FIXTURE_TESTING is for test harnesses only; the worker refuses to start with it");
const fixtureWorker = localSimulatorMode();
const once = process.argv.includes("--once");
const concurrency = Math.min(8, Number(process.env.RESEARCH_WORKER_CONCURRENCY || 1));
const db = createResearchPool(process.env.RESEARCH_WORKER_DATABASE_URL);
await verifyStore(db);
await assertLoginRole(db, "worker");
const keys = workerKeys();
if (process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY && keyIdOf(parsePublicKey(process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY)) !== keys.current)
  throw new Error("RESEARCH_CREDENTIAL_PUBLIC_KEY does not match the worker's current private key; the web tier would seal to the wrong key");
console.log(`[research-worker] sealing key ${keys.current} (${keys.keys.size - 1} retained for rotation); live research: ${liveStatus().reason}`);

let transport = pinnedHttpsTransport;
const { WorkerConnectorRegistry } = await import("../../lib/research/local-connectors");
let connectors = new WorkerConnectorRegistry();
if (process.env.RESEARCH_SIMULATORS === "1") {
  if (!fixtureWorker) throw new Error("Synthetic fixtures require non-hosted development with a loopback research database");
  const { acquireFixtureWorkerLock } = await import("../../lib/research/simulators/worker-lock");
  const { join } = await import("node:path");
  const releaseFixtureLock = acquireFixtureWorkerLock(process.env.RESEARCH_FIXTURE_STATE_FILE ?? join(process.cwd(), ".research-dev", "fixture-state.json"));
  process.once("exit", releaseFixtureLock);
  const { createDevelopmentFixtures } = await import("../../lib/research/simulators/development");
  const fixtures = createDevelopmentFixtures();
  transport = fixtures.transport;
  connectors = fixtures.connectors;
  console.log(`[research-worker] SYNTHETIC fixture registrations: ${fixtures.registry.registrations().map((r) => r.provider).filter((v, i, a) => a.indexOf(v) === i).join(", ")}; no network fallback`);
} else if (liveStatus().live && process.env.RESEARCH_TALLY_BRIDGE_ORIGIN) {
  const { createAuthorizedTallyConnector } = await import("../../lib/research/hosts/tally-bridge-http");
  const { issueTallyInvocation } = await import("../../lib/research/hosts/tally-bridge-authority");
  const { AuthorizationRequired } = await import("../../lib/research/contract");
  connectors.register("tally.bridge", ({ operationalBusinessId, credentials, intent }) => {
    if (!intent) throw new AuthorizationRequired("A durable leased Bridge intent is required");
    return createAuthorizedTallyConnector({ operationalBusinessId, credentials,
      issueProof: (origin, request) => issueTallyInvocation(db, intent, origin, request) });
  });
}

const localConnector = connectors.resolver(db);
const onPage = fixtureWorker ? async ({ seq }: { seq: number }) => {
  // Local synthetic fault control only. This runs after the page+checkpoint transaction commits.
  try {
    const { readFileSync } = await import("node:fs");
    const faults = JSON.parse(readFileSync(process.env.RESEARCH_DEV_FAULTS_FILE ?? "", "utf8"));
    const interruptAt = Number(faults.scenario?.interruptAfterPages ?? 0);
    if (faults.scenario?.interruptAfterCheckpoint === true || (Number.isSafeInteger(interruptAt) && interruptAt > 0 && seq === interruptAt))
      throw new CheckpointInterrupted("Synthetic interruption after a durable checkpoint");
  } catch (error) { if (error instanceof CheckpointInterrupted) throw error; }
} : undefined;
const ac = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { console.log("[research-worker] stopping; leased work resumes after lease expiry"); ac.abort(); });
let lastRetention = 0;
while (!ac.signal.aborted) {
  for (const r of await drainOps({ db, workerId: `ops-${process.pid}`, transport, keys, localConnector })) console.log(`[research-worker] operation ${r.opId} (${r.kind}) → ${r.status}`);
  const results = await drain({ db, workerId: `worker-${process.pid}`, transport, localConnector, onPage, concurrency, signal: ac.signal, leaseSeconds: 60, keys });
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
