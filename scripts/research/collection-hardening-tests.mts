/** Shared collection/security regressions. Synthetic data, disposable PostgreSQL, actual web/worker roles. */
import assert from "node:assert/strict";
import { startCluster } from "../security-pg17-harness";
import type { Transport } from "../../lib/research/http";
const { createGuardedHttp, textBytes } = await import("../../lib/research/http");
import type { ResearchAdapter } from "../../lib/research/contract";
const { MutationBlocked, RateLimited, RESEARCH_CONTRACT_VERSION } = await import("../../lib/research/contract");
const { maskPayload } = await import("../../lib/research/sensitive");
const { generateSealingKeyPair } = await import("../../lib/research/sealing");

const keys = generateSealingKeyPair();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = keys.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = keys.privateKey;
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[k];
const { createResearchPool, migrate, assertLoginRole } = await import("../../lib/research/db");
const { registerAdapter } = await import("../../lib/research/registry");
const { requestConnect, operationStatus, disconnect } = await import("../../lib/research/connections");
const { drainOps } = await import("../../lib/research/operations");
const { enqueueRun, workOnce, retryRun, CheckpointInterrupted } = await import("../../lib/research/engine");
const { computeProfile } = await import("../../lib/research/profile");
const { runComparison } = await import("../../lib/research/compare");
const { recordDetail, comparisonDetail } = await import("../../lib/research/service");

