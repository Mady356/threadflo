/** Original fixtures and reusable registration boundary; no provider network or PostgreSQL required. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { FixtureTransportRegistry } = await import("../../lib/research/simulators/registration");
const { acquireFixtureWorkerLock } = await import("../../lib/research/simulators/worker-lock");
const { createFoundationFixtures } = await import("../../lib/research/simulators/foundation");
const { localSimulatorMode, liveStatus } = await import("../../lib/research/gate");
const { createGuardedHttp, pinnedHttpsTransport } = await import("../../lib/research/http");
const { syntheticStorefront } = await import("../../lib/research/adapters/synthetic-storefront");
const directory = mkdtempSync(join(tmpdir(), "threadflo-foundation-fixtures-"));
const limits = { maxBytes: 1024 * 1024, timeoutMs: 1000 };
Object.assign(process.env, { NODE_ENV: "development", RESEARCH_SIMULATORS: "1", RESEARCH_WORKER_DATABASE_URL: "postgresql://research_collector@localhost/fixture", RESEARCH_FIXTURE_STATE_FILE: join(directory, "state.json") });
try {
  const registry = new FixtureTransportRegistry().register({ provider: "synthetic.only", hosts: ["one.fixture.test"], transport: async () => ({ status: 200, headers: {}, bytes: Buffer.from("{}") }) });
  assert.throws(() => registry.register({ provider: "duplicate", hosts: ["one.fixture.test"], transport: registry.transport }));
  for (const url of ["https://unknown.test", "https://one.fixture.test.evil.test", "http://one.fixture.test", "https://user:pass@one.fixture.test", "https://one.fixture.test:444"])
    await assert.rejects(registry.transport({ method: "GET", url }, limits), { code: "mutation_blocked" });
  console.log("PASS exact fixture registrations fail closed without network fallback");
  const release = acquireFixtureWorkerLock(join(directory, "state.json"));
  assert.throws(() => acquireFixtureWorkerLock(join(directory, "state.json")), /already owns/); release();
  acquireFixtureWorkerLock(join(directory, "state.json"))();
  console.log("PASS one worker owns persisted fixture state");
  for (const overrides of [{ NODE_ENV: "production" }, { VERCEL_ENV: "preview" }, { VERCEL_GIT_PULL_REQUEST_ID: "1" }, { RESEARCH_WORKER_DATABASE_URL: "postgresql://collector@remote.test/research" }])
    assert.equal(localSimulatorMode({ ...process.env, ...overrides }), false);
  assert.equal(liveStatus({ ...process.env, RESEARCH_LIVE_MODE: "authorized", RESEARCH_LIVE_AUTHORIZATION_REF: "cannot-open" }).live, false);
  await assert.rejects(pinnedHttpsTransport({ method: "GET", url: "https://real-provider.test/test" }, limits), { code: "fixture_only" });
  console.log("PASS production/preview/remote fixtures refused and live egress remains closed");
  const first = createFoundationFixtures(), http = createGuardedHttp(syntheticStorefront.manifest, first.transport);
  const token = await syntheticStorefront.oauth!.exchangeCode({ code: "synthetic-auth-code", redirectUri: "http://localhost/callback", codeVerifier: "fixture", http, host: null });
  const restarted = createFoundationFixtures();
  const ctx = { connection: { id: "pending", tenantId: "fixture", externalAccountId: "pending", host: null }, credentials: token.credentials, http: createGuardedHttp(syntheticStorefront.manifest, restarted.transport) };
  assert.ok((await syntheticStorefront.validate(ctx)).externalAccountId);
  await syntheticStorefront.revoke!(ctx);
  await assert.rejects(syntheticStorefront.validate({ ...ctx, http: createGuardedHttp(syntheticStorefront.manifest, createFoundationFixtures().transport) }));
  console.log("PASS original OAuth tokens and revocation survive worker restart");
  console.log("Fixture registration: 4/4 PASS; live provider requests=0");
} finally { rmSync(directory, { recursive: true, force: true }); }
