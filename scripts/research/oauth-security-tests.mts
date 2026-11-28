/** Separate web/collector PostgreSQL roles; all provider replies and credentials are synthetic. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { startCluster } from "../security-pg17-harness";
const { createResearchPool, migrate, withActor } = await import("../../lib/research/db");
const { generateSealingKeyPair, parsePrivateKeys } = await import("../../lib/research/sealing");
const { RESEARCH_CONTRACT_VERSION, RateLimited } = await import("../../lib/research/contract");
const { registerAdapter } = await import("../../lib/research/registry");
const { beginOAuth, completeOAuth, listOAuthAccounts, requestOAuthAccountSelection, requestRefresh, disconnect, operationStatus } = await import("../../lib/research/connections");
const { workOp, rekeyConnections } = await import("../../lib/research/operations");
const { enqueueRun, workOnce } = await import("../../lib/research/engine");
import type { ResearchAdapter } from "../../lib/research/contract";
import type { Transport } from "../../lib/research/http";
await import("../../lib/research/adapters/index");

const keys = generateSealingKeyPair();
process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = keys.publicKey;
process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = keys.privateKey;
for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_DB_URL", "DATABASE_URL"]) delete process.env[key];
const cluster = await startCluster("research_oauth_security");
if (typeof cluster === "string") { console.error(`BLOCKED: ${cluster}`); process.exit(2); }
const url = (user: string) => `postgresql://${user}@127.0.0.1:${cluster.port}/research_oauth_security`;
const owner = createResearchPool(url("postgres")), web = createResearchPool(url("research_web")), worker = createResearchPool(url("research_collector"));
const q = async (sql: string, args: unknown[] = []) => (await owner.query(sql, args)).rows[0];
let passed = 0;
async function check(name: string, fn: () => Promise<void>) { await fn(); passed++; console.log(`PASS O${String(passed).padStart(2, "0")} ${name}`); }

const accountA = "synthetic-org-A", accountB = "synthetic-org-B";
const tokens = new Map<string, string[]>();
const codes = new Map<string, string[]>();
let refreshedAccounts = [accountA], requests: string[] = [], afterRefresh: (() => Promise<void>) | undefined, rateLimitMs = 0;
const response = (value: unknown) => ({ status: 200, headers: { "content-type": "application/json" }, bytes: Buffer.from(JSON.stringify(value)) });
const transport: Transport = async req => {
  const parsed = new URL(req.url); requests.push(parsed.pathname);
  if (rateLimitMs) { const delay = rateLimitMs; rateLimitMs = 0; throw new RateLimited(delay); }
  if (parsed.pathname === "/token") {
    const body = JSON.parse(req.body!);
    const grant = codes.get(body.code); assert.ok(grant, "one-use fixture code"); codes.delete(body.code);
    const token = `synthetic-oauth-secret-${randomUUID()}`; tokens.set(token, grant);
    return response({ token });
  }
  if (parsed.pathname === "/refresh") {
    const token = `synthetic-refreshed-secret-${randomUUID()}`; tokens.set(token, refreshedAccounts);
    await afterRefresh?.();
    return response({ token });
  }
  if (parsed.pathname === "/revoke") return response({ revoked: true });
  const allowed = tokens.get(req.headers?.authorization ?? "") ?? [];
  if (parsed.pathname === "/accounts") return response({ accounts: allowed.map(externalAccountId => ({ externalAccountId, displayName: `SYNTHETIC ${externalAccountId}`, grantedPermissions: ["read"] })) });
  if (parsed.pathname === "/records") {
    const account = parsed.searchParams.get("account"); assert.ok(account && allowed.includes(account));
    return response({ records: [{ id: `${account}-item`, account }] });
  }
  throw new Error("undeclared fixture request");
};
const adapter: ResearchAdapter = {
  manifest: { id: "synthetic.oauth-selection", displayName: "SYNTHETIC account selection", adapterVersion: "1", contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: true, kind: "api",
    auth: { method: "oauth2", requiredPermissions: ["read"], readOnlyCredentials: "yes" },
    endpoints: [{ host: "oauth-fixture.test", method: "GET", path: "/accounts" }, { host: "oauth-fixture.test", method: "GET", path: "/records", query: ["account"] },
      { host: "oauth-fixture.test", method: "POST", path: "/token", purpose: "auth" }, { host: "oauth-fixture.test", method: "POST", path: "/refresh", purpose: "auth" }, { host: "oauth-fixture.test", method: "POST", path: "/revoke", purpose: "auth" }],
    rateLimit: { requestsPerSecond: 10_000, maxRetries: 2, baseBackoffMs: 1 }, capabilities: { oauth: true, fetchRecord: false, documents: false, health: false, revoke: true, discoverDatasets: false },
    datasets: [{ key: "items", label: "Synthetic account items", objectTypes: ["item"], identity: { field: "id", semantics: "Fixture account id", scope: "account" }, pagination: { kind: "none", maxPageSize: 100, reportsTotal: true }, history: { available: false, note: "fixture" }, incremental: { supported: false, note: "fixture" }, deletion: { semantics: "unknown", note: "fixture" }, listCompleteness: "detail", consistency: "snapshot" }],
    sensitivePaths: [], limitations: ["SYNTHETIC ONLY"] },
  async validate(ctx) {
    const { accounts } = JSON.parse((await ctx.http({ url: "https://oauth-fixture.test/accounts", headers: { authorization: ctx.credentials.token } })).text);
    const account = ctx.connection.externalAccountId === "pending" && accounts.length === 1 ? accounts[0] : accounts.find((a: { externalAccountId: string }) => a.externalAccountId === ctx.connection.externalAccountId);
    if (!account) throw new Error("selected fixture account is not authorized");
    return account;
  },
  async fetchPage(ctx) {
    const body = JSON.parse((await ctx.http({ url: `https://oauth-fixture.test/records?account=${ctx.connection.externalAccountId}`, headers: { authorization: ctx.credentials.token } })).text);
    return { records: body.records.map((r: { id: string }) => ({ objectType: "item", externalId: r.id, payload: r, completeness: "detail" })), nextCursor: null, expectedTotal: body.records.length };
  },
  async refreshCredentials(ctx) { const body = JSON.parse((await ctx.http({ method: "POST", purpose: "auth", url: "https://oauth-fixture.test/refresh" })).text); return { credentials: { token: body.token } }; },
  async revoke(ctx) { await ctx.http({ method: "POST", purpose: "auth", url: "https://oauth-fixture.test/revoke", body: JSON.stringify({ token: ctx.credentials.token }) }); },
  oauth: {
    authorizationUrl: ({ state }) => `https://oauth-fixture.test/authorize?state=${state}`,
    async exchangeCode({ code, http }) { const body = JSON.parse((await http({ method: "POST", purpose: "auth", url: "https://oauth-fixture.test/token", body: JSON.stringify({ code }) })).text); return { credentials: { token: body.token } }; },
    async listAccounts(ctx) { return JSON.parse((await ctx.http({ url: "https://oauth-fixture.test/accounts", headers: { authorization: ctx.credentials.token } })).text).accounts; },
  },
};
registerAdapter(adapter);

try {
  await migrate(owner, { fixtureOnly: true });
  const alice = (await q("insert into research.researchers(external_user_id,display_name) values ('oauth-alice','SYNTHETIC Alice') returning id")).id;
  const bob = (await q("insert into research.researchers(external_user_id,display_name) values ('oauth-bob','SYNTHETIC Bob') returning id")).id;
  const tenant = (await q("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYNTHETIC OAuth','SYNTHETIC-ONLY',now()) returning id")).id;
  for (const actor of [alice, bob]) await q("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'fixture','fixture')", [actor, tenant, ["read", "manage", "import"]]);
  const opts = { db: worker, workerId: "oauth-test-worker", transport };
  const opResult = async (operation: string) => { await workOp(opts); return operationStatus(web, alice, operation); };
  const start = async (accounts = [accountA, accountB], connectionId?: string) => {
    const { state } = await beginOAuth(web, alice, { tenantId: tenant, provider: adapter.manifest.id, redirectUri: "https://research.test/callback", connectionId });
    const code = randomUUID(); codes.set(code, accounts);
    return { state, code };
  };
  const authorize = async (accounts = [accountA, accountB], connectionId?: string) => opResult((await completeOAuth(web, alice, await start(accounts, connectionId))).operation);
  let pending: any, connected: any;

  await check("provider-authenticated multiple accounts remain pending without creating a connection", async () => {
    pending = (await authorize()).result.accountSelection;
    assert.equal(pending.choices.length, 2);
    assert.equal((await q("select count(*)::int as n from research.connections")).n, 0);
    assert.equal((await listOAuthAccounts(web, alice, tenant)).length, 1);
  });
  await check("web and collector cannot read pending credential envelopes directly", async () => {
    for (const db of [web, worker]) await assert.rejects(withActor(db, alice, tx => tx.query("select credential_ciphertext from research.oauth_account_selections"), db === worker ? "research_worker" : "research_app"), { code: "42501" });
  });
  await check("choices are requester-bound and arbitrary account identifiers are refused", async () => {
    assert.deepEqual(await listOAuthAccounts(web, bob, tenant), []);
    await assert.rejects(requestOAuthAccountSelection(web, bob, pending.id, pending.choices[0].id), { code: "access_denied" });
    await assert.rejects(requestOAuthAccountSelection(web, alice, pending.id, accountA), { code: "access_denied" });
  });
  await check("explicit authorized choice establishes a permanently scoped connection", async () => {
    const result = await opResult((await requestOAuthAccountSelection(web, alice, pending.id, pending.choices[0].id)).operation);
    assert.equal(result.status, "succeeded", result.error); connected = result.result.connection;
    assert.equal(connected.external_account_id, accountA);
    assert.equal((await q("select credential_ciphertext is null as wiped, consumed_at is not null as consumed from research.oauth_account_selections where id=$1", [pending.id])).wiped, true);
    await assert.rejects(requestOAuthAccountSelection(web, alice, pending.id, pending.choices[1].id), { code: "access_denied" });
    const { run } = await enqueueRun(web, alice, { connectionId: connected.id, dataset: "items", mode: "full" });
    await workOnce({ ...opts, sleep: async () => undefined });
    assert.equal((await q("select status from research.import_runs where id=$1", [run.id])).status, "completed");
    assert.deepEqual((await owner.query("select external_id from research.source_records")).rows.map(r => r.external_id), [`${accountA}-item`]);
  });
  await check("reauthorization cannot exchange an existing connection for another account", async () => {
    const failed = await authorize([accountB], connected.id);
    assert.equal(failed.status, "failed"); assert.equal(failed.error_code, "authorization_required");
    assert.equal((await q("select count(*)::int as n from research.connections")).n, 1);
    assert.equal((await q("select external_account_id from research.connections where id=$1", [connected.id])).external_account_id, accountA);
  });
  await check("changed reauthorization epoch is refused before authorization-code exchange", async () => {
    const input = await start([accountA], connected.id); await q("update research.connections set credential_epoch=credential_epoch+1 where id=$1", [connected.id]);
    const before = requests.length; const failed = await opResult((await completeOAuth(web, alice, input)).operation);
    assert.equal(failed.error_code, "authorization_required"); assert.equal(requests.length, before);
  });
  await check("duplicate OAuth parameters and untrusted standard callback metadata fail closed", async () => {
    const input = await start([accountA]);
    await assert.rejects(completeOAuth(web, alice, { ...input, callbackQuery: new URLSearchParams({ ...input, organization_id: accountB }).toString() }), { code: "invalid_callback" });
    await assert.rejects(completeOAuth(web, alice, { ...input, callbackQuery: `${new URLSearchParams(input)}&state=${input.state}` }), { code: "invalid_callback" });
  });
  await check("account authorization is independently rechecked when a saved choice is selected", async () => {
    const selection = (await authorize()).result.accountSelection;
    for (const [token, grant] of tokens) if (grant.includes(accountB)) tokens.set(token, [accountA]);
    const failed = await opResult((await requestOAuthAccountSelection(web, alice, selection.id, selection.choices[1].id)).operation);
    assert.equal(failed.status, "failed"); assert.equal(failed.error_code, "authorization_required");
  });
  await check("expired account choices destroy their sealed credentials", async () => {
    const selection = (await authorize()).result.accountSelection;
    await q("update research.oauth_account_selections set expires_at=now()-interval '1 second' where id=$1", [selection.id]);
    await assert.rejects(requestOAuthAccountSelection(web, alice, selection.id, selection.choices[0].id), { code: "access_denied" });
    await workOp(opts);
    assert.equal((await q("select credential_ciphertext is null as wiped from research.oauth_account_selections where id=$1", [selection.id])).wiped, true);
  });
  await check("copied selection ciphertext fails authenticated row binding", async () => {
    const one = (await authorize()).result.accountSelection, two = (await authorize()).result.accountSelection;
    await q("update research.oauth_account_selections set credential_ciphertext=(select credential_ciphertext from research.oauth_account_selections where id=$2) where id=$1", [two.id, one.id]);
    const failed = await opResult((await requestOAuthAccountSelection(web, alice, two.id, two.choices[0].id)).operation);
    assert.equal(failed.error_code, "credential_unreadable");
  });
  await check("refreshed credentials are validated against the permanent account", async () => {
    refreshedAccounts = [accountB];
    const failed = await opResult((await requestRefresh(web, alice, connected.id)).operation);
    assert.equal(failed.status, "failed");
    assert.equal((await q("select external_account_id from research.connections where id=$1", [connected.id])).external_account_id, accountA);
    refreshedAccounts = [accountA];
    const before = requests.length;
    assert.equal((await opResult((await requestRefresh(web, alice, connected.id)).operation)).error_code, "authorization_required");
    assert.equal(requests.length, before, "ambiguous rotation cannot be repeated");
    assert.equal((await authorize([accountA], connected.id)).status, "succeeded");
  });
  await check("hours-long provider waits release the operation lease durably", async () => {
    rateLimitMs = 2 * 60 * 60 * 1000;
    const row = await opResult((await requestRefresh(web, alice, connected.id)).operation);
    assert.equal(row.status, "queued");
    const saved = await q("select lease_token is null as released, extract(epoch from(next_attempt_at-now())) as delay, attempt from research.connection_ops where id=$1", [row.id]);
    assert.equal(saved.released, true); assert.ok(Number(saved.delay) > 7190); assert.equal(saved.attempt, 1);
    await q("update research.connection_ops set status='cancelled' where id=$1", [row.id]);
  });
  await check("stale operation leases cannot make follow-up calls or store refreshed tokens", async () => {
    afterRefresh = async () => { await q("update research.connection_ops set lease_expires_at=now()-interval '1 second' where kind='refresh' and status='running'"); };
    const before = requests.length; const failed = await opResult((await requestRefresh(web, alice, connected.id)).operation);
    assert.equal(failed.error_code, "lease_lost"); assert.equal(requests.length, before + 1); afterRefresh = undefined;
    assert.equal((await authorize([accountA], connected.id)).status, "succeeded");
  });
  await check("disconnect blocks every subsequent provider call during an in-flight operation", async () => {
    afterRefresh = async () => { await disconnect(web, alice, connected.id); };
    const before = requests.length; const failed = await opResult((await requestRefresh(web, alice, connected.id)).operation);
    assert.equal(failed.error_code, "connection_inactive"); assert.equal(requests.length, before + 1); afterRefresh = undefined;
    await workOp(opts);
  });
  await check("revocation remains provider-backed after the requester's grant is removed", async () => {
    const current = (await authorize([accountA])).result.connection;
    await disconnect(web, alice, current.id);
    await q("update research.grants set revoked_at=now() where researcher_id=$1 and tenant_id=$2", [alice, tenant]);
    const before = requests.length;
    await workOp(opts);
    assert.equal(requests.length, before + 1); assert.equal(requests.at(-1), "/revoke");
    assert.equal((await q("select revoke_state from research.connections where id=$1", [current.id])).revoke_state, "revoked");
    await q("update research.grants set revoked_at=null where researcher_id=$1 and tenant_id=$2", [alice, tenant]);
  });
  await check("pending account selections survive reviewed worker key rotation", async () => {
    const selection = (await authorize()).result.accountSelection;
    const next = generateSealingKeyPair();
    const rotation = await rekeyConnections(owner, parsePrivateKeys(`${next.privateKey},${keys.privateKey}`));
    assert.ok(rotation.rekeyed > 0); assert.equal(rotation.unreadable, 1); // copied-row ciphertext from O10 remains deliberately unreadable
    process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = next.publicKey; process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = next.privateKey;
    const row = await opResult((await requestOAuthAccountSelection(web, alice, selection.id, selection.choices[0].id)).operation);
    assert.equal(row.status, "succeeded", row.error);
  });
  await check("retry-after beyond the supported horizon does not retry earlier", async () => {
    const current = (await authorize([accountA])).result.connection;
    rateLimitMs = 25 * 60 * 60 * 1000;
    const row = await opResult((await requestRefresh(web, alice, current.id)).operation);
    assert.equal(row.status, "failed"); assert.equal(row.error_code, "retry_delay_exceeded");
  });
  await check("OAuth operation results and audit contain no fixture token or encrypted envelope", async () => {
    const serialized = JSON.stringify((await owner.query("select result from research.connection_ops")).rows) + JSON.stringify((await owner.query("select detail from research.audit_events")).rows);
    assert.equal(serialized.includes("synthetic-oauth-secret-"), false); assert.equal(serialized.includes("synthetic-refreshed-secret-"), false); assert.equal(serialized.includes("rs2."), false);
  });
  console.log(`${passed}/${passed} OAuth security acceptance groups PASS`);
} finally {
  await Promise.all([owner.end(), web.end(), worker.end()]); await cluster.stop();
}
