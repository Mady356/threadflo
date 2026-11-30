import { asOwner, withActor, type Db, type Tx } from "./db";
import { assertCollectionConsent } from "./consent";
import { assertLiveRecorded, assertProviderPermitted, assertTrialCollection, assertTrialRequest } from "./gate";
import { connectionBinding, open, seal, workerKeys, workerPublicKey } from "./sealing";
import {
  AccessDenied, AuthorizationRequired, InvalidProviderResponse, MutationBlocked, RateLimited, ResearchError, TransientProviderError,
  type AdapterContext, type DatasetDescriptor, type HttpClient, type LocalConnectorClient, type PageResult, type ResearchAdapter, type SourceRecordInput,
} from "./contract";
import { createGuardedHttp, pinnedHttpsTransport, type Transport } from "./http";
import { canonicalJson, sha256 } from "./json";
import { persistRecords } from "./records";
import { getAdapter } from "./registry";
import { audit } from "./audit";
import { assertNoPendingReportConnection, isReportCohortProvider, lockReportAccount } from "./logistics-report-attestation";
import { refreshUnderReservation } from "./refresh";
import type { LocalConnectorResolver } from "./local-connectors";

/** Host-requested interruption after an atomic checkpoint; subsequent retry resumes that checkpoint. */
export class CheckpointInterrupted extends ResearchError {
  constructor(message = "Collection interrupted after a durable checkpoint") { super(message, "collection_interrupted", 409); }
}

export type RunMode = "full" | "incremental" | "range" | "single";
export type RunStatus = "queued" | "running" | "completed" | "partially_completed" | "failed" | "interrupted" | "cancelled" | "authorization_required";
export interface Issue { code: string; detail?: string; at?: string; [k: string]: unknown }

export const MAX_PAGE_RECORDS = 1000;
export const MAX_SYNC_TOKEN_BYTES = 4096;
const LIVE = ["queued", "running"];

/** Static datasets from the manifest, plus datasets discovered for this connection (validated when discovered). */
export function datasetDescriptor(connection: { provider: string; discovered_datasets?: DatasetDescriptor[] | null }, key: string) {
  return getAdapter(connection.provider).manifest.datasets.find((x) => x.key === key)
    ?? (connection.discovered_datasets ?? []).find((x) => x.key === key);
}

export async function ensureDataset(tx: Tx, connection: { id: string; tenant_id: string; provider: string; discovered_datasets?: DatasetDescriptor[] | null }, key: string) {
  const d = datasetDescriptor(connection, key);
  if (!d) throw new ResearchError(`dataset ${key} is not declared or discovered for ${connection.provider}`, "unknown_dataset", 404);
  return (await tx.query(
    `insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor) values ($1, $2, $3, $4)
     on conflict (connection_id, dataset_key) do update set descriptor = excluded.descriptor returning *`,
    [connection.tenant_id, connection.id, key, JSON.stringify(d)],
  )).rows[0];
}

/** Queue a collection. Repeating the request while one is live returns the live run instead of a second one. */
export async function enqueueRun(db: Db, actor: string, input: { connectionId: string; dataset: string; mode: RunMode; since?: string; until?: string; externalId?: string }) {
  return withActor(db, actor, async (tx) => {
    let conn = (await tx.query("select id, tenant_id, provider, status, discovered_datasets, external_account_id, credential_epoch from research.connections where id = $1", [input.connectionId])).rows[0];
    if (!conn) throw new AccessDenied();
    if (isReportCohortProvider(conn.provider)) {
      await lockReportAccount(tx, conn.tenant_id, conn.provider, conn.external_account_id);
      conn = (await tx.query("select id, tenant_id, provider, status, discovered_datasets, external_account_id, credential_epoch from research.connections where id = $1", [input.connectionId])).rows[0];
      if (!conn) throw new AccessDenied();
      await assertNoPendingReportConnection(tx, conn.tenant_id, conn.provider, conn.external_account_id);
    }
    if (conn.status !== "active") throw new ResearchError(`connection is ${conn.status}`, "connection_inactive", 409);
    const adapter = getAdapter(conn.provider);
    assertProviderPermitted(adapter.manifest);
    const ds = await ensureDataset(tx, conn, input.dataset);
    const desc = ds.descriptor;
    if (input.mode === "incremental" && !desc.incremental?.supported) throw new ResearchError(`${input.dataset} does not support incremental collection`, "unsupported", 422);
    if (input.mode === "single" && (!adapter.fetchRecord || !input.externalId)) throw new ResearchError("single-record retrieval needs fetchRecord and an externalId", "unsupported", 422);
    if (input.mode === "range" && desc.history.rangeSupported === false) throw new ResearchError(`${input.dataset} does not support date-range collection`, "unsupported", 422);
    if (input.mode === "range" && !input.since) throw new ResearchError("range collection needs a start", "invalid", 422);
    await assertCollectionConsent(tx, conn.tenant_id, conn.id, input.dataset, input.since, input.until);
    const live = (await tx.query("select * from research.import_runs where dataset_id = $1 and status = any($2)", [ds.id, LIVE])).rows[0];
    if (live) return { run: live, existing: true };
    const params = { since: input.mode === "incremental" ? input.since ?? ds.sync_token ?? undefined : input.since, until: input.until, externalId: input.externalId,
      ...(isReportCohortProvider(conn.provider) ? { report_credential_epoch: conn.credential_epoch } : {}) };
    const run = (await tx.query(
      `insert into research.import_runs(tenant_id, connection_id, dataset_id, mode, params, requested_by, max_attempts) values ($1, $2, $3, $4, $5, $6, $7) returning *`,
      [conn.tenant_id, conn.id, ds.id, input.mode, JSON.stringify(params), actor, 5],
    )).rows[0];
    await audit(tx, actor, conn.tenant_id, "import_requested", run.id, { dataset: input.dataset, mode: input.mode });
    return { run, existing: false };
  });
}

