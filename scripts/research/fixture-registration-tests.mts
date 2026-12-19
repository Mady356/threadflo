import { fixtureConsent } from "./fixture-config";
import { ZOHO_DATA_CENTRES } from "../../lib/research/adapters/zoho";
/** Dispatcher and restart invariants; no PostgreSQL or real provider transport is used. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import "../../lib/research/adapters/index";
import { acquireFixtureWorkerLock } from "../../lib/research/simulators/worker-lock";
import { FixtureTransportRegistry } from "../../lib/research/simulators/registration";
import { createDevelopmentFixtures } from "../../lib/research/simulators/development";
import { localSimulatorMode, liveStatus } from "../../lib/research/gate";
import { createGuardedHttp, pinnedHttpsTransport } from "../../lib/research/http";
import { syntheticStorefront } from "../../lib/research/adapters/synthetic-storefront";
import { shopify } from "../../lib/research/adapters/shopify";
import { razorpay, RAZORPAY_API, RAZORPAY_AUTH } from "../../lib/research/adapters/razorpay";
import { commerceFixtureAppSecrets, commerceFixtureAppIds, commerceFixtureCode, fixtureShopHost } from "./commerce-fixture-config";
const dir = mkdtempSync(join(tmpdir(), "threadflo-fixture-registration-"));
const limits = { maxBytes: 1024 * 1024, timeoutMs: 1000 };
Object.assign(process.env, commerceFixtureAppSecrets, commerceFixtureAppIds, { NODE_ENV: "development", RESEARCH_SIMULATORS: "1", RESEARCH_WORKER_DATABASE_URL: "postgresql://research_collector@127.0.0.1/fixture_test", RESEARCH_FIXTURE_STATE_FILE: join(dir, "state.json") });
let passed = 0;
const check = async (name: string, fn: () => unknown | Promise<unknown>) => { await fn(); passed++; console.log(`PASS ${name}`); };
try {
  await check("Exact-host registration fails closed on duplicate, arbitrary, insecure and unknown routes", async () => {
    const dispatcher = new FixtureTransportRegistry().register({ provider: "one", hosts: ["one.synthetic.test"], transport: async () => ({ status: 200, headers: {}, bytes: Buffer.from("{}") }) });
    assert.throws(() => dispatcher.register({ provider: "two", hosts: ["one.synthetic.test"], transport: dispatcher.transport }));
    assert.throws(() => dispatcher.register({ provider: "two", hosts: ["*.test"], transport: dispatcher.transport }));
    for (const url of ["https://one.synthetic.test.evil.test", "https://unknown.test", "http://one.synthetic.test", "https://one.synthetic.test:444", "https://user:pass@one.synthetic.test"])
      await assert.rejects(dispatcher.transport({ method: "GET", url }, limits), { code: "mutation_blocked" });
  });
  await check("A persistent synthetic source has one worker owner", () => {
    const release = acquireFixtureWorkerLock(join(dir, "one-worker.json"));
    assert.throws(() => acquireFixtureWorkerLock(join(dir, "one-worker.json")), /already owns/);
    release();
    acquireFixtureWorkerLock(join(dir, "one-worker.json"))();
  });
  await check("Production, preview and remote database cannot enable local fixtures", () => {
    for (const overrides of [{ NODE_ENV: "production" }, { VERCEL_ENV: "preview" }, { VERCEL_GIT_PULL_REQUEST_ID: "1" }, { RESEARCH_WORKER_DATABASE_URL: "postgresql://research_collector@db.example.test/research" }]) {
      assert.equal(localSimulatorMode({ ...process.env, ...overrides }), false);
    }
    assert.equal(liveStatus({ ...process.env, RESEARCH_LIVE_MODE: "authorized", RESEARCH_LIVE_AUTHORIZATION_REF: "cannot-open" }).live, false);
  });
  await check("Original synthetic OAuth credentials and revocation survive fixture-worker restart", async () => {
    const first = createDevelopmentFixtures();
    const http = createGuardedHttp(syntheticStorefront.manifest, first.transport);
    const tokens = await syntheticStorefront.oauth!.exchangeCode({ code: "synthetic-auth-code", codeVerifier: "synthetic-verifier", redirectUri: "http://127.0.0.1/callback", http, host: null });
    const restarted = createDevelopmentFixtures();
    const context = { connection: { id: "pending", tenantId: "fixture", externalAccountId: "pending", host: null }, credentials: tokens.credentials, http: createGuardedHttp(syntheticStorefront.manifest, restarted.transport) };
    const identity = await syntheticStorefront.validate(context);
    assert.ok(identity.externalAccountId);
    await syntheticStorefront.revoke!(context);
    await assert.rejects(syntheticStorefront.validate({ ...context, http: createGuardedHttp(syntheticStorefront.manifest, createDevelopmentFixtures().transport) }));
    const snapshot = readFileSync(process.env.RESEARCH_FIXTURE_STATE_FILE!, "utf8");
    assert.ok(snapshot.includes("synthetic"));
  });
  await check("Commerce rotated credentials and provider revocation survive restart", async () => {
    const first = createDevelopmentFixtures();
    const response = await first.transport({ method: "POST", url: `https://${RAZORPAY_AUTH}/token`, body: JSON.stringify({ ...{ client_id: commerceFixtureAppIds.RESEARCH_RAZORPAY_CLIENT_ID, client_secret: commerceFixtureAppSecrets.RESEARCH_RAZORPAY_CLIENT_SECRET }, grant_type: "authorization_code", code: commerceFixtureCode, mode: "test", redirect_uri: "http://127.0.0.1/callback" }) }, limits);
    const token = JSON.parse(Buffer.from(response.bytes).toString());
    assert.equal(response.status, 200);
    const restarted = createDevelopmentFixtures();
    const context = { connection: { id: "pending", tenantId: "fixture", externalAccountId: "pending", host: null }, credentials: { access_token: token.access_token, refresh_token: token.refresh_token, account_id: token.razorpay_account_id, issuer_merchant: "fixture_merchant", granted_scope: "read_only" }, http: createGuardedHttp(razorpay.manifest, restarted.transport) };
    await razorpay.validate(context);
    await razorpay.revoke!(context);
    const afterRevoke = createDevelopmentFixtures();
    await assert.rejects(razorpay.validate({ ...context, http: createGuardedHttp(razorpay.manifest, afterRevoke.transport) }));
  });
  await check("Fixture guard keeps real transport closed even with a live authorization environment", async () => {
    await assert.rejects(pinnedHttpsTransport({ method: "GET", url: `https://${RAZORPAY_API}/v1/payments` }, limits), { code: "fixture_only" });
    const fixture = createDevelopmentFixtures();
    const http = createGuardedHttp(shopify.manifest, fixture.transport, { connectionHost: fixtureShopHost });
    await assert.rejects(http({ method: "POST", url: `https://${fixtureShopHost}/admin/api/2026-10/graphql.json`, body: JSON.stringify({ query: "mutation Evil { shop { name } }" }) }), { code: "mutation_blocked" });
    await assert.rejects(fixture.transport({ method: "GET", url: "https://arbitrary.real-provider.example/test" }, limits), { code: "mutation_blocked" });
  });
  console.log(`Fixture registration: ${passed}/${passed} PASS; real provider requests = 0`);
} finally { rmSync(dir, { recursive: true, force: true }); }

const callback = "http://127.0.0.1:3190/api/internal/research/oauth/callback";
for (const [dc, hosts] of Object.entries(ZOHO_DATA_CENTRES)) {
  const relative = fixtureConsent("zoho.books." + dc, "fixture-state", callback);
  assert.ok(relative);
  const params = new URL(relative, callback).searchParams;
  assert.equal(params.get("accounts-server"), "https://" + hosts.accounts);
  assert.equal(params.get("location"), dc === "com" ? "us" : dc);
  assert.equal(params.get("state"), "fixture-state");
}
for (const invalid of ["invalid", callback + "/other", callback + "?other=1", callback + "#fragment",
  callback.replace("http:", "https:"), callback.replace("127.0.0.1", "example.invalid")]) {
  assert.equal(fixtureConsent("zoho.books.in", "fixture-state", invalid), null);
}
console.log("PASS regional Zoho fixture callbacks use the exact loopback route and regional account host");
