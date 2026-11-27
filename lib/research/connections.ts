import { createHash, randomBytes } from "node:crypto";
import { openCredentials, sealCredentials, withActor, type Db, type Tx } from "./db";
import {
  AccessDenied, AuthorizationRequired, InvalidProviderResponse, ResearchError, RESEARCH_CONTRACT_VERSION, validateDataset,
  type AccountIdentity, type AdapterContext, type Credentials, type LocalConnectorClient, type ResearchAdapter,
} from "./contract";
import { createGuardedHttp, MAX_DOCUMENT_BYTES, pinnedHttpsTransport, validateConnectionHost, type Transport } from "./http";
import { getAdapter } from "./registry";
import { audit } from "./audit";
import { sha256 } from "./json";

const CONN_COLUMNS = "id, tenant_id, provider, adapter_version, contract_version, external_account_id, account_host, display_name, auth_method, granted_permissions, status, status_reason, credential_expires_at, account_metadata, discovered_datasets, last_validated_at, last_success_at, disconnected_at, created_at";

function ctxFor(adapter: ResearchAdapter, transport: Transport, credentials: Credentials, conn: { id: string; tenantId: string; externalAccountId: string; host: string | null }, local?: LocalConnectorClient): AdapterContext {
  const m = adapter.manifest;
  // Local connectors only reach declared read task kinds.
  const guarded: LocalConnectorClient | undefined = local && m.kind === "local_connector" ? {
    submit: async (t) => { if (!m.localTasks?.includes(t.kind)) throw new ResearchError(`local task "${t.kind}" is not a declared read task`, "mutation_blocked", 403); return local.submit(t); },
    status: (id) => local.status(id),
  } : undefined;
  return { connection: conn, credentials, http: createGuardedHttp(m, transport, { connectionHost: conn.host }), local: guarded };
}

/**
 * Identity checks before anything is stored:
 *  - the provider must confirm the same host the researcher entered (host ↔ account binding)
 *  - forbidden permissions (e.g. read_write) refuse the connection
 */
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

async function storeConnection(tx: Tx, actor: string, tenantId: string, adapter: ResearchAdapter, identity: AccountIdentity, credentials: Credentials, host: string | null, expiresAt?: string) {
  const m = adapter.manifest;
  // A reconnect may refresh credentials for the same account on the same host; it can never move an account to another host.
  const row = (await tx.query(
    `insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, account_host, display_name, auth_method, granted_permissions,
        credential_ciphertext, credential_expires_at, account_metadata, last_validated_at, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now(), $13)
     on conflict (tenant_id, provider, external_account_id) do update set status = 'active', status_reason = null, credential_ciphertext = $10,
        credential_expires_at = excluded.credential_expires_at, granted_permissions = excluded.granted_permissions, display_name = excluded.display_name,
        adapter_version = excluded.adapter_version, account_metadata = excluded.account_metadata, last_validated_at = now(), disconnected_at = null, updated_at = now()
     where research.connections.account_host is not distinct from excluded.account_host
     returning ${CONN_COLUMNS}`,
    [tenantId, m.id, m.adapterVersion, RESEARCH_CONTRACT_VERSION, identity.externalAccountId, host, identity.displayName.slice(0, 200), m.auth.method,
      identity.grantedPermissions, sealCredentials(credentials), expiresAt ?? identity.credentialExpiresAt ?? null, JSON.stringify(identity.metadata ?? {}), actor])).rows[0];
  if (!row) throw new ResearchError("This provider account is already connected on a different host.", "host_mismatch", 409);
  const missing = m.auth.requiredPermissions.filter((p) => !identity.grantedPermissions.includes(p));
  await audit(tx, actor, tenantId, "connection_established", row.id, { provider: m.id, account: identity.externalAccountId, host, missing_permissions: missing });
  return { connection: row, missingPermissions: missing, extraPermissions: identity.grantedPermissions.filter((p) => !m.auth.requiredPermissions.includes(p)) };
}

async function assertScope(tx: Tx, tenantId: string, scope: string) {
  if (!(await tx.query("select research.can($1, $2) as ok", [tenantId, scope])).rows[0].ok) throw new AccessDenied();
}

async function rejected(db: Db, actor: string, tenantId: string, provider: string, e: unknown) {
  await withActor(db, actor, (tx) => audit(tx, actor, tenantId, "connection_rejected", provider, { reason: e instanceof ResearchError ? e.code : "error" }));
}