export async function cancelRun(db: Db, actor: string, runId: string) {
  return withActor(db, actor, async (tx) => {
    const r = (await tx.query(
      `update research.import_runs set cancel_requested = true,
         status = case when status = 'queued' then 'cancelled' else status end,
         finished_at = case when status = 'queued' then now() else finished_at end
       where id = $1 and status = any($2) returning id, tenant_id, status`, [runId, LIVE])).rows[0];
    if (!r) throw new ResearchError("run is not live or not visible", "not_live", 409);
    await audit(tx, actor, r.tenant_id, "import_cancel_requested", runId, {});
    return r;
  });
}

/** Resume an interrupted/failed/authorization-required run from its last durable checkpoint. */
export async function retryRun(db: Db, actor: string, runId: string) {
  return withActor(db, actor, async (tx) => {
    let reportRun = (await tx.query("select r.id, r.params, c.id connection_id, c.tenant_id, c.provider, c.external_account_id, c.credential_epoch from research.import_runs r join research.connections c on c.id=r.connection_id where r.id=$1", [runId])).rows[0];
    if (reportRun && isReportCohortProvider(reportRun.provider)) {
      await lockReportAccount(tx, reportRun.tenant_id, reportRun.provider, reportRun.external_account_id);
      reportRun = (await tx.query("select r.id, r.params, c.id connection_id, c.tenant_id, c.provider, c.external_account_id, c.credential_epoch from research.import_runs r join research.connections c on c.id=r.connection_id where r.id=$1", [runId])).rows[0];
      if (!reportRun) throw new AccessDenied();
      await assertNoPendingReportConnection(tx, reportRun.tenant_id, reportRun.provider, reportRun.external_account_id);
      if (reportRun.params?.report_credential_epoch !== reportRun.credential_epoch) throw new ResearchError("This run belongs to a previous report cohort; start a new full run", "cohort_connection_changed", 409);
    }
    const r = (await tx.query(
      `update research.import_runs set status = 'queued', next_attempt_at = now(), attempt = 0, error = null, cancel_requested = false, finished_at = null,
         issues = issues || jsonb_build_array(jsonb_build_object('code', 'manual_retry', 'at', now()))
       where id = $1 and status in ('interrupted','failed','authorization_required') returning id, tenant_id`, [runId])).rows[0];
    if (!r) throw new ResearchError("only interrupted, failed or authorization-required runs can be retried", "not_retryable", 409);
    await audit(tx, actor, r.tenant_id, "import_retry", runId, {});
    return r;
  });
}

export interface WorkerOptions {
  db: Db;
  workerId: string;
  transport?: Transport;
  leaseSeconds?: number;
  pageSize?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Aborting stops the worker without changing run state (like a process exit); the lease then expires and another worker resumes. */
  signal?: AbortSignal;
  /** A managed collector can release its lease after the current checkpoint on graceful stop. */
  releaseOnStop?: boolean;
  onPage?: (info: { runId: string; seq: number; records: number }) => void | Promise<void>;
  /** Worker private keys; defaults to RESEARCH_CREDENTIAL_PRIVATE_KEYS. */
  keys?: ReturnType<typeof workerKeys>;
  /** Host-supplied asynchronous local reader (Tally via Bridge). Only declared read task kinds pass. */
  localConnector?: LocalConnectorResolver;
}

class LostLease extends Error {}
class Stopped extends Error {}
class DeferredRetry extends Error {
  constructor(readonly waitMs: number, readonly attempt: number, readonly reason: "rate_limit" | "transient") { super("Provider retry deferred"); }
}
export const MAX_INLINE_BACKOFF_MS = 1000;
export const MAX_DEFERRED_BACKOFF_MS = 24 * 60 * 60_000;

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Bounded per-connection pacing. */
const lastRequest = new Map<string, number>();
function throttled(transport: Transport, key: string, rps: number, sleep: (ms: number) => Promise<void>): Transport {
  return async (req, limits) => {
    const gap = 1000 / rps;
    const wait = (lastRequest.get(key) ?? 0) + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest.set(key, Date.now());
    return transport(req, limits);
  };
}

