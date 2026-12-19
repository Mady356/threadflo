import { createHash, randomBytes, randomUUID } from "node:crypto";
import { withActor, type Db, type Tx } from "./db";
import { AccessDenied, ResearchError, type Credentials } from "./contract";
import { validateConnectionHost } from "./http";
import { getAdapter } from "./registry";
import { sha256 } from "./json";
import { assertProviderPermitted, liveStatus } from "./gate";
import { oauthBinding, operationBinding, seal } from "./sealing";
import { parseOAuthCallback } from "./oauth-callback";
import { assertReportCredentialsPrepared, assertNoPendingReportConnection, assertReportConnectionSnapshot, isReportCohortProvider, lockReportAccount } from "./logistics-report-attestation";

/**
 * Web-tier connection lifecycle. The web process can seal (public key) and queue; it never opens a credential,
 * never calls a provider with stored credentials and holds submitted plaintext only until it is sealed.
 * Every provider call happens in the worker (lib/research/operations.ts).
 */
export type OpKind = "connect" | "oauth_connect" | "oauth_select" | "health" | "discover" | "fetch_document" | "refresh";
const SCOPE: Record<OpKind, "manage" | "import"> = { connect: "manage", oauth_connect: "manage", oauth_select: "manage", health: "import", discover: "import", fetch_document: "import", refresh: "import" };
const OP_COLUMNS = "id, tenant_id, connection_id, provider, kind, status, result, error, error_code, attempt, max_attempts, created_at, finished_at";

async function assertScope(tx: Tx, tenantId: string, scope: string) {
  if (!(await tx.query("select research.can($1, $2) as ok", [tenantId, scope])).rows[0].ok) throw new AccessDenied();
}

async function insertOp(tx: Tx, actor: string, op: { id?: string; tenantId: string; connectionId: string | null; provider: string; kind: OpKind; params?: object; sealedInput?: string; idempotencyKey?: string }) {
  const id = op.id ?? randomUUID();
  const row = (await tx.query(
    `insert into research.connection_ops(id, tenant_id, connection_id, provider, kind, required_scope, requested_by, params, sealed_input, idempotency_key)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (tenant_id, idempotency_key) where status in ('queued','running') and idempotency_key is not null do nothing
     returning id, status`,
    [id, op.tenantId, op.connectionId, op.provider, op.kind, SCOPE[op.kind], actor, JSON.stringify(op.params ?? {}), op.sealedInput ?? null, op.idempotencyKey ?? null])).rows[0]
    ?? (await tx.query("select id, status from research.connection_ops where tenant_id = $1 and idempotency_key = $2 and status in ('queued','running')", [op.tenantId, op.idempotencyKey])).rows[0];
  return { operation: row.id as string, status: row.status as string };
}

/** API key / token / basic providers: seal what the researcher submitted and queue validation in the worker. */
export async function requestConnect(db: Db, actor: string, input: { tenantId: string; provider: string; credentials: Credentials; host?: string }) {
  const adapter = getAdapter(input.provider);
  if (adapter.manifest.auth.method === "oauth2") throw new ResearchError("this provider connects through OAuth", "invalid", 422);
  assertProviderPermitted(adapter.manifest);
  if ((input.provider === "shiprocket" || input.provider === "synthetic.shiprocket") &&
    Object.keys(input.credentials ?? {}).some(key => !["access_token", "company_id", "write_access_exception_reference"].includes(key)))
    throw new ResearchError("Shiprocket login values must stay in the transient worker enrollment process; the queue accepts token-only credentials", "invalid_credentials", 422);
  const reportPartition = isReportCohortProvider(input.provider)
    ? assertReportCredentialsPrepared(input.credentials, { actor, tenantId: input.tenantId, provider: input.provider }) : undefined;
  const host = validateConnectionHost(adapter.manifest, input.host);
  const id = randomUUID();
  // Seal immediately; the plaintext object is not stored, logged or returned.
  const sealedInput = seal(
    Object.fromEntries(Object.entries(input.credentials ?? {}).filter(([, v]) => typeof v === "string").map(([k, v]) => [k.slice(0, 64), String(v).slice(0, 4096)])),
    operationBinding({ id, tenant_id: input.tenantId, provider: adapter.manifest.id, requested_by: actor }));
  return withActor(db, actor, async (tx) => {
    await assertScope(tx, input.tenantId, "manage");
    if (reportPartition) {
      await lockReportAccount(tx, input.tenantId, input.provider, reportPartition.accountId);
      await assertReportConnectionSnapshot(tx, input.tenantId, input.provider, reportPartition);
      await assertNoPendingReportConnection(tx, input.tenantId, input.provider, reportPartition.accountId);
    }
    return insertOp(tx, actor, { id, tenantId: input.tenantId, connectionId: null, provider: adapter.manifest.id, kind: "connect", params: { host, ...(reportPartition ? { report_partition: reportPartition } : {}) }, sealedInput });
  });
}

