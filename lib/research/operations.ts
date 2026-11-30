import { createHash, randomUUID } from "node:crypto";
import { asOwner, withActor, type Db, type Tx } from "./db";
import {
  AccessDenied, AuthorizationRequired, InvalidProviderResponse, RateLimited, ResearchError, RESEARCH_CONTRACT_VERSION, TransientProviderError, validateDataset,
  type AccountIdentity, type AdapterContext, type Credentials, type LocalConnectorClient, type ResearchAdapter,
} from "./contract";
import { createGuardedHttp, MAX_DOCUMENT_BYTES, pinnedHttpsTransport, validateConnectionHost, type Transport } from "./http";
import { getAdapter } from "./registry";
import { audit } from "./audit";
import { assertConnectionConsent } from "./consent";
import { refreshUnderReservation } from "./refresh";
import { sha256 } from "./json";
import { assertLiveRecorded, assertTrialAccount, assertTrialOperation, assertTrialRequest, fixtureTesting } from "./gate";
import { accountSelectionBinding, connectionBinding, envelopeKeyId, oauthBinding, open, operationBinding, seal, workerKeys, workerPublicKey } from "./sealing";
import { parseOAuthCallback } from "./oauth-callback";
import type { LocalConnectorResolver } from "./local-connectors";
import { assertReportConnectionSnapshot, isReportCohortProvider, lockReportAccount, reportPartitionExpectation } from "./logistics-report-attestation";

/**
 * Worker-only connection operations: validation of new credentials, OAuth code exchange, health, discovery,
 * document retrieval, refresh and provider-side revocation. Only this process holds private keys, and it receives
 * envelopes only through research.op_secret, which re-checks the requester's grant, the tenant/connection binding,
 * expiry and connection state for the one operation whose lease it holds.
 */
export interface OpWorkerOptions {
  db: Db;
  workerId: string;
  transport?: Transport;
  leaseSeconds?: number;
  signal?: AbortSignal;
  localConnector?: LocalConnectorResolver;
  keys?: ReturnType<typeof workerKeys>;
}

const CONN_COLUMNS = "id, tenant_id, provider, adapter_version, contract_version, external_account_id, account_host, display_name, auth_method, granted_permissions, status, status_reason, credential_expires_at, account_metadata, discovered_datasets, last_validated_at, last_success_at, disconnected_at, created_at";
class Retry extends Error { constructor(readonly cause: Error) { super(cause.message); } }
const inactive = (m = "connection is no longer active") => new ResearchError(m, "connection_inactive", 409);

function ctxFor(adapter: ResearchAdapter, transport: Transport, credentials: Credentials, conn: { id: string; tenantId: string; externalAccountId: string; host: string | null }, local?: LocalConnectorClient): AdapterContext {
  const m = adapter.manifest;
  // Local connectors only reach declared read task kinds.
  const guarded: LocalConnectorClient | undefined = local && m.kind === "local_connector" ? {
    submit: async (t) => { if (!m.localTasks?.includes(t.kind)) throw new ResearchError(`local task "${t.kind}" is not a declared read task`, "mutation_blocked", 403); return local.submit(t); },
    status: (id) => local.status(id),
  } : undefined;
  return { connection: conn, credentials, http: createGuardedHttp(m, transport, { connectionHost: conn.host }), local: guarded };
}

/** The provider must confirm the host the researcher entered, and forbidden (write) permissions refuse the connection. */
function checkIdentity(adapter: ResearchAdapter, identity: AccountIdentity, host: string | null) {
  const m = adapter.manifest;
  if (!identity?.externalAccountId) throw new InvalidProviderResponse("provider did not return an account identity");
  if (m.connectionHost) {
    let confirmed: string | null = null;
    try { confirmed = validateConnectionHost(m, identity.accountHost); } catch { confirmed = null; }
    if (!confirmed || confirmed !== host) throw new ResearchError("The provider account does not belong to the requested host.", "host_mismatch", 409);
  }
  const forbidden = (m.auth.forbiddenPermissions ?? []).filter((p) => identity.grantedPermissions.includes(p));
  if (forbidden.length) throw new ResearchError(`Credential grants write access (${forbidden.join(", ")}); research needs a read-only grant.`, "write_permission_refused", 403);
}