/** Claim and process at most one run. Returns null when nothing is runnable. */
export async function workOnce(opts: WorkerOptions): Promise<{ runId: string; status: RunStatus } | null> {
  if (opts.signal?.aborted) return null;
  const lease = opts.leaseSeconds ?? 60;
  const claim = await asOwner(opts.db, async (tx) => {
    await tx.query("begin");
    try {
      await tx.query("set local role research_worker");
      const row = (await tx.query("select * from research.claim_run($1, $2)", [opts.workerId, lease])).rows[0];
      await tx.query("commit");
      return row;
    } catch (e) { await tx.query("rollback"); throw e; }
  });
  if (!claim) return null;
  try {
    return { runId: claim.run_id, status: await processRun(opts, claim.run_id, claim.requested_by, claim.lease_token) };
  } catch (e) {
    if (e instanceof Stopped && opts.releaseOnStop) {
      const parked = await asWorker(opts.db, "select research.pause_session_run($1,$2) as paused", [claim.run_id, claim.lease_token]);
      return { runId: claim.run_id, status: parked.rows[0]?.paused ? "queued" : "running" };
    }
    if (e instanceof Stopped || e instanceof LostLease) return { runId: claim.run_id, status: "running" };
    throw e;
  }
}

/** Process runs until none are runnable, with at most `concurrency` in flight. */
export async function drain(opts: WorkerOptions & { concurrency?: number; maxRuns?: number }) {
  const results: Array<{ runId: string; status: RunStatus }> = [];
  let budget = opts.maxRuns ?? Infinity;
  const lane = async (i: number) => {
    while (budget-- > 0 && !opts.signal?.aborted) {
      const r = await workOnce({ ...opts, workerId: `${opts.workerId}:${i}` });
      if (!r) return;
      results.push(r);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 2 }, (_, i) => lane(i)));
  return results;
}