let fault: "none" | "changed" | "hours" | "invalid_delay" = "none";
let secondPageCalls = 0;
const nativeId = "4111111111111111";
const adapter: ResearchAdapter = {
  manifest: {
    id: "synthetic.collection-hardening", displayName: "SYNTHETIC collection hardening", adapterVersion: "1", contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: true, kind: "api", auth: { method: "api_key", requiredPermissions: [], readOnlyCredentials: "yes", credentialFields: ["api_key"] },
    endpoints: [{ host: "collection.fixture.test", method: "GET", path: "/events" }],
    rateLimit: { requestsPerSecond: 1000, maxRetries: 1, baseBackoffMs: 1 },
    capabilities: { oauth: false, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: ["events", "related"].map((key) => ({ key, label: key, objectTypes: ["event"], identity: { field: "invoice_id", semantics: "Synthetic provider invoice id", scope: "account" }, pagination: { kind: "cursor", maxPageSize: 1, reportsTotal: true }, history: { available: true, note: "Synthetic history" }, incremental: { supported: false, note: "Synthetic full scans" }, deletion: { semantics: "unknown", note: "No deletion claims" }, listCompleteness: "detail", consistency: "none" })),
    sensitivePaths: [], identifierSemantics: [{ path: "invoice_id", kind: "provider_id", pattern: "^[0-9]{16}$" }], limitations: ["Synthetic tests only"],
  },
  validate: async () => ({ externalAccountId: "SYNTHETIC-HARDENING-ACCOUNT", displayName: "SYNTHETIC hardening merchant", grantedPermissions: [] }),
  fetchPage: async (_ctx, request) => {
    if (request.cursor !== null) {
      secondPageCalls++;
      if (fault === "hours") throw new RateLimited(2 * 60 * 60_000);
      if (fault === "invalid_delay") throw new RateLimited(Number.NaN);
    }
    const n = request.cursor === null ? 0 : 1;
    return { records: [{ objectType: "event", externalId: `event-${n}`, completeness: "detail", payload: { invoice_id: n === 0 ? nativeId : "5111111111111118", unrelated_id: nativeId, card_number: nativeId, amount: "100.00" } }], nextCursor: n === 0 ? 1 : null, expectedTotal: 2,
      ...(n === 1 && fault === "changed" ? { sourceChanged: { reason: "SYNTHETIC before/after fingerprint mismatch" } } : {}) };
  },
};
registerAdapter(adapter);
let count = 0;
const check = async (name: string, fn: () => Promise<void> | void) => { await fn(); count++; console.log(`PASS CH${String(count).padStart(2, "0")} ${name}`); };

await check("Endpoint matching selects exactly one query-compatible policy and rejects ambiguous/undeclared requests", async () => {
  const endpoints = [{ host: "collection.fixture.test", method: "GET" as const, path: "/records", query: ["page"] }, { host: "collection.fixture.test", method: "GET" as const, path: "/records", query: ["cursor"] }];
  let contacts = 0;
  const transport: Transport = async () => { contacts++; return { status: 200, headers: {}, bytes: textBytes("{}") }; };
  for (const rules of [endpoints, [...endpoints].reverse()]) {
    const http = createGuardedHttp({ ...adapter.manifest, endpoints: rules }, transport);
    await http({ url: "https://collection.fixture.test/records?page=1" });
    await http({ url: "https://collection.fixture.test/records?cursor=next" });
    for (const query of ["", "?page=1&cursor=next", "?page=1&page=2", "?secret=anything"])
      await assert.rejects(http({ url: `https://collection.fixture.test/records${query}` }), MutationBlocked);
  }
  assert.equal(contacts, 4, "rejected requests never reach a transport");
});

await check("Only validated exact declared provider IDs bypass numeric heuristics; sensitive names and other IDs stay masked", () => {
  const ids = [...adapter.manifest.identifierSemantics!, { path: "lines[].invoice_id", kind: "provider_id" as const, pattern: "^[0-9]{16}$" }, { path: "card_number", kind: "provider_id" as const, pattern: "^[0-9]{16}$" }];
  const result = maskPayload({ invoice_id: nativeId, unrelated_id: nativeId, card_number: nativeId, email: "synthetic@example.test", lines: [{ invoice_id: nativeId }] }, [], "", ids) as any;
  assert.equal(result.invoice_id, nativeId);
  assert.equal(result.lines[0].invoice_id, nativeId);
  assert.match(result.unrelated_id, /masked/);
  assert.match(result.card_number, /masked/);
  assert.match(result.email, /masked/);
  assert.match((maskPayload({ invoice_id: nativeId }, ["invoice_id"], "", ids) as any).invoice_id, /masked/);
  assert.match((maskPayload({ invoice_id: "411111111111111" }, [], "", ids) as any).invoice_id, /masked/, "invalid identifier shape remains masked");
});

const cluster = await startCluster("research_collection_hardening");
if (typeof cluster === "string") throw new Error(`BLOCKED: ${cluster}`);
const url = (login: string) => `postgresql://${login}@127.0.0.1:${cluster.port}/research_collection_hardening`;
const owner = createResearchPool(url("postgres"));
const web = createResearchPool(url("research_web"));
const worker = createResearchPool(url("research_collector"));
const one = async (sql: string, params: unknown[] = []) => (await owner.query(sql, params)).rows[0];
try {
  await migrate(owner, { fixtureOnly: true });
  await assertLoginRole(web, "web");
  await assertLoginRole(worker, "worker");
  const actor = (await one("insert into research.researchers(external_user_id,display_name) values ('synthetic-hardening','SYNTHETIC hardening researcher') returning id")).id;
  const tenant = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC hardening merchant','SYNTHETIC-TEST-ONLY',now()) returning id")).id;
  await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'test','Synthetic hardening')", [actor, tenant, ["read", "import", "manage", "export"]]);
  const queued = await requestConnect(web, actor, { tenantId: tenant, provider: adapter.manifest.id, credentials: { api_key: "SYNTHETIC-NOT-A-SECRET" } });
  await drainOps({ db: worker, workerId: "collection-hardening-ops" });
  const operation = await operationStatus(web, actor, queued.operation);
  assert.equal(operation.status, "succeeded", JSON.stringify({error:operation.error,code:operation.error_code}));
  const connectionId = (operation.result as any).connection.id;
  const sleeps: number[] = [];
  const W = { db: worker, workerId: "collection-hardening", sleep: async (ms: number) => { assert.ok(ms <= 1000, "worker must not sleep for a deferred delay"); sleeps.push(ms); } };
  const queue = async (dataset = "events") => (await enqueueRun(web, actor, { connectionId, dataset, mode: "full" })).run;
  const row = (id: string) => one("select * from research.import_runs where id=$1", [id]);
  let complete: any;
  await check("Source-change result marks the scan incomplete and preserves previous complete evidence", async () => {
    complete = await queue();
    await workOnce(W);
    assert.equal((await row(complete.id)).status, "completed");
    fault = "changed";
    const changed = await queue();
    await workOnce(W);
    const result = await row(changed.id);
    assert.equal(result.status, "partially_completed");
    assert.ok(result.issues.some((issue: any) => issue.code === "source_changed_during_scan" && issue.gap));
    assert.ok(!result.issues.some((issue: any) => issue.code === "unexpected_termination"), "source inconsistency is not pagination");
    assert.equal((await one("select last_complete_run_id from research.datasets where id=$1", [changed.dataset_id])).last_complete_run_id, complete.id);
    fault = "none";
  });
  await check("Hours-long retry releases its lease, preserves its checkpoint, and resumes the failed page exactly once", async () => {
    fault = "hours";
    secondPageCalls = 0;
    const run = await queue();
    const result = await workOnce(W);
    assert.equal(result?.status, "queued");
    const deferred = await row(run.id);
    assert.equal(deferred.pages, 1);
    assert.equal(deferred.lease_token, null);
    assert.equal(deferred.lease_expires_at, null);
    assert.ok(new Date(deferred.next_attempt_at).getTime() - Date.now() > 119 * 60_000);
    assert.ok(deferred.issues.some((issue: any) => issue.code === "provider_retry_deferred" && issue.retryAttempt === 1 && issue.pageSeq === 1));
    assert.equal(await workOnce(W), null, "deferred work is not immediately reclaimed");
    assert.equal(secondPageCalls, 1);
    assert.equal(sleeps.length, 0, "hours-long rate limit never blocks a worker thread");
    fault = "none";
    await owner.query("update research.import_runs set next_attempt_at=now() where id=$1", [run.id]);
    assert.equal((await workOnce(W))?.status, "completed");
    assert.equal(secondPageCalls, 2);
    assert.equal((await row(run.id)).pages, 2);
    assert.deepEqual((await owner.query("select seq from research.import_checkpoints where run_id=$1 order by seq", [run.id])).rows.map((x) => x.seq), [1, 2]);
    assert.equal((await row(run.id)).versions_created, 0, "retry does not invent duplicate source versions");
  });
  await check("Deferred retry budget survives lease release and does not reset with another worker claim", async () => {
    fault = "hours";
    secondPageCalls = 0;
    const run = await queue();
    assert.equal((await workOnce(W))?.status, "queued");
    await owner.query("update research.import_runs set next_attempt_at=now() where id=$1", [run.id]);
    assert.equal((await workOnce(W))?.status, "interrupted");
    assert.equal(secondPageCalls, 2);
    assert.equal((await row(run.id)).pages, 1);
    assert.ok((await row(run.id)).issues.some((issue: any) => issue.code === "rate_limit_exhausted"));
    fault = "none";
  });
  await check("Invalid retry delays fail closed without sleeping or scheduling unbounded work", async () => {
    fault = "invalid_delay";
    const run = await queue();
    assert.equal((await workOnce(W))?.status, "failed");
    assert.ok((await row(run.id)).issues.some((issue: any) => issue.code === "invalid_response"));
    fault = "none";
  });
  await check("Explorer records, profiles and comparisons retain declared IDs while masking genuine card-looking values", async () => {
    const record = await one("select id from research.source_records where dataset_id=$1 and external_id='event-0'", [complete.dataset_id]);
    const detail = await recordDetail(web, actor, record.id);
    const payload = detail.versions[0].payload as any;
    assert.equal(payload.invoice_id, nativeId);
    assert.match(payload.unrelated_id, /masked/);
    assert.match(payload.card_number, /masked/);
    await computeProfile(web, actor, complete.dataset_id);
    const profile = await one("select paths from research.field_profiles where dataset_id=$1 order by created_at desc limit 1", [complete.dataset_id]);
    const fields = profile.paths.fields;
    assert.equal(fields.find((field: any) => field.path === "invoice_id").sensitive, false);
    assert.equal(fields.find((field: any) => field.path === "unrelated_id").sensitive, true);
    const related = await queue("related");
    assert.equal((await workOnce(W))?.status, "completed");
    const comparison = await runComparison(web, actor, { left: { datasetId: complete.dataset_id, keyPath: "invoice_id" }, right: { datasetId: related.dataset_id, keyPath: "invoice_id" }, normalize: [] });
    const result = await comparisonDetail(web, actor, comparison.id, {});
    assert.ok(result.rows.some((x: any) => x.match_key === nativeId), "validated provider id survives comparison redaction");
    const secretComparison = await runComparison(web, actor, { left: { datasetId: complete.dataset_id, keyPath: "unrelated_id" }, right: { datasetId: related.dataset_id, keyPath: "unrelated_id" }, normalize: [] });
    const withheld = await comparisonDetail(web, actor, secretComparison.id, {});
    assert.ok(withheld.rows.every((x: any) => /masked/.test(x.match_key)), "undeclared numeric identifiers remain masked");
    assert.ok(withheld.rows.every((x: any) => x.category.endsWith("_missing_key")), "hidden values cannot create false matches");
  });
  await check("Host interruption releases its lease after an atomic checkpoint and resumes without duplicate content versions", async () => {
    const prior = await one("select last_complete_run_id from research.datasets where id=$1", [complete.dataset_id]);
    const versionCount = await one("select count(*)::int n from research.record_versions v join research.source_records r on r.id=v.record_id where r.dataset_id=$1", [complete.dataset_id]);
    const run = await queue();
    assert.equal((await workOnce({ ...W, onPage: ({ seq }) => { if (seq === 1) throw new CheckpointInterrupted("SYNTHETIC checkpoint interruption"); } }))?.status, "interrupted");
    const interrupted = await row(run.id);
    assert.equal(interrupted.pages, 1);
    assert.equal(interrupted.lease_token, null);
    assert.equal(interrupted.lease_expires_at, null);
    assert.ok(interrupted.issues.some((issue: any) => issue.code === "collection_interrupted"));
    assert.equal((await one("select last_complete_run_id from research.datasets where id=$1", [run.dataset_id])).last_complete_run_id, prior.last_complete_run_id);
    assert.deepEqual((await owner.query("select seq,cursor_out from research.import_checkpoints where run_id=$1", [run.id])).rows, [{ seq: 1, cursor_out: 1 }]);
    secondPageCalls = 0;
    await retryRun(web, actor, run.id);
    assert.equal((await workOnce(W))?.status, "completed");
    assert.equal(secondPageCalls, 1, "resume reads the uncommitted page once");
    assert.equal((await row(run.id)).pages, 2);
    assert.equal((await row(run.id)).versions_created, 0);
    assert.deepEqual((await owner.query("select seq from research.import_checkpoints where run_id=$1 order by seq", [run.id])).rows.map((x) => x.seq), [1, 2]);
    assert.equal((await one("select count(*)::int n from research.record_versions v join research.source_records r on r.id=v.record_id where r.dataset_id=$1", [complete.dataset_id])).n, versionCount.n);
  });
  await check("Disconnect between nested requests in one page prevents the next provider contact", async () => {
    const nested: ResearchAdapter = { ...adapter, manifest: { ...adapter.manifest, id: "synthetic.collection-fence" }, fetchPage: async (ctx) => {
      await ctx.http({ url: "https://collection.fixture.test/events" });
      await ctx.http({ url: "https://collection.fixture.test/events" });
      return { records: [], nextCursor: null, expectedTotal: 0 };
    } };
    registerAdapter(nested);
    const pending = await requestConnect(web, actor, { tenantId: tenant, provider: nested.manifest.id, credentials: { api_key: "SYNTHETIC-NOT-A-SECRET" } });
    await drainOps({ db: worker, workerId: "collection-nested-ops" });
    const connected = await operationStatus(web, actor, pending.operation);
    assert.equal(connected.status, "succeeded");
    const connId = (connected.result as any).connection.id;
    const run = (await enqueueRun(web, actor, { connectionId: connId, dataset: "events", mode: "full" })).run;
    let contacts = 0;
    await workOnce({ ...W, transport: async () => {
      contacts++;
      await disconnect(web, actor, connId);
      return { status: 200, headers: {}, bytes: textBytes("{}") };
    } });
    assert.equal(contacts, 1, "second nested request never reached the fixture transport");
    assert.equal((await row(run.id)).status, "cancelled");
    assert.equal((await row(run.id)).pages, 0);
  });
  await check("Terminal checkpoint recovery preserves high-water tokens and commits incomplete-pagination warnings before interruption", async () => {
    let terminalCalls = 0, terminalToken = "HW-BASE", terminalGap = false;
    const terminal: ResearchAdapter = { ...adapter, manifest: { ...adapter.manifest, id: "synthetic.collection-terminal", datasets: [{ ...adapter.manifest.datasets[0], key: "terminal", pagination: { kind: "cursor", maxPageSize: 1, reportsTotal: false }, incremental: { supported: true, kind: "change_cursor", deletions: "not_exposed", note: "Synthetic high-water recovery" } }] },
      fetchPage: async () => { terminalCalls++; return { records: [{ objectType: "event", externalId: "terminal-event", completeness: "detail", payload: { invoice_id: nativeId } }], nextCursor: null, syncToken: terminalToken,
        ...(terminalGap ? { hasMore: true, page: { number: 1, totalPages: 3 } } : {}) }; } };
    registerAdapter(terminal);
    const pending = await requestConnect(web, actor, { tenantId: tenant, provider: terminal.manifest.id, credentials: { api_key: "SYNTHETIC-NOT-A-SECRET" } });
    await drainOps({ db: worker, workerId: "terminal-checkpoint-ops" });
    const connected = await operationStatus(web, actor, pending.operation);
    assert.equal(connected.status, "succeeded");
    const connId = (connected.result as any).connection.id;
    const terminalQueue = async () => (await enqueueRun(web, actor, { connectionId: connId, dataset: "terminal", mode: "full" })).run;
    const baseline = await terminalQueue();
    assert.equal((await workOnce(W))?.status, "completed");
    assert.equal((await one("select sync_token from research.datasets where id=$1", [baseline.dataset_id])).sync_token, "HW-BASE");
    terminalToken = "HW-NEXT";
    const interrupted = await terminalQueue();
    const stopAfterCommit = { ...W, onPage: () => { throw new CheckpointInterrupted("SYNTHETIC terminal checkpoint interruption"); } };
    assert.equal((await workOnce(stopAfterCommit))?.status, "interrupted");
    const parked = await row(interrupted.id);
    assert.equal(parked.params.checkpoint_sync_token, "HW-NEXT");
    assert.equal(parked.pages, 1);
    assert.equal(parked.lease_token, null);
    assert.equal(parked.expected_count, null);
    const callsAtCommit = terminalCalls;
    await retryRun(web, actor, interrupted.id);
    assert.equal((await workOnce(W))?.status, "completed");
    assert.equal(terminalCalls, callsAtCommit, "terminal recovery makes no provider calls");
    const advanced = await one("select sync_token,last_complete_run_id from research.datasets where id=$1", [baseline.dataset_id]);
    assert.equal(advanced.sync_token, "HW-NEXT");
    assert.equal(advanced.last_complete_run_id, interrupted.id);
    assert.equal((await row(interrupted.id)).versions_created, 0);
    terminalToken = "HW-UNSAFE"; terminalGap = true;
    const gap = await terminalQueue();
    assert.equal((await workOnce(stopAfterCommit))?.status, "interrupted");
    const gapParked = await row(gap.id);
    assert.equal(gapParked.expected_count, null, "unknown total cannot accidentally supply a count-mismatch safeguard");
    assert.ok(gapParked.issues.some((issue: any) => issue.code === "unexpected_termination" && issue.gap), "terminal warnings commit before the host interruption");
    const gapCalls = terminalCalls;
    await retryRun(web, actor, gap.id);
    assert.equal((await workOnce(W))?.status, "partially_completed");
    assert.equal(terminalCalls, gapCalls, "incomplete terminal recovery also makes no provider calls");
    const retained = await one("select sync_token,last_complete_run_id from research.datasets where id=$1", [baseline.dataset_id]);
    assert.equal(retained.sync_token, "HW-NEXT", "unsafe high-water token never replaces complete evidence");
    assert.equal(retained.last_complete_run_id, interrupted.id);
    assert.equal((await row(gap.id)).pages, 1);
  });
  await check("Contradictory same-page observations preserve complete evidence, while identical and mixed-tier duplicates remain valid", async () => {
    let scenario: "baseline" | "existing" | "new" | "held_old" | "identical" | "mixed" = "baseline";
    const input = (externalId: string, value: string, completeness: "summary" | "detail" = "detail", sourceUpdatedAt?: string) => ({ objectType: "event", externalId, completeness, payload: { value }, sourceUpdatedAt });
    const samePage: ResearchAdapter = { ...adapter, manifest: { ...adapter.manifest, id: "synthetic.collection-samepage", datasets: [{ ...adapter.manifest.datasets[0], key: "same_page", listCompleteness: "summary", pagination: { kind: "none", maxPageSize: 2, reportsTotal: true } }] },
      fetchPage: async () => {
        const records = scenario === "baseline" ? [input("existing-object", "stable", "detail", "2026-01-01T00:00:00Z")]
          : scenario === "existing" ? [input("existing-object", "stable", "detail", "2026-01-01T00:00:00Z"), input("existing-object", "changed", "detail", "2026-01-02T00:00:00Z")]
          : scenario === "new" ? [input("new-object", "first"), input("new-object", "second")]
          : scenario === "held_old" ? [input("existing-object", "changed", "detail", "2026-01-02T00:00:00Z"), input("existing-object", "stable", "detail", "2026-01-01T00:00:00Z")]
          : scenario === "identical" ? [input("repeated-object", "same"), input("repeated-object", "same")]
          : [input("mixed-object", "summary", "summary"), input("mixed-object", "detail", "detail")];
        return { records, nextCursor: null, expectedTotal: 1, syncToken: scenario === "baseline" ? "HW-SAMEPAGE-BASE" : `HW-${scenario}` };
      } };
    registerAdapter(samePage);
    const pending = await requestConnect(web, actor, { tenantId: tenant, provider: samePage.manifest.id, credentials: { api_key: "SYNTHETIC-NOT-A-SECRET" } });
    await drainOps({ db: worker, workerId: "same-page-ops" });
    const connected = await operationStatus(web, actor, pending.operation);
    assert.equal(connected.status, "succeeded");
    const connId = (connected.result as any).connection.id;
    const collect = async () => {
      const { run } = await enqueueRun(web, actor, { connectionId: connId, dataset: "same_page", mode: "full" });
      await workOnce(W);
      return row(run.id);
    };
    const baseline = await collect();
    assert.equal(baseline.status, "completed");
    for (const phase of ["existing", "new", "held_old"] as const) {
      scenario = phase;
      const conflict = await collect();
      assert.equal(conflict.status, "partially_completed", `${phase} same-tier contradiction must mark a gap`);
      assert.equal(conflict.distinct_count, 1);
      assert.equal(conflict.expected_count, 1, "complete counts alone must not hide contradictory evidence");
      assert.ok(conflict.issues.some((issue: any) => issue.code === "source_changed_during_run" && issue.gap));
      const held = await one("select last_complete_run_id,sync_token from research.datasets where id=$1", [baseline.dataset_id]);
      assert.equal(held.last_complete_run_id, baseline.id);
      assert.equal(held.sync_token, "HW-SAMEPAGE-BASE");
      const externalId = phase === "new" ? "new-object" : "existing-object";
      const versions = (await owner.query("select v.payload from research.record_versions v join research.source_records r on r.id=v.record_id where r.dataset_id=$1 and r.external_id=$2 order by v.version_no", [baseline.dataset_id, externalId])).rows;
      assert.deepEqual(versions.map((version) => version.payload.value), phase === "new" ? ["first", "second"] : ["stable", "changed"], "both native contents remain immutable evidence");
      if (phase === "held_old") {
        assert.equal(conflict.versions_created, 0, "out-of-order held content reuses immutable versions");
        const replayed = (await owner.query("select v.version_no from research.record_observations o join research.record_versions v on v.id=o.version_id where o.run_id=$1 order by o.id", [conflict.id])).rows;
        assert.deepEqual(replayed.map((observation) => observation.version_no), [2, 1], "both contradictory held contents remain observed in source order");
      }
    }
    for (const phase of ["identical", "mixed"] as const) {
      scenario = phase;
      const valid = await collect();
      assert.equal(valid.status, "completed", `${phase} observations are not a same-tier contradiction`);
      assert.ok(!valid.issues.some((issue: any) => issue.code === "source_changed_during_run"));
      assert.equal(valid.versions_created, phase === "identical" ? 1 : 2);
    }
  });
  console.log(`${count}/${count} collection hardening checks PASS`);
} finally {
  await Promise.all([owner.end(), web.end(), worker.end()]);
  await cluster.stop();
}