/** Upsert the connection, then seal its credentials bound to the connection's own id, tenant, provider and account. */
async function storeConnection(tx: Tx, actor: string, tenantId: string, adapter: ResearchAdapter, identity: AccountIdentity, credentials: Credentials, host: string | null, keys: ReturnType<typeof workerKeys>, expiresAt?: string) {
  const m = adapter.manifest;
  const prior = (await tx.query("select revoke_state from research.connections where tenant_id = $1 and provider = $2 and external_account_id = $3", [tenantId, m.id, identity.externalAccountId])).rows[0];
  if (prior?.revoke_state === "pending") throw new ResearchError("Revocation of this account's previous credentials is still in progress; try again shortly.", "revocation_pending", 409);
  await assertConnectionConsent(tx, tenantId, m.id, identity.externalAccountId);
  const evidenceOrigin = m.synthetic === true ? "synthetic_adapter" : fixtureTesting() ? "fixture_transport" : "provider";
  // A reconnect is a new authorization (new credential epoch) for the same account on the same host; it never moves an account to another host.
  const row = (await tx.query(
    `insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, account_host, display_name, auth_method, granted_permissions,
        credential_expires_at, account_metadata, last_validated_at, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now(), $12)
     on conflict (tenant_id, provider, external_account_id) do update set status = 'active', status_reason = null, credential_epoch = research.connections.credential_epoch + 1, revoke_state = null,
        credential_expires_at = excluded.credential_expires_at, granted_permissions = excluded.granted_permissions, display_name = excluded.display_name,
        adapter_version = excluded.adapter_version, account_metadata = excluded.account_metadata, last_validated_at = now(), disconnected_at = null, updated_at = now()
     where research.connections.account_host is not distinct from excluded.account_host
     returning ${CONN_COLUMNS}, credential_epoch`,
    [tenantId, m.id, m.adapterVersion, RESEARCH_CONTRACT_VERSION, identity.externalAccountId, host, identity.displayName.slice(0, 200), m.auth.method,
      identity.grantedPermissions, expiresAt ?? identity.credentialExpiresAt ?? null, JSON.stringify({ ...(identity.metadata ?? {}), evidenceOrigin }), actor])).rows[0];
  if (!row) throw new ResearchError("This provider account is already connected on a different host.", "host_mismatch", 409);
  await tx.query("update research.connections set credential_ciphertext = $2 where id = $1", [row.id, seal(credentials, connectionBinding(row), workerPublicKey(keys))]);
  const missing = m.auth.requiredPermissions.filter((p) => !identity.grantedPermissions.includes(p));
  await audit(tx, actor, tenantId, "connection_established", row.id, { provider: m.id, account: identity.externalAccountId, host, missing_permissions: missing });
  const { credential_epoch: _epoch, ...connection } = row;
  return { connection, missingPermissions: missing, extraPermissions: identity.grantedPermissions.filter((p) => !m.auth.requiredPermissions.includes(p)) };
}

function validateAccountChoices(adapter: ResearchAdapter, accounts: AccountIdentity[], host: string | null) {
  if (!Array.isArray(accounts) || accounts.length < 1 || accounts.length > 500) throw new InvalidProviderResponse("Provider must authorize between one and 500 account choices");
  const seen = new Set<string>();
  for (const identity of accounts) {
    checkIdentity(adapter, identity, host);
    if (seen.has(identity.externalAccountId)) throw new InvalidProviderResponse("Provider returned duplicate account identities");
    seen.add(identity.externalAccountId);
  }
}

async function assertExpectedAccount(tx: Tx, op: any, fields: Record<string, string>, host: string | null, lock = false) {
  if (!fields.expectedConnectionId) return;
  const c = (await tx.query(`select id, external_account_id, credential_epoch, account_host, revoke_state from research.connections where id=$1 and tenant_id=$2 and provider=$3${lock ? " for update" : ""}`, [fields.expectedConnectionId, op.tenant_id, op.provider])).rows[0];
  if (!c || c.external_account_id !== fields.expectedAccountId || String(c.credential_epoch) !== fields.expectedEpoch || (c.account_host ?? null) !== host) throw new AuthorizationRequired("The account changed after reauthorization began; authorize it again");
  if (c.revoke_state === "pending") throw new ResearchError("Provider revocation is still pending", "revocation_pending", 409);
}

const connCtx = (c: any) => ({ id: c.id, tenantId: c.tenant_id, externalAccountId: c.external_account_id, host: c.account_host ?? null });

async function asWorkerRole<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return asOwner(db, async (tx) => {
    await tx.query("begin");
    try { await tx.query("set local role research_worker"); const out = await fn(tx); await tx.query("commit"); return out; }
    catch (e) { await tx.query("rollback"); throw e; }
  });
}