/** API key / token / basic providers: validate against the provider, then store encrypted. */
export async function connectWithCredentials(db: Db, actor: string, input: { tenantId: string; provider: string; credentials: Credentials; host?: string }, transport: Transport = pinnedHttpsTransport, local?: LocalConnectorClient) {
  const adapter = getAdapter(input.provider);
  if (adapter.manifest.auth.method === "oauth2") throw new ResearchError("this provider connects through OAuth", "invalid", 422);
  await withActor(db, actor, (tx) => assertScope(tx, input.tenantId, "manage"));
  const host = validateConnectionHost(adapter.manifest, input.host);
  const creds = Object.fromEntries(Object.entries(input.credentials ?? {}).filter(([, v]) => typeof v === "string").map(([k, v]) => [k.slice(0, 64), String(v).slice(0, 4096)]));
  let identity: AccountIdentity;
  try {
    identity = await adapter.validate(ctxFor(adapter, transport, creds, { id: "pending", tenantId: input.tenantId, externalAccountId: "pending", host }, local));
    checkIdentity(adapter, identity, host);
  } catch (e) {
    await rejected(db, actor, input.tenantId, input.provider, e);
    if (e instanceof AuthorizationRequired) throw new ResearchError("The provider rejected these credentials.", "authorization_required", 401);
    throw e;
  }
  return withActor(db, actor, (tx) => storeConnection(tx, actor, input.tenantId, adapter, identity, creds, host));
}

const b64url = (b: Buffer) => b.toString("base64url");

export async function beginOAuth(db: Db, actor: string, input: { tenantId: string; provider: string; redirectUri: string; host?: string }) {
  const adapter = getAdapter(input.provider);
  if (!adapter.oauth) throw new ResearchError("provider does not support OAuth", "unsupported", 422);
  const host = validateConnectionHost(adapter.manifest, input.host);
  const state = b64url(randomBytes(24)), verifier = b64url(randomBytes(32));
  await withActor(db, actor, async (tx) => {
    await assertScope(tx, input.tenantId, "manage");
    await tx.query(`insert into research.oauth_states(state_hash, tenant_id, provider, researcher_id, verifier_ciphertext, expires_at) values ($1,$2,$3,$4,$5, now() + interval '10 minutes')`,
      [sha256(state), input.tenantId, input.provider, actor, sealCredentials({ verifier, redirectUri: input.redirectUri, host: host ?? "" })]);
  });
  return { url: adapter.oauth.authorizationUrl({ state, redirectUri: input.redirectUri, codeChallenge: b64url(createHash("sha256").update(verifier).digest()), host }), state };
}

/** State is single-use, expires in 10 minutes and is bound to the researcher, tenant, provider and host that started it. */
export async function completeOAuth(db: Db, actor: string, input: { state: string; code: string }, transport: Transport = pinnedHttpsTransport) {
  const st = await withActor(db, actor, async (tx) => (await tx.query(
    `update research.oauth_states set consumed_at = now() where state_hash = $1 and researcher_id = $2 and consumed_at is null and expires_at > now()
     returning tenant_id, provider, verifier_ciphertext`, [sha256(String(input.state)), actor])).rows[0]);
  if (!st) throw new ResearchError("OAuth state is invalid, expired or already used", "invalid_state", 400);
  const adapter = getAdapter(st.provider);
  const { verifier, redirectUri, host: hostText } = openCredentials(st.verifier_ciphertext);
  const host = validateConnectionHost(adapter.manifest, hostText || null);
  const http = createGuardedHttp(adapter.manifest, transport, { connectionHost: host });
  let identity: AccountIdentity, tokens: { credentials: Credentials; expiresAt?: string };
  try {
    tokens = await adapter.oauth!.exchangeCode({ code: String(input.code), redirectUri, codeVerifier: verifier, http, host });
    identity = await adapter.validate({ connection: { id: "pending", tenantId: st.tenant_id, externalAccountId: "pending", host }, credentials: tokens.credentials, http });
    checkIdentity(adapter, identity, host);
  } catch (e) {
    await rejected(db, actor, st.tenant_id, st.provider, e);
    throw e;
  }
  return withActor(db, actor, (tx) => storeConnection(tx, actor, st.tenant_id, adapter, identity, tokens.credentials, host, tokens.expiresAt));
}

/**
 * Decrypts credentials for connection lifecycle operations. Interim: runs in the web process under research_worker.
 * Before live merchant research this moves behind the worker (docs/integrations/research/15-credential-isolation.md).
 */
async function credentialsFor(db: Db, actor: string, connectionId: string) {
  return withActor(db, actor, async (tx) => {
    const c = (await tx.query(`select ${CONN_COLUMNS} from research.connections where id = $1`, [connectionId])).rows[0];
    if (!c) throw new AccessDenied();
    const canImport = (await tx.query("select research.can($1, 'import') as ok", [c.tenant_id])).rows[0].ok;
    const secret = c.status === "active" && canImport ? (await tx.query("select research.connection_secret($1) as s", [connectionId])).rows[0].s : null;
    return { c, credentials: secret ? openCredentials(secret) : null };
  }, "research_worker");
}
const connCtx = (c: any) => ({ id: c.id, tenantId: c.tenant_id, externalAccountId: c.external_account_id, host: c.account_host ?? null });

