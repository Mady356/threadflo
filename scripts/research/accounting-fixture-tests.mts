/** Accounting fixture composition, callback binding and restart durability. No network or database is used. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accountingFixtureConsent } from "./accounting-fixture-config";
const require = createRequire(import.meta.url);
require("../../lib/research/adapters/index.ts");
const { createAccountingFixtures } = require("../../lib/research/simulators/accounting.ts") as typeof import("../../lib/research/simulators/accounting");
const { ZOHO_DATA_CENTRES } = require("../../lib/research/adapters/zoho.ts") as typeof import("../../lib/research/adapters/zoho");
const { getAdapter } = require("../../lib/research/registry.ts") as typeof import("../../lib/research/registry");
const { parseOAuthCallback } = require("../../lib/research/oauth-callback.ts") as typeof import("../../lib/research/oauth-callback");
const directory = mkdtempSync(join(tmpdir(), "threadflo-accounting-fixtures-"));
const stateFile = join(directory, "state.json"), faultsFile = join(directory, "faults.json");
const limits = { maxBytes: 1024 * 1024, timeoutMs: 1000 };
Object.assign(process.env, { NODE_ENV: "development", RESEARCH_SIMULATORS: "1", RESEARCH_WORKER_DATABASE_URL: "postgresql://research_collector@localhost/fixture", RESEARCH_FIXTURE_STATE_FILE: stateFile, RESEARCH_DEV_FAULTS_FILE: faultsFile });
const json = (response: { bytes: Uint8Array }) => JSON.parse(Buffer.from(response.bytes).toString("utf8"));
try {
  let fixture = createAccountingFixtures();
  assert.equal(fixture.registry.registrations().length, 18);
  assert.equal(fixture.registry.registrations().filter(value => value.provider === "synthetic.storefront+ledger").length, 2);
  for (const url of ["https://www.zohoapis.in.evil.test/books/v3/items", "https://real-provider.test/", "http://www.zohoapis.in/books/v3/items", "https://user:secret@www.zohoapis.in/books/v3/items", "https://www.zohoapis.in:444/books/v3/items"])
    await assert.rejects(fixture.transport({ method: "GET", url }, limits), { code: "mutation_blocked" });
  console.log("PASS accounting composes the original exact-host registry with no network fallback");
  for (const redirect of ["https://remote.test/api/internal/research/oauth/callback", "http://localhost/other", "http://localhost/api/internal/research/oauth/callback?code=override", "http://user:secret@localhost/api/internal/research/oauth/callback"])
    assert.equal(accountingFixtureConsent("zoho.books.in", "opaque-state", redirect), null);
  assert.equal(accountingFixtureConsent("zoho.books.invalid", "opaque-state", "http://localhost/api/internal/research/oauth/callback"), null);
  assert.equal(accountingFixtureConsent("zoho.books.in", "x".repeat(513), "http://localhost/api/internal/research/oauth/callback"), null);
  console.log("PASS synthetic consent rejects unbounded state and untrusted callback destinations");
  for (const [dc, hosts] of Object.entries(ZOHO_DATA_CENTRES)) {
    const relative = accountingFixtureConsent(`zoho.books.${dc}`, `opaque-state-${dc}`, "http://localhost:3190/api/internal/research/oauth/callback");
    assert.ok(relative);
    const callback = new URL(relative, "http://localhost:3190");
    const params = callback.searchParams;
    const evidence = parseOAuthCallback(getAdapter(`zoho.books.${dc}`), { state: params.get("state")!, code: params.get("code")!, callbackQuery: callback.search.slice(1) });
    assert.deepEqual(evidence, { kind: "zoho", location: dc === "com" ? "us" : dc, accountsServer: `https://${hosts.accounts}` });
    const response = await fixture.transport({ method: "POST", url: `https://${hosts.accounts}/oauth/v2/token`, body: new URLSearchParams({ grant_type: "authorization_code", code: params.get("code")!, code_verifier: "synthetic-pkce-verifier" }).toString() }, limits);
    assert.equal(response.status, 200);
    const token = json(response).access_token;
    // Recreate worker-owned simulation objects: a token is useful only if its authenticated grant persisted.
    fixture = createAccountingFixtures();
    const organizations = json(await fixture.transport({ method: "GET", url: `https://${hosts.api}/books/v3/organizations`, headers: { authorization: `Zoho-oauthtoken ${token}` } }, limits)).organizations;
    assert.equal(organizations.length, 2);
    assert.ok(organizations.every((value: any) => /^\d+$/.test(value.organization_id)));
    const selected = organizations[0].organization_id;
    const items = await fixture.transport({ method: "GET", url: `https://${hosts.api}/books/v3/items?organization_id=${selected}`, headers: { authorization: `Zoho-oauthtoken ${token}` } }, limits);
    assert.equal(items.status, 200); assert.ok(json(items).items.length > 0);
    assert.equal((await fixture.transport({ method: "GET", url: `https://${hosts.api}/books/v3/items?organization_id=not-granted`, headers: { authorization: `Zoho-oauthtoken ${token}` } }, limits)).status, 401);
  }
  console.log("PASS all eight DC callback hints, authenticated two-organization grants and account fences survive restart");
  const before = JSON.parse(readFileSync(`${stateFile}.accounting.json`, "utf8"));
  assert.equal(before.edited, false);
  writeFileSync(faultsFile, JSON.stringify({ scenario: { edited: true } }));
  await fixture.transport({ method: "GET", url: "https://www.zohoapis.in/books/v3/organizations" }, limits);
  const after = JSON.parse(readFileSync(`${stateFile}.accounting.json`, "utf8"));
  assert.equal(after.edited, true);
  assert.equal(after.tally.collections.StockItem[0].NAME, "SYNTHETIC revised stock item");
  assert.notDeepEqual(after.tally.collections.StockItem[0].ALTERID, before.tally.collections.StockItem[0].ALTERID);
  writeFileSync(faultsFile, "{}");
  createAccountingFixtures();
  assert.deepEqual(JSON.parse(readFileSync(`${stateFile}.accounting.json`, "utf8")), after);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).version, 1, "foundation state remains independently compatible");
  console.log("PASS source revisions persist without overwriting foundation state or reverting after cleared faults");
  console.log("Accounting fixtures: 4/4 PASS; eight data centres; live provider requests=0");
} finally { rmSync(directory, { recursive: true, force: true }); }