async function finish(db: Db, op: any, status: "succeeded" | "failed" | "queued", result: unknown, err: string | null, code: string | null, retryIn: number | null = null) {
  await asWorkerRole(db, (tx) => tx.query("select research.finish_op($1, $2, $3, $4::jsonb, $5, $6, $7)", [op.id, op.lease_token, status, result == null ? null : JSON.stringify(result), err, code, retryIn]));
}

/** Claim and execute at most one operation. Returns null when none is runnable. */
export async function workOp(opts: OpWorkerOptions): Promise<{ opId: string; kind: string; status: string } | null> {
  if (opts.signal?.aborted) return null;
  const op = await asWorkerRole(opts.db, async (tx) => {
    await tx.query("select research.expire_oauth_selections()");
    return (await tx.query("select * from research.claim_op($1, $2)", [opts.workerId, opts.leaseSeconds ?? 120])).rows[0];
  });
  if (!op) return null;
  try {
    const result = await execute(opts, op);
    if (op.kind !== "revoke") await finish(opts.db, op, "succeeded", result, null, null);
    return { opId: op.id, kind: op.kind, status: "succeeded" };
  } catch (e) {
    const cause = e instanceof Retry ? e.cause : (e as Error);
    if ((e instanceof Retry || cause instanceof TransientProviderError || cause instanceof RateLimited) && op.attempt < op.max_attempts) {
      const askedMs = cause instanceof RateLimited ? cause.retryAfterMs : 5_000 * 2 ** op.attempt;
      // Never sleep with a lease. Honor a bounded provider wait durably, preserving the attempt budget.
      if (!Number.isFinite(askedMs) || askedMs < 0 || askedMs > 86_400_000) {
        if (op.kind === "revoke") {
          await asWorkerRole(opts.db, tx => tx.query("select research.complete_revoke($1,$2,'failed')", [op.id, op.lease_token]));
          return { opId: op.id, kind: op.kind, status: "succeeded" };
        }
        await finish(opts.db, op, "failed", { status: 409 }, "Provider retry delay exceeds the supported budget; retry manually after the provider's requested wait", "retry_delay_exceeded");
        return { opId: op.id, kind: op.kind, status: "failed" };
      }
      const retrySeconds = Math.ceil(Math.max(1_000, askedMs) / 1000);
      await finish(opts.db, op, "queued", null, "provider requested deferred retry", cause instanceof RateLimited ? "rate_limited" : "transient_retry", retrySeconds);
      return { opId: op.id, kind: op.kind, status: "queued" };
    }
    if (op.kind === "revoke") {
      // Revocation could not be confirmed after every attempt: destroy the envelope anyway and record it for manual provider-side revocation.
      await asWorkerRole(opts.db, (tx) => tx.query("select research.complete_revoke($1, $2, 'failed')", [op.id, op.lease_token]));
      return { opId: op.id, kind: op.kind, status: "succeeded" };
    }
    const re = cause instanceof ResearchError ? cause : null;
    if (!re) console.error("[research] operation failed", op.id, op.kind, cause?.name);
    await finish(opts.db, op, "failed", { status: re?.status ?? 500 }, re ? re.message : "operation failed", re ? re.code : "internal_error");
    return { opId: op.id, kind: op.kind, status: "failed" };
  }
}

export async function drainOps(opts: OpWorkerOptions & { maxOps?: number }) {
  const out: Array<{ opId: string; kind: string; status: string }> = [];
  for (let i = 0; i < (opts.maxOps ?? 100) && !opts.signal?.aborted; i++) {
    const r = await workOp(opts);
    if (!r) break;
    out.push(r);
  }
  return out;
}