/** Stops all collection immediately, attempts provider-side revocation where supported, and destroys stored credentials. */
export async function disconnect(db: Db, actor: string, connectionId: string, transport: Transport = pinnedHttpsTransport) {
  const { c, credentials } = await credentialsFor(db, actor, connectionId);
  let revoke = "not_supported";
  const adapter = getAdapter(c.provider);
  if (adapter.revoke && credentials) {
    try { await adapter.revoke(ctxFor(adapter, transport, credentials, connCtx(c))); revoke = "revoked"; }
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
  const ctx = ctxFor(adapter, transport, credentials, connCtx(c));
  const flag = (reason: string) => withActor(db, actor, (tx) => tx.query("update research.connections set status = 'authorization_required', status_reason = $2, updated_at = now() where id = $1", [c.id, reason]));
  try {
    const identity = await adapter.validate(ctx);
    try { checkIdentity(adapter, identity, c.account_host ?? null); } catch (e) { await flag((e as Error).message); return { ok: false, detail: (e as Error).message }; }
    if (identity.externalAccountId !== c.external_account_id) { await flag("credentials now belong to a different account"); return { ok: false, detail: "credentials now belong to a different provider account" }; }
    await withActor(db, actor, (tx) => tx.query("update research.connections set last_validated_at = now(), granted_permissions = $2, updated_at = now() where id = $1", [c.id, identity.grantedPermissions]));
    return adapter.health ? adapter.health(ctx) : { ok: true, detail: "credentials valid" };
  } catch (e) {
    if (e instanceof AuthorizationRequired) { await flag(e.message); return { ok: false, detail: "authorization required" }; }
    return { ok: false, detail: e instanceof ResearchError ? e.message : "health check failed" };
  }
}

/** Account-dependent datasets. Each discovered descriptor is validated and must not shadow a static dataset. */
export async function discoverDatasets(db: Db, actor: string, connectionId: string, transport: Transport = pinnedHttpsTransport, local?: LocalConnectorClient) {
  const { c, credentials } = await credentialsFor(db, actor, connectionId);
  const adapter = getAdapter(c.provider);
  if (!adapter.discoverDatasets) throw new ResearchError("this adapter does not discover datasets", "unsupported", 422);
  if (!credentials) throw new ResearchError(`connection is ${c.status}`, "connection_inactive", 409);
  const found = await adapter.discoverDatasets(ctxFor(adapter, transport, credentials, connCtx(c), local));
  if (!Array.isArray(found) || found.length > 500) throw new InvalidProviderResponse("discovery must return at most 500 dataset descriptors");
  const statics = new Set(adapter.manifest.datasets.map((d) => d.key));
  const keys = new Set<string>();
  for (const d of found) {
    const p = validateDataset(d);
    if (statics.has(d.key) || keys.has(d.key)) p.push(`discovered dataset ${d.key} duplicates another dataset`);
    if (p.length) throw new InvalidProviderResponse(`invalid discovered dataset: ${p.join("; ")}`);
    keys.add(d.key);
  }
  return withActor(db, actor, async (tx) => {
    await tx.query("update research.connections set discovered_datasets = $2, updated_at = now() where id = $1", [c.id, JSON.stringify(found)]);
    await audit(tx, actor, c.tenant_id, "datasets_discovered", c.id, { count: found.length });
    return { datasets: found };
  });
}

/**
 * Retrieve a provider document for a stored record and keep the exact original bytes.
 * Bounded size; provider checksum (when given) must match; PDFs must start with %PDF-.
 */
export async function fetchProviderDocument(db: Db, actor: string, recordId: string, transport: Transport = pinnedHttpsTransport) {
  const rec = await withActor(db, actor, async (tx) => (await tx.query(
    `select r.id, r.external_id, r.tenant_id, r.connection_id, d.dataset_key from research.source_records r join research.datasets d on d.id = r.dataset_id where r.id = $1`, [recordId])).rows[0]);
  if (!rec) throw new AccessDenied();
  const { c, credentials } = await credentialsFor(db, actor, rec.connection_id);
  const adapter = getAdapter(c.provider);
  if (!adapter.fetchDocument || !credentials) throw new ResearchError("document retrieval is not available for this connection", "unsupported", 422);
  const doc = await adapter.fetchDocument(ctxFor(adapter, transport, credentials, connCtx(c)), { dataset: rec.dataset_key, externalId: rec.external_id });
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
  return withActor(db, actor, async (tx) => {
    const row = (await tx.query(
      `insert into research.documents(tenant_id, connection_id, record_id, filename, media_type, sha256, byte_size, content, origin, provenance, extraction_status, extraction_notes, uploaded_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'provider',$9,'not_extracted',$10,$11)
       on conflict (connection_id, sha256) do nothing returning id`,
      [rec.tenant_id, rec.connection_id, rec.id, doc.filename.replace(/[^\w.\-]/g, "_").slice(0, 200), doc.mediaType, digest, bytes.length, bytes,
        JSON.stringify({ provider: c.provider, dataset: rec.dataset_key, external_id: rec.external_id, retrieved_at: new Date().toISOString(), provider_checksum: doc.checksum ?? null }),
        JSON.stringify(["Original provider document stored byte-for-byte; content not extracted."]), actor])).rows[0]
      ?? (await tx.query("select id from research.documents where connection_id = $1 and sha256 = $2", [rec.connection_id, digest])).rows[0];
    await audit(tx, actor, rec.tenant_id, "document_retrieved", row.id, { record: rec.id, bytes: bytes.length });
    return { documentId: row.id, sha256: digest, bytes: bytes.length };
  });
}