async function processRun(opts: WorkerOptions, runId: string, actor: string, token: string): Promise<RunStatus> {
  if (opts.signal?.aborted) throw new Stopped();
  const sleep = opts.sleep ?? realSleep;
  const W = <T>(fn: (tx: Tx) => Promise<T>) => withActor(opts.db, actor, fn, "research_worker");
  const loaded = await W(async (tx) => {
    const run = (await tx.query("select * from research.import_runs where id = $1", [runId])).rows[0];
    const conn = run && (await tx.query("select id, tenant_id, provider, external_account_id, status, account_host, credential_epoch, credential_revision, granted_permissions from research.connections where id = $1", [run.connection_id])).rows[0];
    const ds = run && (await tx.query("select * from research.datasets where id = $1", [run.dataset_id])).rows[0];
    let secret: string | null = null;
    if (conn?.status === "active") {
      const trial = await assertLiveRecorded(tx, getAdapter(conn.provider).manifest, conn.tenant_id, !!opts.transport && opts.transport !== pinnedHttpsTransport);
      assertTrialCollection(trial, conn.provider, conn, run, ds?.dataset_key);
      if (trial && conn.provider.startsWith("zoho.books.") &&
        (conn.granted_permissions.length !== 2 || !conn.granted_permissions.includes("ZohoBooks.settings.READ") ||
        !conn.granted_permissions.includes("ZohoBooks.invoices.READ")))
        throw new ResearchError("The approved Zoho account must complete collection reauthorization", "fixture_only", 403);
      // Released only to this run's lease holder, under the requester's current import grant.
      secret = (await tx.query("select research.run_secret($1, $2) as s", [runId, token])).rows[0].s;
    }
    const cps = run ? (await tx.query("select seq, cursor_out, cursor_hash, page_number from research.import_checkpoints where run_id = $1 order by seq", [runId])).rows : [];
    return { run, conn, ds, secret, cps };
  }).catch((e) => ({ error: e }));
  if ("error" in loaded && (loaded.error as ResearchError)?.code === "fixture_only") {
    await finishOwner(opts.db, runId, token, "failed", (loaded.error as Error).message, { code: "fixture_only" });
    return "failed";
  }
  if ("error" in loaded) {
    // The requester lost access (grant revoked/expired): the run cannot continue under their authority.
    await finishOwner(opts.db, runId, token, "failed", "requester is no longer authorized", { code: "authorization_revoked" });
    return "failed";
  }
  const { run, conn, ds, cps } = loaded;
  if (!run) {
    // The claimed run is invisible under its requester: their grant was revoked or expired after it was queued.
    await finishOwner(opts.db, runId, token, "failed", "requester is no longer authorized", { code: "authorization_revoked" });
    return "failed";
  }
  if (!run || !conn || conn.status !== "active") {
    await finishOwner(opts.db, runId, token, conn?.status === "authorization_required" ? "authorization_required" : "cancelled", `connection is ${conn?.status ?? "missing"}`, { code: "connection_inactive" });
    return "cancelled";
  }
  const adapter = getAdapter(conn.provider);
  const m = adapter.manifest;
  const keys = opts.keys ?? workerKeys();
  let credentials: Record<string, string>;
  try { credentials = loaded.secret ? open(loaded.secret, connectionBinding(conn), keys) : {}; }
  catch (e) {
    // A substituted or corrupted envelope never reaches an adapter.
    await finishOwner(opts.db, runId, token, "failed", (e as Error).message, { code: "credential_unreadable" });
    return "failed";
  }
  const assertCurrent = async () => {
    if (opts.signal?.aborted) throw new Stopped();
    const { live, trial } = await W(async (tx) => {
      const trial = await assertLiveRecorded(tx, m, conn.tenant_id, !!opts.transport && opts.transport !== pinnedHttpsTransport);
      assertTrialCollection(trial, conn.provider, conn, run, ds.dataset_key);
      await assertCollectionConsent(tx, conn.tenant_id, conn.id, ds.dataset_key, run.params?.since, run.params?.until);
      const live = (await tx.query(
      `select r.cancel_requested, c.status, c.credential_epoch from research.import_runs r join research.connections c on c.id = r.connection_id
        where r.id = $1 and r.lease_token = $2 and r.status = 'running' and r.lease_expires_at > now()`, [runId, token])).rows[0];
      return { live, trial };
    });
    if (!live || live.cancel_requested || live.status !== "active" || live.credential_epoch !== conn.credential_epoch) {
      if (live) await finishOwner(opts.db, runId, token, !live.cancel_requested && live.status === "authorization_required" ? "authorization_required" : "cancelled", live.cancel_requested ? "cancelled by researcher" : `connection ${live.status}`, { code: live.cancel_requested ? "cancelled" : "connection_inactive" });
      throw new LostLease();
    }
    return trial;
  };
  const guardedTransport: Transport = async (...args) => {
    const trial = await assertCurrent();
    assertTrialRequest(trial, "collection", args[0], run.params, ds.dataset_key);
    return (opts.transport ?? pinnedHttpsTransport)(...args);
  };
  const http: HttpClient = createGuardedHttp(m, throttled(guardedTransport, conn.id, m.rateLimit.requestsPerSecond, sleep), { connectionHost: conn.account_host });
  let local: LocalConnectorClient | undefined;
  if (m.kind === "local_connector") {
    try {
      const client = await opts.localConnector?.({ id: conn.id, tenantId: conn.tenant_id, provider: conn.provider, actor, credentials, intent: { kind: "collection", id: runId, lease: token } });
      if (!client) throw new ResearchError("The authorized local connector is unavailable", "connector_unavailable", 503);
      local = guardLocal(m, {
        submit: async (task) => { await assertCurrent(); return client.submit(task); },
        status: async (taskId) => { await assertCurrent(); return client.status(taskId); },
      });
    } catch (e) {
      await finishOwner(opts.db, runId, token, "failed", e instanceof ResearchError ? e.message : "The authorized local connector is unavailable", { code: e instanceof ResearchError ? e.code : "connector_unavailable" });
      return "failed";
    }
  }
  const ctx = (): AdapterContext => ({ connection: { id: conn.id, tenantId: conn.tenant_id, externalAccountId: conn.external_account_id, host: conn.account_host ?? null }, credentials, http, local, signal: opts.signal });
  const desc = ds.descriptor;
  const params = run.params ?? {};
  if (isReportCohortProvider(conn.provider) && params.report_credential_epoch !== conn.credential_epoch) {
    await finishOwner(opts.db, runId, token, "failed", "Run belongs to a previous report cohort; start a new full run", { code: "cohort_connection_changed" });
    return "failed";
  }
  const pageSize = Math.min(opts.pageSize ?? desc.pagination.maxPageSize, desc.pagination.maxPageSize, MAX_PAGE_RECORDS);
  let refreshed = false;
  let seq = cps.length;
  // Retry attempts are durable per page position; asynchronous polling does not consume this budget.
  const sinceManualRetry = (run.issues ?? []).reduce((start: number, issue: Issue, i: number) => issue.code === "manual_retry" ? i + 1 : start, 0);
  const deferred = (run.issues ?? []).slice(sinceManualRetry).filter((issue: Issue) => issue.code === "provider_retry_deferred" && issue.pageSeq === seq).at(-1);
  let pageRetryAttempt = Number(deferred?.retryAttempt ?? 0);

  // Retries for rate limits and transient faults within the page; exhaustion is surfaced, never swallowed.
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let attempt = pageRetryAttempt; ; attempt++) {
      // Fence before every provider call: a disconnect or cancellation stops use of the credentials held in memory.
      await assertCurrent();
      try {
        return await fn();
      } catch (e) {
        if (e instanceof AuthorizationRequired && adapter.refreshCredentials && !refreshed) {
          refreshed = true;
          const renew = adapter.refreshCredentials;
          const refreshWrite = <T>(fn: (tx: Tx) => Promise<T>) => W(async tx => {
            const trial = await assertLiveRecorded(tx, m, conn.tenant_id, !!opts.transport && opts.transport !== pinnedHttpsTransport);
            assertTrialCollection(trial, conn.provider, conn, run, ds.dataset_key);
            return fn(tx);
          });
          const result = await refreshUnderReservation(opts.db, refreshWrite, conn, { kind: "run", id: runId, lease: token }, credentials, () => renew(ctx()), async replacement => {
            const identity = await adapter.validate({ ...ctx(), credentials: replacement });
            if (identity.externalAccountId !== conn.external_account_id || (m.connectionHost && identity.accountHost !== conn.account_host))
              throw new AuthorizationRequired("Refreshed credentials do not confirm the connected account");
            if ((m.auth.forbiddenPermissions ?? []).some((permission) => identity.grantedPermissions.includes(permission)))
              throw new AuthorizationRequired("Refreshed credentials exceed the permitted read scope");
          }, next => seal(next, connectionBinding(conn), workerPublicKey(keys)), !!opts.transport && opts.transport !== pinnedHttpsTransport).catch(error => {
            if (error instanceof RateLimited) throw new DeferredRetry(error.retryAfterMs, attempt + 1, "rate_limit");
            throw error;
          });
          if (result) credentials = result.credentials;
          else {
            const latest = await W(async tx => (await tx.query("select research.run_secret($1,$2) as secret", [runId, token])).rows[0].secret);
            credentials = open(latest, connectionBinding(conn), keys);
          }
          continue;
        }
        const retryable = e instanceof RateLimited || e instanceof TransientProviderError;
        if (!retryable || attempt >= Math.min(m.rateLimit.maxRetries, run.max_attempts - 1)) throw e;
        const backoff = Math.min(60_000, m.rateLimit.baseBackoffMs * 2 ** attempt);
        const requested = e instanceof RateLimited ? e.retryAfterMs : backoff;
        if (!Number.isFinite(requested) || requested < 0) throw new InvalidProviderResponse("Provider returned an invalid retry delay");
        const wait = Math.max(requested, backoff);
        if (wait > MAX_DEFERRED_BACKOFF_MS) throw new ResearchError("Provider retry delay exceeds the supported deferred retry window; retry manually after the provider permits access", "retry_delay_exceeded", 429);
        if (wait > MAX_INLINE_BACKOFF_MS) throw new DeferredRetry(wait, attempt + 1, e instanceof RateLimited ? "rate_limit" : "transient");
        await sleep(wait);
      }
    }
  };

  // A pending asynchronous read resumes at its stored position; otherwise at the last committed page.
  let cursor = run.pending_cursor ?? cps.at(-1)?.cursor_out ?? null;
  let pageNo: number | null = cps.at(-1)?.page_number ?? null;
  const seen = new Set<string>(cps.map((c: any) => c.cursor_hash));
  if (seq > 0 && cursor === null) return finalize(opts, actor, runId, token, { issues: [] });
  const issues: Issue[] = [];
  let lastPage: PageResult | null = null;

  try {
    if (run.mode === "single") {
      const rec = await call(() => adapter.fetchRecord!(ctx(), ds.dataset_key, params.externalId));
      await commitPage(opts, actor, runId, token, conn, ds, seq, null, null, rec ? [rec] : [], { records: rec ? [rec] : [], nextCursor: null }, rec ? [] : [{ code: "record_not_found", detail: params.externalId }]);
      return finalize(opts, actor, runId, token, { issues: rec ? [] : [{ code: "record_not_found" }] });
    }
    for (;;) {
      if (opts.signal?.aborted) throw new Stopped();
      const page = await call(() => adapter.fetchPage(ctx(), { dataset: ds.dataset_key, mode: run.mode, cursor, since: run.mode === "incremental" && params.sync_token ? params.sync_token : params.since, until: params.until, pageSize, positionKey: `${runId}:${seq}` }));
      if (page?.pending) return await parkPending(opts, actor, run, token, page, m.maxPendingMs ?? 30 * 60_000);
      const pageIssues = validatePage(page, desc.pagination.kind, pageNo, pageSize);
      const nextHash = page.nextCursor === null ? "END" : sha256(canonicalJson(page.nextCursor));
      const repeated = page.nextCursor !== null && (seen.has(nextHash) || canonicalJson(page.nextCursor) === canonicalJson(cursor));
      if (repeated) pageIssues.push({ code: "repeated_cursor", detail: "provider returned a cursor already visited; collection stopped to avoid a loop", gap: true });
      await commitPage(opts, actor, runId, token, conn, ds, seq, cursor, page.nextCursor, page.records, page, pageIssues, repeated ? `${nextHash}:repeat:${seq}` : nextHash);
      seq++;
      pageRetryAttempt = 0;
      seen.add(nextHash);
      issues.push(...pageIssues);
      lastPage = page;
      pageNo = page.page?.number ?? pageNo;
      await opts.onPage?.({ runId, seq, records: page.records.length });
      if (page.nextCursor === null || pageIssues.some((i) => i.code === "repeated_cursor")) break;
      cursor = page.nextCursor;
    }
    return finalize(opts, actor, runId, token, { issues, syncToken: lastPage?.syncToken });
  } catch (e) {
    if (e instanceof Stopped || e instanceof LostLease) throw e;
    if (e instanceof DeferredRetry) {
      await asWorker(opts.db, "select research.finish_run($1, $2, 'queued', $3, $4::jsonb, $5)", [runId, token, "Provider retry deferred", JSON.stringify({ code: "provider_retry_deferred", reason: e.reason, pageSeq: seq, retryAttempt: e.attempt, waitMs: e.waitMs, at: new Date().toISOString() }), Math.ceil(e.waitMs / 1000)]);
      return "queued";
    }
    if (e instanceof AuthorizationRequired) {
      const flagged = await W((tx) => tx.query("update research.connections set status = 'authorization_required', status_reason = $2, updated_at = now() where id = $1 and status = 'active'", [conn.id, e.message]));
      if (!flagged.rowCount) {
        // Disconnected (or already flagged) while collecting: stop without touching the connection.
        await finishOwner(opts.db, runId, token, "cancelled", "connection is no longer active", { code: "connection_inactive" });
        return "cancelled";
      }
      await finishOwner(opts.db, runId, token, "authorization_required", e.message, { code: "authorization_required" });
      return "authorization_required";
    }
    if ((e instanceof ResearchError && e.code === "consent_revoked") || /consent_revoked/.test(e instanceof Error ? e.message : "")) {
      await finishOwner(opts.db, runId, token, "cancelled", e instanceof Error ? e.message : "consent_revoked", { code: "consent_revoked" });
      return "cancelled";
    }
    if (e instanceof CheckpointInterrupted) {
      await finishOwner(opts.db, runId, token, "interrupted", e.message, { code: e.code });
      return "interrupted";
    }
    if (e instanceof RateLimited) {
      await finishOwner(opts.db, runId, token, "interrupted", "provider rate limit persisted after retries; resume later", { code: "rate_limit_exhausted" });
      return "interrupted";
    }
    if (e instanceof TransientProviderError && run.attempt < run.max_attempts) {
      await requeue(opts.db, runId, token, run.attempt, e.message);
      return "queued";
    }
    const msg = e instanceof ResearchError ? e.message : "collection failed";
    await finishOwner(opts.db, runId, token, "failed", msg, { code: e instanceof ResearchError ? e.code : "internal_error" });
    if (!(e instanceof ResearchError)) console.error("[research] run failed", runId, (e as Error)?.name);
    return "failed";
  }
}