async function execute(opts: OpWorkerOptions, op: any): Promise<unknown> {
  const keys = opts.keys ?? workerKeys();
  const rawTransport = opts.transport ?? pinnedHttpsTransport;
  const W = <T>(fn: (tx: Tx) => Promise<T>) => withActor(opts.db, op.requested_by, async tx => {
    // Every write is fenced on the current, unexpired operation lease and the requester's current grant.
    if (op.kind !== "revoke" && !(await tx.query("select research.can($1,$2) as ok", [op.tenant_id, op.required_scope])).rows[0].ok) throw new AccessDenied();
    const held = (await tx.query("select research.operation_lease_current($1,$2) as ok", [op.id, op.lease_token])).rows[0].ok;
    if (!held) throw new ResearchError("operation lease is no longer held", "lease_lost", 409);
    return fn(tx);
  }, "research_worker");
  const adapter = getAdapter(op.provider);
  const m = adapter.manifest;
  const injectedTransport = !!opts.transport && opts.transport !== pinnedHttpsTransport;
  const loadPolicy = (tx: Tx) => assertLiveRecorded(tx, m, op.tenant_id, injectedTransport);
  const sec = await W(async (tx) => {
    const policy = op.kind === "revoke" ? null : await loadPolicy(tx);
    const row = (await tx.query("select * from research.op_secret($1, $2)", [op.id, op.lease_token])).rows[0];
    assertTrialOperation(policy, op.kind, row.connection);
    return row;
  }).catch((e) => {
    if (e instanceof ResearchError) throw e;
    if ((e as { code?: string }).code === "42501") throw new AccessDenied("the requester is no longer authorized for this operation");
    if ((e as { code?: string }).code === "55000") throw inactive((e as Error).message);
    throw e;
  });
  const conn = sec.connection;
  const assertCurrent = () => W(async tx => {
    if (op.kind === "revoke") return null;
    const policy = await loadPolicy(tx);
    assertTrialOperation(policy, op.kind, conn);
    if (conn && !(await tx.query("select 1 from research.connections where id=$1 and tenant_id=$2 and provider=$3 and status='active' and credential_epoch=$4", [conn.id, op.tenant_id, op.provider, conn.credential_epoch])).rowCount) throw inactive(op.kind === "refresh" ? "connection is no longer active; refreshed credentials were discarded" : undefined);
    return policy;
  });
  const transport: Transport = async (...args) => {
    // Withdrawing consent still clears local access. No subsequent request goes to the provider in a real trial.
    if (op.kind === "revoke" && !injectedTransport) throw new AuthorizationRequired("Use the provider console to revoke this grant");
    const policy = await assertCurrent();
    assertTrialRequest(policy, op.kind === "oauth_connect" || op.kind === "connect" ? "enrollment" : "identity", args[0]);
    return rawTransport(...args);
  };
  const localFor = async (credentials: Credentials) => {
    if (m.kind !== "local_connector") return undefined;
    if (!opts.localConnector) throw new AuthorizationRequired("An authorized local research connector is unavailable");
    await assertCurrent();
    const selected = await opts.localConnector({ id: conn?.id ?? "pending", tenantId: op.tenant_id, provider: op.provider, actor: op.requested_by, credentials, intent: { kind: "connection_operation", id: op.id, lease: op.lease_token } });
    if (!selected) throw new AuthorizationRequired("An authorized local research connector is unavailable");
    return { submit: async (task: Parameters<LocalConnectorClient["submit"]>[0]) => { await assertCurrent(); return selected.submit(task); }, status: async (taskId: string) => { await assertCurrent(); return selected.status(taskId); } };
  };
  const stored = () => {
    if (!sec.connection_ciphertext) throw inactive("no stored credentials for this connection");
    return open(sec.connection_ciphertext, connectionBinding(conn), keys);
  };
  const storedContext = async () => { const credentials = stored(); return ctxFor(adapter, transport, credentials, connCtx(conn), await localFor(credentials)); };
  const rejected = (e: unknown) => W((tx) => audit(tx, op.requested_by, op.tenant_id, "connection_rejected", op.provider, { reason: e instanceof ResearchError ? e.code : "error" }));

  switch (op.kind) {
    case "connect": {
      const creds = open(sec.input_ciphertext, operationBinding(op), keys);
      const local = await localFor(creds);
      const reportPartition = isReportCohortProvider(op.provider) ? reportPartitionExpectation(op.params?.report_partition) : undefined;
      if (reportPartition && reportPartition.accountId !== creds.account_id) throw new AccessDenied("Report partition metadata and sealed credential account differ");
      const host = validateConnectionHost(m, op.params?.host ?? undefined);
      let identity: AccountIdentity;
      try {
        identity = await adapter.validate(ctxFor(adapter, transport, creds, { id: "pending", tenantId: op.tenant_id, externalAccountId: "pending", host }, local));
        checkIdentity(adapter, identity, host);
      } catch (e) {
        await rejected(e);
        if (e instanceof AuthorizationRequired) throw new ResearchError("The provider rejected these credentials.", "authorization_required", 401);
        throw e;
      }
      return W(async (tx) => {
        // A live token trial stores only the owner-approved account, while its enrollment window is open.
        const policy = await loadPolicy(tx);
        assertTrialOperation(policy, op.kind);
        assertTrialAccount(policy, identity.externalAccountId);
        if (policy?.broad_exception && creds.write_access_exception_reference !== policy.broad_exception)
          throw new AccessDenied("The credential exception reference differs from the trial approval");
        if (creds.business_check_exception || policy?.business_exception)
          throw new AccessDenied("Meta business-portfolio verification is required");
        if (reportPartition) {
          if (identity.externalAccountId !== reportPartition.accountId) throw new AccessDenied("Provider identity differs from the prepared report account");
          await lockReportAccount(tx, op.tenant_id, op.provider, reportPartition.accountId);
          await assertReportConnectionSnapshot(tx, op.tenant_id, op.provider, reportPartition, true);
        }
        return storeConnection(tx, op.requested_by, op.tenant_id, adapter, identity, creds, host, keys);
      });
    }
    case "oauth_connect": {
      if (!adapter.oauth || !sec.aux_ciphertext) throw new ResearchError("OAuth state is invalid, expired or already used", "invalid_state", 400);
      const { code, callbackQuery } = open(sec.input_ciphertext, operationBinding(op), keys);
      const stateFields = open(sec.aux_ciphertext, oauthBinding({ state_hash: op.params.state_hash, tenant_id: op.tenant_id, provider: op.provider, researcher_id: op.requested_by }), keys);
      const { verifier, redirectUri, host: hostText } = stateFields;
      const host = validateConnectionHost(m, hostText || null);
      const http = createGuardedHttp(m, transport, { connectionHost: host });
      const state = callbackQuery ? new URLSearchParams(callbackQuery).get("state") ?? "" : "";
      if (callbackQuery && sha256(state) !== op.params.state_hash) throw new ResearchError("OAuth callback state binding is invalid", "invalid_state", 400);
      const callback = parseOAuthCallback(adapter, { code, state: state || "sealed-state", callbackQuery });
      const trial = await W(async tx => {
        await assertExpectedAccount(tx, op, stateFields, host);
        const policy = await loadPolicy(tx);
        assertTrialOperation(policy, op.kind);
        if (policy?.connection_id || stateFields.expectedAccountId)
          assertTrialAccount(policy, stateFields.expectedAccountId, stateFields.expectedConnectionId);
        if (policy && stateFields.expectedAccountId && !policy.connection_id)
          throw new AccessDenied("The trial owner must bind the verified OAuth connection before collection reauthorization");
        return policy;
      });
      let tokens: { credentials: Credentials; expiresAt?: string } | undefined;
      try {
        tokens = await adapter.oauth.exchangeCode({ code, callback, redirectUri, codeVerifier: verifier, http, host,
          trialStage: trial ? stateFields.expectedAccountId ? "collection" : "identity" : undefined });
        const ctx = { connection: { id: stateFields.expectedConnectionId || "pending", tenantId: op.tenant_id, externalAccountId: stateFields.expectedAccountId || "pending", host }, credentials: tokens.credentials, http };
        if (adapter.oauth.listAccounts) {
          const returned = await adapter.oauth.listAccounts(ctx);
          validateAccountChoices(adapter, returned, host);
          const accounts = trial ? returned.filter(a => a.externalAccountId === trial.account_id) : returned;
          if (!stateFields.expectedAccountId && accounts.length > 1) {
            const id = randomUUID();
            const choices = accounts.map(account => ({ id: randomUUID(), externalAccountId: account.externalAccountId, displayName: account.displayName.slice(0, 200) }));
            const grantedTokens = tokens;
            return W(async tx => {
              const credentialCiphertext = seal({ credentials: JSON.stringify(grantedTokens.credentials), expiresAt: grantedTokens.expiresAt ?? "", host: host ?? "", ...stateFields }, accountSelectionBinding({ id, tenant_id: op.tenant_id, provider: op.provider, researcher_id: op.requested_by }), workerPublicKey(keys));
              const row = (await tx.query("insert into research.oauth_account_selections(id,tenant_id,provider,researcher_id,choices,credential_ciphertext) values ($1,$2,$3,$4,$5,$6) returning expires_at", [id, op.tenant_id, op.provider, op.requested_by, JSON.stringify(choices), credentialCiphertext])).rows[0];
              await audit(tx, op.requested_by, op.tenant_id, "oauth_account_selection_required", id, { provider: op.provider, choices: choices.length });
              return { status: "account_selection_required", accountSelection: { id, choices, expires_at: row.expires_at } };
            });
          }
          const account = stateFields.expectedAccountId ? accounts.find(a => a.externalAccountId === stateFields.expectedAccountId) : accounts[0];
          if (!account) throw new AuthorizationRequired("The OAuth grant does not authorize the selected account");
          ctx.connection.externalAccountId = account.externalAccountId;
        }
        const identity = await adapter.validate(ctx);
        checkIdentity(adapter, identity, host);
        if (stateFields.expectedAccountId && identity.externalAccountId !== stateFields.expectedAccountId) throw new AuthorizationRequired("Reauthorization returned a different provider account");
        const grantedTokens = tokens;
        return W(async tx => {
          await assertExpectedAccount(tx, op, stateFields, host, true);
          const policy = await loadPolicy(tx);
          assertTrialOperation(policy, op.kind);
          assertTrialAccount(policy, identity.externalAccountId, stateFields.expectedConnectionId);
          return storeConnection(tx, op.requested_by, op.tenant_id, adapter, identity, grantedTokens.credentials, host, keys, grantedTokens.expiresAt);
        });
      } catch (e) {
        await rejected(e);
        if (tokens) await W(tx => audit(tx, op.requested_by, op.tenant_id, "oauth_grant_abandoned", op.id, { provider: op.provider, reason: "exchanged grant was not stored; provider-side grant may require manual revocation" }));
        throw e;
      }
    }
    case "oauth_select": {
      if (!adapter.oauth?.listAccounts) throw new ResearchError("Provider does not support account selection", "unsupported", 422);
      const selection = await W(async tx => (await tx.query("select * from research.oauth_selection_secret($1,$2)", [op.id, op.lease_token])).rows[0]);
      const pending = open(selection.credential_ciphertext, accountSelectionBinding(selection), keys);
      const choice = selection.choices.find((c: { id: string }) => c.id === op.params.choice_id);
      const host = validateConnectionHost(m, pending.host || null);
      await W(tx => assertExpectedAccount(tx, op, pending, host));
      const credentials = JSON.parse(pending.credentials) as Credentials;
      const ctx = ctxFor(adapter, transport, credentials, { id: pending.expectedConnectionId || "pending", tenantId: op.tenant_id, externalAccountId: choice.externalAccountId, host });
      const accounts = await adapter.oauth.listAccounts(ctx);
      validateAccountChoices(adapter, accounts, host);
      if (!accounts.some(a => a.externalAccountId === choice.externalAccountId)) throw new AuthorizationRequired("The selected account is no longer authorized by this OAuth grant");
      const identity = await adapter.validate(ctx);
      checkIdentity(adapter, identity, host);
      if (identity.externalAccountId !== choice.externalAccountId) throw new AuthorizationRequired("Provider validation returned a different account");
      return W(async tx => {
        const stillPending = (await tx.query("select id from research.oauth_account_selections where id=$1 and consumed_at is null and expires_at > now() for update", [selection.id])).rowCount;
        if (!stillPending) throw new AccessDenied("OAuth account selection has expired or was already used");
        await assertExpectedAccount(tx, op, pending, host, true);
        const result = await storeConnection(tx, op.requested_by, op.tenant_id, adapter, identity, credentials, host, keys, pending.expiresAt || undefined);
        await tx.query("update research.oauth_account_selections set credential_ciphertext=null, consumed_at=now() where id=$1", [selection.id]);
        await audit(tx, op.requested_by, op.tenant_id, "oauth_account_selected", selection.id, { account: identity.externalAccountId, connection: result.connection.id });
        return result;
      });
    }
    case "health": {
      const ctx = await storedContext();
      const flag = (reason: string) => W((tx) => tx.query("update research.connections set status = 'authorization_required', status_reason = $2, updated_at = now() where id = $1 and status = 'active' and credential_epoch = $3", [conn.id, reason, conn.credential_epoch]));
      try {
        const identity = await adapter.validate(ctx);
        try { checkIdentity(adapter, identity, conn.account_host ?? null); } catch (e) { await flag((e as Error).message); return { ok: false, detail: (e as Error).message }; }
        if (identity.externalAccountId !== conn.external_account_id) { await flag("credentials now belong to a different account"); return { ok: false, detail: "credentials now belong to a different provider account" }; }
        await assertCurrent();
        await W((tx) => tx.query("update research.connections set last_validated_at = now(), granted_permissions = $2, updated_at = now() where id = $1 and status = 'active' and credential_epoch = $3", [conn.id, identity.grantedPermissions, conn.credential_epoch]));
        return adapter.health ? await adapter.health(ctx) : { ok: true, detail: "credentials valid" };
      } catch (e) {
        if (e instanceof AuthorizationRequired) { await flag(e.message); return { ok: false, detail: "authorization required" }; }
        if (e instanceof TransientProviderError || e instanceof RateLimited) throw new Retry(e);
        return { ok: false, detail: e instanceof ResearchError ? e.message : "health check failed" };
      }
    }
    case "discover": {
      if (!adapter.discoverDatasets) throw new ResearchError("this adapter does not discover datasets", "unsupported", 422);
      const found = await adapter.discoverDatasets(await storedContext());
      if (!Array.isArray(found) || found.length > 500) throw new InvalidProviderResponse("discovery must return at most 500 dataset descriptors");
      const statics = new Set(m.datasets.map((d) => d.key));
      const seen = new Set<string>();
      for (const d of found) {
        const p = validateDataset(d);
        if (statics.has(d.key) || seen.has(d.key)) p.push(`discovered dataset ${d.key} duplicates another dataset`);
        if (p.length) throw new InvalidProviderResponse(`invalid discovered dataset: ${p.join("; ")}`);
        seen.add(d.key);
      }
      return W(async (tx) => {
        const u = await tx.query("update research.connections set discovered_datasets = $2, updated_at = now() where id = $1 and status = 'active' and credential_epoch = $3", [conn.id, JSON.stringify(found), conn.credential_epoch]);
        if (!u.rowCount) throw inactive();
        await audit(tx, op.requested_by, op.tenant_id, "datasets_discovered", conn.id, { count: found.length });
        return { datasets: found };
      });
    }
    case "fetch_document": {
      const rec = await W(async (tx) => (await tx.query(
        `select r.id, r.external_id, r.tenant_id, r.connection_id, d.dataset_key from research.source_records r join research.datasets d on d.id = r.dataset_id
          where r.id = $1 and r.connection_id = $2 and r.tenant_id = $3`, [op.params?.record_id, conn.id, op.tenant_id])).rows[0]);
      if (!rec) throw new AccessDenied();
      if (!adapter.fetchDocument) throw new ResearchError("document retrieval is not available for this connection", "unsupported", 422);
      const doc = await adapter.fetchDocument(await storedContext(), { dataset: rec.dataset_key, externalId: rec.external_id });
      if (!doc) return null;
      if (!(doc.bytes instanceof Uint8Array)) throw new InvalidProviderResponse("documents must be returned as bytes");
      const bytes = Buffer.from(doc.bytes.buffer, doc.bytes.byteOffset, doc.bytes.byteLength);
      if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES) throw new InvalidProviderResponse(`document size ${bytes.length} outside 1..${MAX_DOCUMENT_BYTES} bytes`);
      const digest = sha256(bytes);
      if (doc.checksum) {
        const got = createHash(doc.checksum.algorithm).update(bytes).digest("hex");
        if (got !== doc.checksum.value.toLowerCase()) throw new InvalidProviderResponse(`document ${doc.checksum.algorithm} checksum does not match the provider's`);
      }
      if (doc.mediaType === "application/pdf" && bytes.toString("latin1", 0, 5) !== "%PDF-") throw new InvalidProviderResponse("provider document is not a PDF");
      return W(async (tx) => {
        // Fence: nothing is stored for a connection disconnected while the document was in flight.
        if (!(await tx.query("select 1 from research.connections where id = $1 and status = 'active' and credential_epoch = $2 for share", [conn.id, conn.credential_epoch])).rowCount) throw inactive();
        const row = (await tx.query(
          `insert into research.documents(tenant_id, connection_id, record_id, filename, media_type, sha256, byte_size, content, origin, provenance, extraction_status, extraction_notes, uploaded_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8,'provider',$9,'not_extracted',$10,$11)
           on conflict (connection_id, sha256) do nothing returning id`,
          [rec.tenant_id, rec.connection_id, rec.id, doc.filename.replace(/[^\w.\-]/g, "_").slice(0, 200), doc.mediaType, digest, bytes.length, bytes,
            JSON.stringify({ provider: conn.provider, dataset: rec.dataset_key, external_id: rec.external_id, retrieved_at: new Date().toISOString(), provider_checksum: doc.checksum ?? null }),
            JSON.stringify(["Original provider document stored byte-for-byte; content not extracted."]), op.requested_by])).rows[0]
          ?? (await tx.query("select id from research.documents where connection_id = $1 and sha256 = $2", [rec.connection_id, digest])).rows[0];
        await audit(tx, op.requested_by, rec.tenant_id, "document_retrieved", row.id, { record: rec.id, bytes: bytes.length });
        return { documentId: row.id, sha256: digest, bytes: bytes.length };
      });
    }
    case "refresh": {
      if (!adapter.refreshCredentials) throw new ResearchError("this adapter does not refresh credentials", "unsupported", 422);
      const renew = adapter.refreshCredentials;
      const previous = stored();
      const refreshWrite = <T>(fn: (tx: Tx) => Promise<T>) => W(async tx => {
        assertTrialOperation(await loadPolicy(tx), op.kind, conn);
        return fn(tx);
      });
      const renewed = await refreshUnderReservation(opts.db, refreshWrite, conn, { kind: "operation", id: op.id, lease: op.lease_token }, previous,
        async () => renew(ctxFor(adapter, transport, previous, connCtx(conn), await localFor(previous))), async replacement => {
        const identity = await adapter.validate(ctxFor(adapter, transport, replacement, connCtx(conn), await localFor(replacement)));
        checkIdentity(adapter, identity, conn.account_host ?? null);
        if (identity.externalAccountId !== conn.external_account_id) throw new AuthorizationRequired("Refreshed credentials belong to a different provider account");
      }, next => seal(next, connectionBinding(conn), workerPublicKey(keys)), injectedTransport);
      return renewed ? { refreshed: true, expiresAt: renewed.expiresAt ?? null } : { refreshed: true, reused: true };
    }
    case "revoke": {
      let outcome: "revoked" | "not_supported" | "failed" = "not_supported";
      if (adapter.revoke && sec.connection_ciphertext) {
        try { await adapter.revoke(await storedContext()); outcome = "revoked"; }
        catch (e) {
          if (op.attempt < op.max_attempts && !(e instanceof AuthorizationRequired)) throw new Retry(e as Error);
          outcome = "failed"; // recorded for manual provider-side confirmation
        }
      } else if (adapter.revoke) outcome = "failed";
      await asWorkerRole(opts.db, (tx) => tx.query("select research.complete_revoke($1, $2, $3)", [op.id, op.lease_token, outcome]));
      return { revoke: outcome };
    }
    default: throw new ResearchError(`unknown operation ${op.kind}`, "invalid", 400);
  }
}

