import { createHash, randomBytes } from "node:crypto";
import { openCredentials, sealCredentials, withActor, type Db, type Tx } from "./db";
import { AccessDenied, AuthorizationRequired, ResearchError, RESEARCH_CONTRACT_VERSION, type AccountIdentity, type Credentials, type ResearchAdapter } from "./contract";
import { createGuardedHttp, pinnedHttpsTransport, type Transport } from "./http";
import { getAdapter } from "./registry";
import { audit } from "./audit";
import { sha256 } from "./json";

const CONN_COLUMNS = "id, tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, granted_permissions, status, status_reason, credential_expires_at, account_metadata, last_validated_at, last_success_at, disconnected_at, created_at";

function ctxFor(adapter: ResearchAdapter, transport: Transport, credentials: Credentials, conn: { id: string; tenantId: string; externalAccountId: string }) {
  return { connection: conn, credentials, http: createGuardedHttp(adapter.manifest, transport) };
}

async function storeConnection(tx: Tx, actor: string, tenantId: string, adapter: ResearchAdapter, identity: AccountIdentity, credentials: Credentials, expiresAt?: string) {
  const m = adapter.manifest;
  const row = (await tx.query(
    `insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, granted_permissions,
        credential_ciphertext, credential_expires_at, account_metadata, last_validated_at, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now(), $12)
     on conflict (tenant_id, provider, external_account_id) do update set status = 'active', status_reason = null, credential_ciphertext = $9,
        credential_expires_at = excluded.credential_expires_at, granted_permissions = excluded.granted_permissions, display_name = excluded.display_name,
        adapter_version = excluded.adapter_version, account_metadata = excluded.account_metadata, last_validated_at = now(), disconnected_at = null, updated_at = now()
     returning ${CONN_COLUMNS}`,
    [tenantId, m.id, m.adapterVersion, RESEARCH_CONTRACT_VERSION, identity.externalAccountId, identity.displayName.slice(0, 200), m.auth.method,
      identity.grantedPermissions, sealCredentials(credentials), expiresAt ?? identity.credentialExpiresAt ?? null, JSON.stringify(identity.metadata ?? {}), actor])).rows[0];
  const missing = m.auth.requiredPermissions.filter((p) => !identity.grantedPermissions.includes(p));
  await audit(tx, actor, tenantId, "connection_established", row.id, { provider: m.id, account: identity.externalAccountId, missing_permissions: missing });
  return { connection: row, missingPermissions: missing, extraPermissions: identity.grantedPermissions.filter((p) => !m.auth.requiredPermissions.includes(p)) };
}

async function assertScope(tx: Tx, tenantId: string, scope: string) {
  if (!(await tx.query("select research.can($1, $2) as ok", [tenantId, scope])).rows[0].ok) throw new AccessDenied();
}

/** API key / token providers: validate against the provider, then store encrypted. */
export async function connectWithCredentials(db: Db, actor: string, input: { tenantId: string; provider: string; credentials: Credentials }, transport: Transport = pinnedHttpsTransport) {
  const adapter = getAdapter(input.provider);
  if (adapter.manifest.auth.method === "oauth2") throw new ResearchError("this provider connects through OAuth", "invalid", 422);
  await withActor(db, actor, (tx) => assertScope(tx, input.tenantId, "manage"));
  const creds = Object.fromEntries(Object.entries(input.credentials ?? {}).filter(([, v]) => typeof v === "string").map(([k, v]) => [k.slice(0, 64), String(v).slice(0, 4096)]));
  let identity: AccountIdentity;
  try { identity = await adapter.validate(ctxFor(adapter, transport, creds, { id: "pending", tenantId: input.tenantId, externalAccountId: "pending" })); }
  catch (e) {
    await withActor(db, actor, (tx) => audit(tx, actor, input.tenantId, "connection_rejected", input.provider, { reason: e instanceof ResearchError ? e.code : "error" }));
    if (e instanceof AuthorizationRequired) throw new ResearchError("The provider rejected these credentials.", "authorization_required", 401);
    throw e;
  }
  return withActor(db, actor, (tx) => storeConnection(tx, actor, input.tenantId, adapter, identity, creds));
}