function validateSyncToken(token: unknown): asserts token is string | undefined {
  if (token !== undefined && (typeof token !== "string" || !token.trim() || Buffer.byteLength(token) > MAX_SYNC_TOKEN_BYTES))
    throw new InvalidProviderResponse(`syncToken must be a nonempty string of at most ${MAX_SYNC_TOKEN_BYTES} bytes`);
}

function validatePage(page: PageResult, kind: string, prevPage: number | null, pageSize: number): Issue[] {
  if (!page || !Array.isArray(page.records) || page.nextCursor === undefined) throw new InvalidProviderResponse("adapter returned an invalid page shape");
  validateSyncToken(page.syncToken);
  if (page.records.length > Math.max(pageSize, MAX_PAGE_RECORDS)) throw new InvalidProviderResponse(`page has ${page.records.length} records, more than requested`);
  const issues: Issue[] = [];
  if (kind === "page" && page.page) {
    const expected = (prevPage ?? 0) + 1;
    if (page.page.number !== expected) issues.push({ code: "missing_page", detail: `expected page ${expected}, received ${page.page.number}`, gap: true });
  }
  if (page.truncated) issues.push({ code: "provider_truncated", gap: true,
    detail: typeof page.truncatedReason === "string" && page.truncatedReason.trim() ? page.truncatedReason.slice(0, 1000) : "provider marked the response as truncated" });
  // Terminal consistency must commit with the page, before a host callback or process crash can interrupt finalization.
  if (page.nextCursor === null && page.hasMore) issues.push({ code: "unexpected_termination", detail: "provider ended the cursor while reporting more data", gap: true });
  if (page.nextCursor === null && page.page?.totalPages && (page.page.number ?? 0) < page.page.totalPages)
    issues.push({ code: "unexpected_termination", detail: `stopped at page ${page.page.number} of ${page.page.totalPages}`, gap: true });
  if (page.sourceChanged !== undefined) {
    if (!page.sourceChanged || typeof page.sourceChanged.reason !== "string" || !page.sourceChanged.reason.trim() || page.sourceChanged.reason.length > 1000)
      throw new InvalidProviderResponse("sourceChanged requires a nonempty bounded reason");
    issues.push({ code: "source_changed_during_scan", detail: page.sourceChanged.reason, gap: true });
  }
  return issues;
}