/**
 * Key rotation: re-seal every stored envelope that is not under the current key. Runs on the worker host
 * (needs the private keys) against the owner connection. Plaintext exists only in this process's memory between
 * open and seal; each row is replaced only if unchanged since read. Reports counts and key ids only.
 */
export async function rekeyConnections(ownerDb: Db, keys = workerKeys()) {
  const pub = workerPublicKey(keys);
  const rows = (await ownerDb.query("select id, tenant_id, provider, external_account_id, credential_ciphertext from research.connections where credential_ciphertext is not null")).rows;
  const out = { keyId: keys.current, rekeyed: 0, alreadyCurrent: 0, unreadable: 0 };
  for (const r of rows) {
    if (envelopeKeyId(r.credential_ciphertext) === keys.current) { out.alreadyCurrent++; continue; }
    let next: string;
    try { next = seal(open(r.credential_ciphertext, connectionBinding(r), keys), connectionBinding(r), pub); } catch { out.unreadable++; continue; }
    out.rekeyed += (await ownerDb.query("update research.connections set credential_ciphertext = $2 where id = $1 and credential_ciphertext = $3", [r.id, next, r.credential_ciphertext])).rowCount ?? 0;
  }
  const selections = (await ownerDb.query("select id, tenant_id, provider, researcher_id, credential_ciphertext from research.oauth_account_selections where credential_ciphertext is not null and consumed_at is null and expires_at > now()")).rows;
  for (const row of selections) {
    if (envelopeKeyId(row.credential_ciphertext) === keys.current) { out.alreadyCurrent++; continue; }
    let next: string;
    try { next = seal(open(row.credential_ciphertext, accountSelectionBinding(row), keys), accountSelectionBinding(row), pub); } catch { out.unreadable++; continue; }
    out.rekeyed += (await ownerDb.query("update research.oauth_account_selections set credential_ciphertext=$2 where id=$1 and credential_ciphertext=$3", [row.id, next, row.credential_ciphertext])).rowCount ?? 0;
  }
  await ownerDb.query("insert into research.audit_events(actor, tenant_id, action, target, detail) values (null, null, 'credentials_rekeyed', $1, $2)", [keys.current, JSON.stringify(out)]);
  return out;
}