const b64url = (b: Buffer) => b.toString("base64url");

export async function beginOAuth(db: Db, actor: string, input: { tenantId: string; provider: string; redirectUri: string }) {
  const adapter = getAdapter(input.provider);
  if (!adapter.oauth) throw new ResearchError("provider does not support OAuth", "unsupported", 422);
  const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(32));
  await withActor(db, actor, async (tx) => {
    await assertScope(tx, input.tenantId, "manage");
    await tx.query(`insert into research.oauth_states(state_hash, tenant_id, provider, researcher_id, verifier_ciphertext, expires_at) values ($1,$2,$3,$4,$5, now() + interval '10 minutes')`,
      [sha256(state), input.tenantId, input.provider, actor, sealCredentials({ verifier, redirectUri: input.redirectUri })]);
  });
  return { url: adapter.oauth.authorizationUrl({ state, redirectUri: input.redirectUri, codeChallenge: b64url(createHash("sha256").update(verifier).digest()) }), state };
}

/** State is single-use, expires in 10 minutes and is bound to the researcher, tenant and provider that started it. */
export async function completeOAuth(db: Db, actor: string, input: { state: string; code: string }, transport: Transport = pinnedHttpsTransport) {
  const st = await withActor(db, actor, async (tx) => (await tx.query(
    `update research.oauth_states set consumed_at = now() where state_hash = $1 and researcher_id = $2 and consumed_at is null and expires_at > now()
     returning tenant_id, provider, verifier_ciphertext`, [sha256(String(input.state)), actor])).rows[0]);
  if (!st) throw new ResearchError("OAuth state is invalid, expired or already used", "invalid_state", 400);
  const adapter = getAdapter(st.provider);
  const { verifier, redirectUri } = openCredentials(st.verifier_ciphertext);
  const http = createGuardedHttp(adapter.manifest, transport);
  const tokens = await adapter.oauth!.exchangeCode({ code: String(input.code), redirectUri, codeVerifier: verifier, http });
  const identity = await adapter.validate({ connection: { id: "pending", tenantId: st.tenant_id, externalAccountId: "pending" }, credentials: tokens.credentials, http });
  return withActor(db, actor, (tx) => storeConnection(tx, actor, st.tenant_id, adapter, identity, tokens.credentials, tokens.expiresAt));
}

async function credentialsFor(db: Db, actor: string, connectionId: string) {
  return withActor(db, actor, async (tx) => {
    const c = (await tx.query(`select ${CONN_COLUMNS} from research.connections where id = $1`, [connectionId])).rows[0];
    if (!c) throw new AccessDenied();
    const canImport = (await tx.query("select research.can($1, 'import') as ok", [c.tenant_id])).rows[0].ok;
    const secret = c.status === "active" && canImport ? (await tx.query("select research.connection_secret($1) as s", [connectionId])).rows[0].s : null;
    return { c, credentials: secret ? openCredentials(secret) : null };
  }, "research_worker");
}

/** Stops all collection immediately, attempts provider-side revocation where supported, and destroys stored credentials. */
export async function disconnect(db: Db, actor: string, connectionId: string, transport: Transport = pinnedHttpsTransport) {
  const { c, credentials } = await credentialsFor(db, actor, connectionId);
  let revoke = "not_supported";
  const adapter = getAdapter(c.provider);
  if (adapter.revoke && credentials) {
    try { await adapter.revoke(ctxFor(adapter, transport, credentials, { id: c.id, tenantId: c.tenant_id, externalAccountId: c.external_account_id })); revoke = "revoked"; }
    catch { revoke = "revoke_failed"; }
  }
  return withActor(db, actor, async (tx) => {
    await assertScope(tx, c.tenant_id, "manage");
    await tx.query(`update research.connections set status = 'disconnected', status_reason = $2, credential_ciphertext = null, disconnected_at = now(), updated_at = now() where id = $1`, [connectionId, `disconnected by researcher (${revoke})`]);
    await tx.query(`update research.import_runs set status = 'cancelled', finished_at = now(), error = 'connection disconnected' where connection_id = $1 and status = 'queued'`, [connectionId]);
    await tx.query(`update research.import_runs set cancel_requested = true where connection_id = $1 and status = 'running'`, [connectionId]);
    await audit(tx, actor, c.tenant_id, "connection_disconnected", connectionId, { revoke });
    return { status: "disconnected", revoke };
  });
}