async function commitPage(opts: WorkerOptions, actor: string, runId: string, token: string, conn: any, ds: any, seq: number, cursorIn: unknown, cursorOut: unknown, records: SourceRecordInput[], page: PageResult, issues: Issue[], cursorHash = "END") {
  await withActor(opts.db, actor, async (tx) => {
    const trial = await assertLiveRecorded(tx, getAdapter(conn.provider).manifest, conn.tenant_id, !!opts.transport && opts.transport !== pinnedHttpsTransport);
    if (trial) {
      const run = (await tx.query("select mode, params, intent_credential_epoch from research.import_runs where id=$1", [runId])).rows[0];
      if (!run) throw new LostLease();
      assertTrialCollection(trial, conn.provider, conn, run, ds.dataset_key);
    }
    // Fence: lease still ours, run not cancelled, connection still active. All in the same transaction as the data.
    const fence = (await tx.query(
      `update research.import_runs r set lease_expires_at = now() + make_interval(secs => $3), heartbeat_at = now()
        where r.id = $1 and r.lease_token = $2 and r.status = 'running' and r.lease_expires_at > clock_timestamp()
          and research.can(r.tenant_id, 'import')
          and exists (select 1 from research.connections c where c.id = r.connection_id and c.status = 'active' and c.credential_epoch=$4)
        returning r.cancel_requested`, [runId, token, opts.leaseSeconds ?? 60, conn.credential_epoch])).rows[0];
    if (!fence) throw new LostLease();
    if (fence.cancel_requested) throw new LostLease();
    const run = (await tx.query("select params from research.import_runs where id = $1", [runId])).rows[0];
    await assertCollectionConsent(tx, conn.tenant_id, conn.id, ds.dataset_key, run?.params?.since, run?.params?.until);
    const res = await persistRecords(tx, { tenantId: conn.tenant_id, connectionId: conn.id, datasetId: ds.id, runId, apiVersion: page.apiVersion }, records);
    if (res.changedDuringRun.length) issues.push({ code: "source_changed_during_run", detail: `${res.changedDuringRun.length} records changed while collecting`, sample: res.changedDuringRun.slice(0, 5), gap: true });
    if (res.outOfOrder) issues.push({ code: "out_of_order_observations", detail: `${res.outOfOrder} observations older than held evidence` });
    await tx.query(
      `insert into research.import_checkpoints(run_id, tenant_id, seq, cursor_in, cursor_out, cursor_hash, page_number, record_count, page_hash)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [runId, conn.tenant_id, seq + 1, JSON.stringify(cursorIn ?? null), cursorOut === null ? null : JSON.stringify(cursorOut), cursorHash,
        page.page?.number ?? null, records.length, sha256(records.map((r) => `${r.externalId}:${canonicalJson(r.payload)}`).join("\n"))],
    );
    await tx.query(
      `update research.import_runs set pages = pages + 1, retrieved_count = retrieved_count + $2, versions_created = versions_created + $3,
         expected_count = coalesce($4, expected_count), issues = issues || $5::jsonb, pending_cursor = null, pending_since = null,
         params = case when $6::text is null then params - 'checkpoint_sync_token'
           else jsonb_set(params - 'checkpoint_sync_token', '{checkpoint_sync_token}', to_jsonb($6::text), true) end where id = $1`,
      [runId, records.length, res.versionsCreated, page.expectedTotal ?? null, JSON.stringify(issues.map((i) => ({ ...i, at: new Date().toISOString() }))), page.syncToken ?? null],
    );
  }, "research_worker").catch(async (e) => {
    if (e instanceof LostLease) {
      // Distinguish a cancellation/disconnect (finish it) from a lease taken over by another worker (leave it alone).
      const state = await withActor(opts.db, actor, async (tx) => (await tx.query(
        `select r.lease_token = $2 as mine, r.cancel_requested, c.status from research.import_runs r join research.connections c on c.id = r.connection_id where r.id = $1`, [runId, token])).rows[0], "research_worker").catch(() => null);
      if (state?.mine && (state.cancel_requested || state.status !== "active")) {
        await finishOwner(opts.db, runId, token, state.cancel_requested ? "cancelled" : state.status === "authorization_required" ? "authorization_required" : "cancelled",
          state.cancel_requested ? "cancelled by researcher" : `connection ${state.status}`, { code: state.cancel_requested ? "cancelled" : "connection_inactive" });
      }
    }
    throw e;
  });
}

async function finalize(opts: WorkerOptions, actor: string, runId: string, token: string, input: { issues: Issue[]; syncToken?: string }): Promise<RunStatus> {
  return withActor(opts.db, actor, async (tx) => {
    const run = (await tx.query("select * from research.import_runs where id = $1 and lease_token = $2 and status = 'running' and lease_expires_at > clock_timestamp() and not cancel_requested and research.can(tenant_id,'import') for update", [runId, token])).rows[0];
    if (!run) throw new LostLease();
    const connection = (await tx.query("select id, provider, external_account_id, credential_epoch from research.connections where id=$1 and status='active'", [run.connection_id])).rows[0];
    if (!connection) throw new LostLease();
    const trial = await assertLiveRecorded(tx, getAdapter(connection.provider).manifest, run.tenant_id, !!opts.transport && opts.transport !== pinnedHttpsTransport);
    if (trial) {
      const dataset = (await tx.query("select dataset_key from research.datasets where id=$1 and connection_id=$2", [run.dataset_id, connection.id])).rows[0];
      assertTrialCollection(trial, connection.provider, connection, run, dataset?.dataset_key);
    }
    const syncToken = input.syncToken ?? run.params?.checkpoint_sync_token;
    validateSyncToken(syncToken);
    const distinct = Number((await tx.query("select count(distinct record_id) as n from research.record_observations where run_id = $1", [runId])).rows[0].n);
    const all: Issue[] = [...(run.issues ?? []), ...input.issues];
    if (run.mode === "full" && run.expected_count != null && distinct < run.expected_count) {
      const issue = { code: "count_mismatch", detail: `provider reported ${run.expected_count}, retrieved ${distinct} distinct`, gap: true };
      all.push(issue); input.issues.push(issue);
    }
    const status: RunStatus = all.some((i) => i.gap) ? "partially_completed" : "completed";
    await tx.query(
      `update research.import_runs set status = $2, distinct_count = $3, finished_at = now(), lease_token = null, lease_expires_at = null,
         issues = issues || $4::jsonb where id = $1`,
      [runId, status, distinct, JSON.stringify(input.issues.map((i) => ({ ...i, at: new Date().toISOString() })))],
    );
    // Only a complete full scan becomes the dataset's reference evidence set; partial/failed runs never replace it.
    await tx.query(
      `update research.datasets set last_run_id = $2,
         last_complete_run_id = case when $3 then $2 else last_complete_run_id end,
         last_complete_at = case when $3 then now() else last_complete_at end,
         sync_token = case when $4::text is not null and $5 then to_jsonb($4::text) else sync_token end
       where id = $1`,
      [run.dataset_id, runId, status === "completed" && run.mode === "full", syncToken ?? null, status === "completed"],
    );
    if (status === "completed") await tx.query("update research.connections set last_success_at = now() where id = $1", [run.connection_id]);
    await audit(tx, actor, run.tenant_id, "import_finished", runId, { status, distinct, pages: run.pages });
    return status;
  }, "research_worker");
}

/** Read task kinds outside the manifest's localTasks never reach the device. */
function guardLocal(m: { id: string; localTasks?: string[] }, client: LocalConnectorClient): LocalConnectorClient {
  return {
    submit: async (task) => {
      if (!m.localTasks?.includes(task.kind)) throw new MutationBlocked(`local task "${task.kind}" is not a declared ${m.id} read task`);
      return client.submit(task);
    },
    status: (taskId) => client.status(taskId),
  };
}

/** The provider has not produced the page yet: store the position durably, release the worker, retry later. */
async function parkPending(opts: WorkerOptions, actor: string, run: any, token: string, page: PageResult, maxPendingMs: number): Promise<RunStatus> {
  if (page.records.length) throw new InvalidProviderResponse("a pending page must not carry records");
  if (page.nextCursor === null) throw new InvalidProviderResponse("a pending page needs a cursor to resume from");
  const since = run.pending_since ? new Date(run.pending_since).getTime() : Date.now();
  if (Date.now() - since > maxPendingMs) {
    await finishOwner(opts.db, run.id, token, "interrupted", `source still pending after ${Math.round(maxPendingMs / 1000)} s: ${page.pending!.reason}`, { code: "source_pending_timeout" });
    return "interrupted";
  }
  const wait = Math.min(Math.max(page.pending!.retryAfterMs, 500), 10 * 60_000);
  const parked = await withActor(opts.db, actor, (tx) => tx.query(
    `update research.import_runs set pending_cursor = $3, pending_since = coalesce(pending_since, now()), status = 'queued', error = null,
       next_attempt_at = now() + make_interval(secs => $4), lease_token = null, lease_expires_at = null
     where id = $1 and lease_token = $2 and status = 'running' and not cancel_requested`,
    [run.id, token, JSON.stringify(page.nextCursor), wait / 1000]), "research_worker");
  if (!parked.rowCount) throw new LostLease();
  return "queued";
}

/** Terminal (or requeued) state written through the fenced security-definer function; works even after the requester lost access. */
async function asWorker(db: Db, sql: string, params: unknown[]) {
  return asOwner(db, async (tx) => {
    await tx.query("begin");
    try { await tx.query("set local role research_worker"); const result = await tx.query(sql, params); await tx.query("commit"); return result; }
    catch (e) { await tx.query("rollback"); throw e; }
  });
}
async function finishOwner(db: Db, runId: string, token: string, status: RunStatus, error: string, issue: Issue) {
  await asWorker(db, "select research.finish_run($1, $2, $3, $4, $5::jsonb, null)", [runId, token, status, error, JSON.stringify({ ...issue, at: new Date().toISOString() })]);
}
async function requeue(db: Db, runId: string, token: string, attempt: number, error: string) {
  await asWorker(db, "select research.finish_run($1, $2, 'queued', $3, $4::jsonb, $5)", [runId, token, error, JSON.stringify({ code: "transient_retry", detail: error, at: new Date().toISOString() }), Math.min(15 * 60, 5 * 2 ** attempt)]);
}