const b64url = (b: Buffer) => b.toString("base64url");

export async function beginOAuth(db: Db, actor: string, input: { tenantId: string; provider: string; redirectUri: string; host?: string; connectionId?: string }) {
  const adapter = getAdapter(input.provider);
  if (!adapter.oauth) throw new ResearchError("provider does not support OAuth", "unsupported", 422);
  assertProviderPermitted(adapter.manifest);
  const host = validateConnectionHost(adapter.manifest, input.host);
  const trialStage = liveStatus().live && (adapter.manifest.id.startsWith("zoho.books.") || adapter.manifest.id === "shopify.research")
    ? input.connectionId ? "collection" : "identity" : undefined;
  const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(32));
  const stateHash = sha256(state);
  // The PKCE verifier is sealed to the worker, which performs the code exchange. The web tier cannot read it back.
  await withActor(db, actor, async (tx) => {
    await assertScope(tx, input.tenantId, "manage");
    let expected: Record<string, string> = {};
    if (input.connectionId) {
      const c = (await tx.query("select id, provider, external_account_id, account_host, credential_epoch, revoke_state from research.connections where id = $1 and tenant_id = $2", [input.connectionId, input.tenantId])).rows[0];
      if (!c || c.provider !== adapter.manifest.id || (c.account_host ?? null) !== host) throw new AccessDenied("Reauthorization must target the existing provider account and host");
      if (c.revoke_state === "pending") throw new ResearchError("Provider revocation is still pending", "revocation_pending", 409);
      expected = { expectedConnectionId: c.id, expectedAccountId: c.external_account_id, expectedEpoch: String(c.credential_epoch) };
    }
    const sealedVerifier = seal({ verifier, redirectUri: input.redirectUri, host: host ?? "", ...expected }, oauthBinding({ state_hash: stateHash, tenant_id: input.tenantId, provider: adapter.manifest.id, researcher_id: actor }));
    await tx.query(`insert into research.oauth_states(state_hash, tenant_id, provider, researcher_id, verifier_ciphertext, expires_at) values ($1,$2,$3,$4,$5, now() + interval '10 minutes')`,
      [stateHash, input.tenantId, adapter.manifest.id, actor, sealedVerifier]);
  });
  return { url: adapter.oauth.authorizationUrl({ state, redirectUri: input.redirectUri, codeChallenge: b64url(createHash("sha256").update(verifier).digest()), host, trialStage }), state };
}

/**
 * OAuth callback. State is single-use, expires in 10 minutes and is bound to the researcher, tenant, provider and host.
 * The authorization code is sealed at once and exchanged by the worker; provider tokens never enter the web process.
 */
export async function completeOAuth(db: Db, actor: string, input: { state: string; code: string; callbackQuery?: string }) {
  if (!input.state || input.state.length > 512 || !input.code || input.code.length > 8192 || (input.callbackQuery?.length ?? 0) > 16384)
    throw new ResearchError("Invalid OAuth callback", "invalid_callback", 400);
  const stateHash = sha256(String(input.state));
  return withActor(db, actor, async (tx) => {
    const st = (await tx.query(
      `update research.oauth_states set consumed_at = now() where state_hash = $1 and researcher_id = $2 and consumed_at is null and expires_at > now()
       returning tenant_id, provider`, [stateHash, actor])).rows[0];
    if (!st) throw new ResearchError("OAuth state is invalid, expired or already used", "invalid_state", 400);
    const adapter = getAdapter(st.provider);
    assertProviderPermitted(adapter.manifest);
    parseOAuthCallback(adapter, input);
    await assertScope(tx, st.tenant_id, "manage");
    const id = randomUUID();
    const sealedInput = seal({ code: input.code, ...(input.callbackQuery ? { callbackQuery: input.callbackQuery } : {}) }, operationBinding({ id, tenant_id: st.tenant_id, provider: st.provider, requested_by: actor }));
    return insertOp(tx, actor, { id, tenantId: st.tenant_id, connectionId: null, provider: st.provider, kind: "oauth_connect", params: { state_hash: stateHash }, sealedInput });
  });
}

/** Only the worker writes choices, after an authenticated provider response. No credentials are exposed here. */
export const listOAuthAccounts = (db: Db, actor: string, tenantId: string) => withActor(db, actor, async tx => {
  await assertScope(tx, tenantId, "manage");
  return (await tx.query("select id, provider, choices, expires_at from research.oauth_account_selections where tenant_id = $1 and researcher_id = $2 and consumed_at is null and expires_at > now() order by created_at", [tenantId, actor])).rows;
});

