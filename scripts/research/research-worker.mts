/**
 * Durable research worker: imports and connection operations. Independent of any browser tab.
 *   RESEARCH_WORKER_DATABASE_URL=<research_collector login> RESEARCH_CREDENTIAL_PRIVATE_KEYS=… npm run research:worker [-- --once | --session --max-seconds=900 --idle-seconds=15]
 * The only process that holds private key material. Refuses to start unless its login is research_worker-capable,
 * not a superuser or owner, and its keys are readable. Logs key ids, never keys or credentials.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values: flags } = parseArgs({ options: {
  once: { type: "boolean" }, session: { type: "boolean" },
  "max-seconds": { type: "string" }, "idle-seconds": { type: "string" }, help: { type: "boolean" },
} });
if (flags.help) {
  console.log("npm run research:worker -- [--once | --session --max-seconds=900 --idle-seconds=15]");
  process.exit(0);
}
if (flags.once && flags.session || !flags.session && (flags["max-seconds"] || flags["idle-seconds"]))
  throw new Error("Use either --once or --session. Set time budgets only with --session.");
function seconds(name: string, value: string, min: number, max: number) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(number) || number < min || number > max)
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  return number;
}
const maxMs = flags.session ? 1_000 * seconds("max-seconds", flags["max-seconds"] ?? "900", 1, 14_400) : Infinity;
const idleMs = 1_000 * seconds("idle-seconds", flags["idle-seconds"] ?? "15", 0, 300);
const concurrency = seconds("RESEARCH_WORKER_CONCURRENCY", process.env.RESEARCH_WORKER_CONCURRENCY || "1", 1, 8);

const { createResearchPool, verifyStore, assertLoginRole } = await import("../../lib/research/db");
await import("../../lib/research/adapters/index");
const { drain, CheckpointInterrupted } = await import("../../lib/research/engine");
const { enqueueDueSchedules } = await import("../../lib/research/scheduler");
const { drainOps } = await import("../../lib/research/operations");
const { pinnedHttpsTransport } = await import("../../lib/research/http");
const { workerKeys, keyIdOf, parsePublicKey } = await import("../../lib/research/sealing");
const { localSimulatorMode, liveStatus } = await import("../../lib/research/gate");

if (process.env.RESEARCH_FIXTURE_TESTING) throw new Error("RESEARCH_FIXTURE_TESTING is for test harnesses only; the worker refuses to start with it");
const fixtureWorker = localSimulatorMode();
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
const sessionId = randomUUID();
let exitReason = flags.once ? "once" : "idle";
let hardStop: ReturnType<typeof setTimeout> | undefined;
function stop(reason: string) {
  if (ac.signal.aborted) return;
  exitReason = reason;
  ac.abort();
  console.log(`[research-worker] stopping (${reason}); settling the current work`);
  hardStop = setTimeout(() => {
    console.error("[research-worker] shutdown grace expired; outstanding leases can be recovered");
    process.exit(1);
  }, 45_000);
}
const onInterrupt = () => stop("SIGINT");
const onTerminate = () => stop("SIGTERM");
process.on("SIGINT", onInterrupt);
process.on("SIGTERM", onTerminate);
const deadline = flags.session ? setTimeout(() => stop("session budget"), maxMs) : undefined;
let heartbeat: Promise<unknown> | undefined;
let pulse: ReturnType<typeof setInterval> | undefined;
const setReady = (ready: boolean) => db.query("select research.collector_heartbeat($1,$2)", [sessionId, ready]);

let lastRetention = 0;
let idleSince: number | undefined;
let nextDue: Date | null = null;
try {
  await setReady(true);
  pulse = setInterval(() => {
    heartbeat ??= setReady(true).catch(() => console.error("[research-worker] could not update availability")).finally(() => { heartbeat = undefined; });
  }, 3_000);

  while (!ac.signal.aborted) {
    const scheduled = await enqueueDueSchedules(db);
    if (scheduled) console.log(`[research-worker] scheduled ${scheduled} run(s)`);
    const ops = await drainOps({ db, workerId: `ops-${sessionId}`, transport, keys, localConnector, signal: ac.signal });
    for (const r of ops) console.log(`[research-worker] operation ${r.opId} (${r.kind}) → ${r.status}`);
    const runs = await drain({ db, workerId: `worker-${sessionId}`, transport, localConnector, onPage, concurrency, signal: ac.signal, releaseOnStop: true, leaseSeconds: 60, keys });
    for (const r of runs) console.log(`[research-worker] run ${r.runId} → ${r.status}`);
    if (!ac.signal.aborted && Date.now() - lastRetention > 3_600_000) {
      lastRetention = Date.now();
      try {
        const { rows } = await db.query("select research.apply_retention() as n");
        if (rows[0].n) console.log(`[research-worker] retention purged ${rows[0].n} tenant(s)`);
      } catch { console.error("[research-worker] retention failed"); }
    }
    if (ac.signal.aborted) break;

    if (flags.session || flags.once) {
      const { rows: [schedule] } = await db.query("select research.collector_next_due() as due, statement_timestamp() as observed_at");
      nextDue = schedule.due;
      if (flags.once) break;
      const now = performance.now();
      if (ops.length || runs.length || idleSince === undefined) idleSince = now;
      const idleRemaining = idleMs - (now - idleSince);
      if (idleRemaining <= 0) break;
      const delay = nextDue ? Math.max(100, nextDue.getTime() - schedule.observed_at.getTime()) : 1_000;
      await wait(Math.min(delay, 1_000, idleRemaining), undefined, { signal: ac.signal }).catch(error => {
        if (!ac.signal.aborted) throw error;
      });
    } else {
      await wait(1_000, undefined, { signal: ac.signal }).catch(error => {
        if (!ac.signal.aborted) throw error;
      });
    }
  }
} finally {
  clearInterval(pulse);
  clearTimeout(deadline);
  try {
    await heartbeat;
    await setReady(false);
  } finally {
    await db.end();
    clearTimeout(hardStop);
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
  }
}
console.log(`[research-worker] exited (${exitReason})${nextDue ? `; next durable wake ${nextDue.toISOString()}` : ""}`);