export async function checkHealth(db: Db, actor: string, connectionId: string, transport: Transport = pinnedHttpsTransport) {
  const { c, credentials } = await credentialsFor(db, actor, connectionId);
  if (!credentials) return { ok: false, detail: `connection is ${c.status}` };
  const adapter = getAdapter(c.provider);
  const ctx = ctxFor(adapter, transport, credentials, { id: c.id, tenantId: c.tenant_id, externalAccountId: c.external_account_id });
  try {
    const identity = await adapter.validate(ctx);
    if (identity.externalAccountId !== c.external_account_id) {
      await withActor(db, actor, (tx) => tx.query("update research.connections set status = 'authorization_required', status_reason = 'credentials now belong to a different account', updated_at = now() where id = $1", [c.id]));
      return { ok: false, detail: "credentials now belong to a different provider account" };
    }
    await withActor(db, actor, (tx) => tx.query("update research.connections set last_validated_at = now(), granted_permissions = $2, updated_at = now() where id = $1", [c.id, identity.grantedPermissions]));
    return adapter.health ? adapter.health(ctx) : { ok: true, detail: "credentials valid" };
  } catch (e) {
    if (e instanceof AuthorizationRequired) {
      await withActor(db, actor, (tx) => tx.query("update research.connections set status = 'authorization_required', status_reason = $2, updated_at = now() where id = $1", [c.id, e.message]));
      return { ok: false, detail: "authorization required" };
    }
    return { ok: false, detail: e instanceof ResearchError ? e.message : "health check failed" };
  }
}

/** Retrieve a provider document for a stored record (where the adapter supports it) and keep the original bytes. */
export async function fetchProviderDocument(db: Db, actor: string, recordId: string, transport: Transport = pinnedHttpsTransport) {
  const rec = await withActor(db, actor, async (tx) => (await tx.query(
    `select r.id, r.external_id, r.tenant_id, r.connection_id, d.dataset_key from research.source_records r join research.datasets d on d.id = r.dataset_id where r.id = $1`, [recordId])).rows[0]);
  if (!rec) throw new AccessDenied();
  const { c, credentials } = await credentialsFor(db, actor, rec.connection_id);
  const adapter = getAdapter(c.provider);
  if (!adapter.fetchDocument || !credentials) throw new ResearchError("document retrieval is not available for this connection", "unsupported", 422);
  const doc = await adapter.fetchDocument(ctxFor(adapter, transport, credentials, { id: c.id, tenantId: c.tenant_id, externalAccountId: c.external_account_id }), { dataset: rec.dataset_key, externalId: rec.external_id });
  if (!doc) return null;
  const bytes = Buffer.from(doc.bytes);
  if (doc.mediaType === "application/pdf" && bytes.toString("latin1", 0, 5) !== "%PDF-") throw new ResearchError("provider document is not a PDF", "invalid_response", 502);
  return withActor(db, actor, async (tx) => {
    const row = (await tx.query(
      `insert into research.documents(tenant_id, connection_id, record_id, filename, media_type, sha256, byte_size, content, origin, provenance, extraction_status, extraction_notes, uploaded_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'provider',$9,'not_extracted',$10,$11)
       on conflict (connection_id, sha256) do nothing returning id`,
      [rec.tenant_id, rec.connection_id, rec.id, doc.filename.replace(/[^\w.\-]/g, "_").slice(0, 200), doc.mediaType, sha256(bytes), bytes.length, bytes,
        JSON.stringify({ provider: c.provider, dataset: rec.dataset_key, external_id: rec.external_id, retrieved_at: new Date().toISOString() }),
        JSON.stringify(["Original provider document stored; content not extracted."]), actor])).rows[0]
      ?? (await tx.query("select id from research.documents where connection_id = $1 and sha256 = $2", [rec.connection_id, sha256(bytes)])).rows[0];
    await audit(tx, actor, rec.tenant_id, "document_retrieved", row.id, { record: rec.id });
    return { documentId: row.id };
  });
}