export async function requestOAuthAccountSelection(db: Db, actor: string, selectionId: string, choiceId: string) {
  return withActor(db, actor, async tx => {
    const s = (await tx.query("select id, tenant_id, provider, choices from research.oauth_account_selections where id = $1 and researcher_id = $2 and consumed_at is null and expires_at > now()", [selectionId, actor])).rows[0];
    if (!s || !s.choices.some((choice: { id: string }) => choice.id === choiceId)) throw new AccessDenied("Choose an account authorized by this OAuth grant");
    await assertScope(tx, s.tenant_id, "manage");
    assertProviderPermitted(getAdapter(s.provider).manifest);
    return insertOp(tx, actor, { tenantId: s.tenant_id, connectionId: null, provider: s.provider, kind: "oauth_select", params: { selection_id: selectionId, choice_id: choiceId }, idempotencyKey: `oauth_select:${selectionId}` });
  });
}

/** Health, discovery, refresh and document retrieval with stored credentials: queued for the worker, deduplicated while live. */
export async function requestOperation(db: Db, actor: string, kind: "health" | "discover" | "refresh" | "fetch_document", connectionId: string, params: { record_id?: string } = {}) {
  return withActor(db, actor, async (tx) => {
    const c = (await tx.query("select id, tenant_id, provider, status from research.connections where id = $1", [connectionId])).rows[0];
    if (!c) throw new AccessDenied();
    await assertScope(tx, c.tenant_id, SCOPE[kind]);
    if (c.provider === "file.upload") throw new ResearchError("uploaded files have no provider connection", "unsupported", 422);
    if (c.status !== "active") throw new ResearchError(`connection is ${c.status}`, "connection_inactive", 409);
    assertProviderPermitted(getAdapter(c.provider).manifest);
    return insertOp(tx, actor, { tenantId: c.tenant_id, connectionId: c.id, provider: c.provider, kind, params, idempotencyKey: `${kind}:${c.id}:${params.record_id ?? ""}` });
  });
}

export const requestHealth = (db: Db, actor: string, connectionId: string) => requestOperation(db, actor, "health", connectionId);
export const requestDiscovery = (db: Db, actor: string, connectionId: string) => requestOperation(db, actor, "discover", connectionId);
export const requestRefresh = (db: Db, actor: string, connectionId: string) => requestOperation(db, actor, "refresh", connectionId);
export async function requestDocument(db: Db, actor: string, recordId: string) {
  const rec = await withActor(db, actor, async (tx) => (await tx.query("select id, connection_id from research.source_records where id = $1", [recordId])).rows[0]);
  if (!rec) throw new AccessDenied();
  return requestOperation(db, actor, "fetch_document", rec.connection_id, { record_id: rec.id });
}

/**
 * Disconnect takes effect immediately and atomically: collection stops, running imports and operations are fenced,
 * queued work is cancelled. Provider-side revocation and destruction of the stored envelope follow in the worker.
 */
export async function disconnect(db: Db, actor: string, connectionId: string): Promise<{ status: "disconnected"; revoke: string; operation: string | null }> {
  try {
    return await withActor(db, actor, async (tx) => (await tx.query("select research.disconnect_connection($1) as r", [connectionId])).rows[0].r);
  } catch (e) {
    if ((e as { code?: string }).code === "42501") throw new AccessDenied();
    throw e;
  }
}

export async function operationStatus(db: Db, actor: string, opId: string) {
  const row = await withActor(db, actor, async (tx) => (await tx.query(`select ${OP_COLUMNS} from research.connection_ops where id = $1`, [opId])).rows[0]);
  if (!row) throw new AccessDenied();
  return row;
}

/** Rebuilds the worker's error for the caller. Stored errors are the worker's own messages, never provider bodies or secrets. */
export function operationError(row: { error: string | null; error_code: string | null; result?: { status?: number } | null }) {
  if (row.error_code === "access_denied") return new AccessDenied(row.error ?? undefined);
  return new ResearchError(row.error ?? "operation failed", row.error_code ?? "operation_failed", row.result?.status ?? 409);
}

/** Waits for the worker. Returns the result, throws the operation's error, or returns null when still pending at the deadline. */
export async function awaitOperation(db: Db, actor: string, opId: string, opts: { timeoutMs?: number; pollMs?: number } = {}) {
  const deadline = Date.now() + (opts.timeoutMs ?? 20_000);
  for (;;) {
    const row = await operationStatus(db, actor, opId);
    if (row.status === "succeeded") return row.result;
    if (row.status === "failed" || row.status === "cancelled") throw operationError(row);
    if (Date.now() >= deadline) return null;
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 250));
  }
}
