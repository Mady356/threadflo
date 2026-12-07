import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { encodeCanonical } from "../lib/provider-normalizers/postgres-destination";
import { capHistory, capProjection, CAP_ACCOUNT, CAP_LOCATION, CAP_VARIANT, CAP_OTHER_VARIANT } from "./product-stock-fixtures";
import { migrationFiles, migrationText, PLATFORM, startCluster } from "./security-pg17-harness";
import { seedV4 } from "./intelligence-v4-fixtures";
import { dateAdd } from "../lib/intelligence/reports";
import type { OperationalActor } from "../lib/server/operational/authz";

// Use the same tsx CommonJS module instances as the services' transitive imports so both pools close.
const localRequire = createRequire(import.meta.url);
const { intelligenceLocalDB, closeIntelligenceDB } = localRequire("../lib/server/intelligence-database") as typeof import("../lib/server/intelligence-database");
const { closeProductStockCanonicalDB, monitorProductStock, readStockProfile, reviewStockCase, stockCaseHistory, stockCases } =
  localRequire("../lib/server/product-stock") as typeof import("../lib/server/product-stock");

const fixtureId = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const id = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const owner: OperationalActor = { userId: fixtureId(1), businessId: fixtureId(2), businessGroupId: fixtureId(3), role: "owner", isDemo: true };
const manager: OperationalActor = { ...owner, userId: id(6), role: "manager" };
const productionClerk: OperationalActor = { ...owner, userId: id(7), role: "production" };
const foreign: OperationalActor = { userId: id(91), businessId: id(92), businessGroupId: id(93), role: "owner", isDemo: true };
const entity = id(4), location = id(5), subject = id(104), unit = "pcs";
const selection = { entity, location, subject, unit };
const today = new Date().toISOString().slice(0, 10);
const clock = (days: number) => new Date(dateAdd(today, days) + "T15:30:00.000Z");
const active = await startCluster("threadflo_intelligence_redesign_test");
if (typeof active === "string") throw new Error(active);
const { client, port } = active;
process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL = `postgresql://postgres@127.0.0.1:${port}/threadflo_intelligence_redesign_test`;
process.env.INTELLIGENCE_PRODUCT_STOCK_MODEL_ENABLED = "0";
const db = intelligenceLocalDB()!;
const checkStatus = (status: number) => (error: unknown) => (error as { status?: number }).status === status;
try {
  await client.query(PLATFORM);
  for (const file of await migrationFiles(true)) {
    try { await client.query(await migrationText(file)); }
    catch (error) { throw new Error(file.name, { cause: error }); }
  }
  await seedV4(db, { owner, manager, productionClerk, foreign, entity, location, karigar: id(30), id, today });
  await db.query("update company_entities set name='Product Stock fixture branch' where id=$1", [entity]);
  await db.query("insert into company_entities(id,business_group_id,name) values($1,$2,'Other fixture store')", [id(17), owner.businessGroupId]);
  await db.query("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Foreign stock',$2,$3),($4,'Second floor',$5,$6)",
    [id(95), id(94), foreign.businessGroupId, id(8), entity, owner.businessGroupId]);

  if (process.argv.includes("--browser")) {
    const reserve = createServer();
    await new Promise<void>(resolve => reserve.listen(0, "127.0.0.1", resolve));
    const browserPort = (reserve.address() as AddressInfo).port;
    await new Promise<void>(resolve => reserve.close(() => resolve()));
    const runner = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "-c", "playwright.intelligence.config.ts"], {
      env: { ...process.env, INTELLIGENCE_TEST_PORT: String(browserPort), INTELLIGENCE_E2E_PRODUCT_STOCK: "1", PLAYWRIGHT_BROWSERS_PATH: "./.playwright-browsers" },
      stdio: "inherit",
    });
    const [code] = await once(runner, "exit");
    assert.equal(code, 0, "signed-in browser acceptance");
  }
  const scope2 = { ...selection, subject: id(101) };
  const putUnit = (n: number, status: string, quantity: number, metadata: object) => db.query(
    "insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,received_date,metadata) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [id(n), subject, entity, location, status, quantity, dateAdd(today, -80), metadata]);
  await putUnit(970, "in_stock", 2, { unit, reservation: { source: "fixture" } });
  await putUnit(971, "damaged", 3, { unit });
  await putUnit(972, "in_production", 8, { unit });
  await putUnit(973, "in_stock", 9, { unit: "metres" });
  await db.query("update sales_visit_lines set returned=1 where visit_id=$1", [id(302)]);
  const profile = await readStockProfile(owner, selection, clock(0));
  assert.equal(profile.metrics.physical.value, 20);
  assert.equal(profile.metrics.available.value, 15);
  assert.equal(profile.metrics.reserved.value, 2);
  assert.equal(profile.metrics.held.value, 3);
  assert.equal(profile.metrics.production.value, 8);
  assert.equal(profile.metrics.gross.value, 1);
  assert.equal(profile.metrics.net.value, 0);
  assert.equal(profile.forecast.expected, null);
  assert.equal(profile.incoming, null);
  const exactUnit = await readStockProfile(owner, { ...selection, unit: "metres" }, clock(0));
  assert.equal(exactUnit.metrics.available.value, 9);
  assert.equal((await readStockProfile(owner, { ...selection, location: id(8) }, clock(0))).metrics.available.value, null);
  assert.equal((await readStockProfile(owner, { ...selection, subject: subject + "|unknown" }, clock(0))).metrics.available.value, null);
  console.log("PASS scoped boutique profile, unit consistency, recorded returns, reservations, damage, production and historical abstention");

  await assert.rejects(() => readStockProfile(foreign, selection, clock(0)), checkStatus(403));
  await assert.rejects(() => readStockProfile(owner, { ...selection, entity: id(17) }, clock(0)), checkStatus(403));
  await assert.rejects(() => monitorProductStock(productionClerk, [selection], clock(0)), checkStatus(403));
  await assert.rejects(() => readStockProfile(owner, { ...selection, location: id(95) }, clock(0)), checkStatus(403));
  await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)", [manager.userId, entity, { view: true, sales_entry: false }]);
  await assert.rejects(() => readStockProfile(manager, selection, clock(0)), checkStatus(403));
  for (const role of ["anon", "authenticated"]) {
    assert.equal((await db.query("select has_table_privilege($1,'product_stock_cases','SELECT') a, has_function_privilege($1,'product_stock_operational(uuid,uuid,uuid,uuid,uuid,date,date,boolean)','EXECUTE') b", [role])).rows[0].a, false);
    assert.equal((await db.query("select has_function_privilege($1,'product_stock_detect(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,jsonb,timestamptz)','EXECUTE') allowed", [role])).rows[0].allowed, false);
  }
  assert.equal((await db.query("select has_table_privilege('service_role','product_stock_case_events','UPDATE,DELETE') allowed")).rows[0].allowed, false);
  console.log("PASS tenant, branch and location isolation, current grants, RPC permissions and append-only history");

  const tick = clock(0);
  const monitors = await Promise.all([monitorProductStock(owner, [scope2, scope2], tick), monitorProductStock(owner, [scope2], tick)]);
  assert.equal(monitors[0].checked, 1);
  assert.deepEqual(monitors[0].cases, monitors[1].cases);
  const caseId = monitors[0].cases[0] as string;
  const get = async () => (await stockCases(owner, entity, location)).find(row => row.id === caseId)!;
  const first = await get();
  assert.equal(first.revision, 1);
  assert.equal(first.recommendation.kind, "slow_moving");
  const command = (command: string, revision: number, reason?: string, at = tick) => reviewStockCase(owner, { entity, location, id: caseId, revision, command, reason }, at);
  await assert.rejects(() => command("handoff", first.revision), checkStatus(422));
  await assert.rejects(() => command("reject", first.revision), checkStatus(422));
  await command("reject", first.revision, "Check the shelf photo first.");
  await assert.rejects(() => command("approve", first.revision), checkStatus(409));
  await command("reopen", (await get()).revision);
  await db.query("update inventory_units set quantity=4 where id=$1", [id(301)]);
  await assert.rejects(() => command("approve", (first.revision + 2)), checkStatus(409));
  await monitorProductStock(owner, [scope2], tick);
  await command("approve", (await get()).revision);
  await command("handoff", (await get()).revision);
  await assert.rejects(() => command("handoff", (first.revision + 5)), checkStatus(422));
  await assert.rejects(() => command("outcome", (first.revision + 5)), checkStatus(422));
  // A distinct later sale is a recorded observation. Earlier approvals cannot be credited with causing it.
  await db.query("insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total,created_at) values($1,$2,$3,$4,$5,$6,'{}','confirmed',500,$7)",
    [id(980), owner.businessId, owner.businessGroupId, entity, location, owner.userId, clock(5)]);
  await db.query("insert into sale_entries(id,business_group_id,company_entity_id,sales_visit_id,invoice_number,sale_date,total,status) values($1,$2,$3,$4,'STOCK-OUTCOME',$5,500,'confirmed')",
    [id(981), owner.businessGroupId, entity, id(980), dateAdd(today, 5)]);
  await db.query("insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total) values($1,$2,$3,$4,1,500)",
    [id(982), id(980), scope2.subject, { unit }]);
  await command("outcome", (await get()).revision, undefined, clock(15));
  await closeIntelligenceDB();
  const events = await stockCaseHistory(owner, entity, location, caseId) as Array<{ kind: string; payload: Record<string, unknown> }>;
  assert.deepEqual(events.map(e => e.kind), ["detected", "reject", "reopen", "refreshed", "approve", "handoff", "outcome"]);
  assert.deepEqual(events.find(e => e.kind === "handoff")?.payload.authorizedActions, []);
  assert.equal(events.find(e => e.kind === "outcome")?.payload.forecastError, null);
  assert.match(String(events.find(e => e.kind === "outcome")?.payload.learning), /complete availability/);
  assert.equal(events.find(e => e.kind === "outcome")?.payload.observedSales, 1);
  await monitorProductStock(owner, [scope2], clock(15));
  assert.match((await get()).recommendation.priorLearning ?? "", /previous outcome lacked verified demand/);
  console.log("PASS deduplicated concurrent monitoring, stale review, rejection, approval, one Advertising handoff, measured outcome and recovered history");
  // Scenario A and C read through the real canonical SQL with a low-privilege report login.
  for (const file of ["../lib/canonical/draft-schema/001_canon_draft.sql", "../lib/canonical/persistence/002_transactions.sql"])
    await client.query(await readFile(new URL(file, import.meta.url), "utf8"));
  await client.query("create role product_stock_fixture_reader login; grant canon_report_reader to product_stock_fixture_reader");
  await client.query("insert into canon.business_access(principal,business_id,mode) values('postgres',$1,'merchant'),('product_stock_fixture_reader',$1,'merchant')", [owner.businessId]);
  process.env.PRODUCT_STOCK_CANONICAL_DATABASE_URL = `postgresql://product_stock_fixture_reader@127.0.0.1:${port}/threadflo_intelligence_redesign_test`;
  const consent = id(994), at = clock(0);
  const deliver = async (body: object) => {
    const result = await client.query("select canon.project_delivery($1::jsonb) result", [body]);
    assert.equal(result.rows[0].result.status, "applied", JSON.stringify(result.rows[0].result));
  };
  const caps = capProjection(owner.businessId, today, n => id(1200 + n));
  const feed = async (record: typeof caps.rows[number]) => deliver({
    businessId: owner.businessId, deliveryId: `fixture-${record.sourceVersionId}`, event: "observation",
    provider: record.provider, providerAccountId: record.providerAccountId, consentId: consent, consentState: "granted",
    sourceVersionId: record.sourceVersionId, sourceRecordId: record.sourceVersionId, versionNo: 1, payloadHash: `fixture-${record.sourceVersionId}`,
    sourceUpdatedAt: record.sourceUpdatedAt, observedAt: record.collectedAt, normalizerId: record.normalizerId,
    normalizerVersion: record.normalizerVersion, synthetic: false,
    records: [{ ...record.identity, kind: record.kind, record: encodeCanonical(record) }],
  });
  for (const record of caps.rows) await feed(record);
  const cap = { entity, location, subject: "online:field-slate", unit: "unit" };
  const sand = { ...cap, subject: "online:field-sand" };
  const unknown = { ...cap, subject: "online:unknown-cap" };
  const policy = { horizon: 14, leadDays: [3, 4, 6, 4], safetyStock: 5, minimum: 10, multiple: 5,
    unitCostMinor: 900, currency: "USD", maxSpendMinor: 180_000 };
  for (const [target, variant] of [[cap, CAP_VARIANT], [sand, CAP_OTHER_VARIANT], [unknown, "gid://shopify/ProductVariant/1"]] as const)
    await client.query("insert into product_stock_policies(business_id,entity_id,location_id,subject,provider_account,provider_variant,provider_location,authority,policy,reviewed_at,reviewed_inputs) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [owner.businessId, entity, location, target.subject, CAP_ACCOUNT, variant, CAP_LOCATION,
        { stock: "shopify", sales: "shopify", onlineSalesScope: "account" }, policy, clock(-1),
        target === cap ? { unit: "unit", salesComplete: true, days: capHistory(today), incomingComplete: true, incoming: [{ quantity: 12, arrivesOn: dateAdd(today, 4), recordId: "fixture:purchase:10" }] } : {}]);
  const capProfile = await readStockProfile(owner, cap, at);
  assert.equal(capProfile.metrics.gross.value, capHistory(today).at(-1)!.sold);
  assert.equal((await readStockProfile(owner, sand, at)).metrics.gross.value, 2);
  assert.equal(capProfile.metrics.available.value, 3);
  assert.equal(capProfile.metrics.physical.value, null);
  assert.equal(capProfile.connectedConsent, consent);
  assert.equal(capProfile.forecast.risk, "high");
  const capCases = await monitorProductStock(owner, [cap, sand], at);
  const capCase = (await stockCases(owner, entity, location)).find(row => capCases.cases.includes(row.id) && row.subject === cap.subject && row.kind === "replenishment_risk")!;
  assert.equal(capCase.recommendation.quantity, 65);
  assert.equal(capCase.recommendation.expenditureMinor, 58500);
  assert.equal(capCase.recommendation.orderBy, today);
  const capCommand = (command: string, revision: number) => reviewStockCase(owner, { entity, location, id: capCase.id, revision, command }, at);
  await capCommand("approve", 1);
  await capCommand("handoff", 2);
  const capEvents = await stockCaseHistory(owner, entity, location, capCase.id) as typeof events;
  assert.deepEqual(capEvents.map(row => row.kind), ["detected", "approve", "handoff"]);
  assert.equal(capEvents[2].payload.recipient, "advertising");
  assert.deepEqual(capEvents[2].payload.authorizedActions, []);
  assert.equal((capEvents[2].payload.context as Record<string, unknown>).expenditureMinor, undefined);
  console.log("PASS online cap fixture: mapped variant sales 6 versus 2, availability 3, no physical count, recommend 65 units and save Advertising stock-risk handoff");
  console.log(JSON.stringify({ forecast: capProfile.forecast, quantity: capCase.recommendation.quantity, range: capCase.recommendation.range,
    expectedExpenditureMinor: capCase.recommendation.expenditureMinor }));

  const unverified = await readStockProfile(owner, unknown, at);
  assert.equal(unverified.forecast.expected, null);
  assert.equal(unverified.metrics.available.value, null);
  await feed(caps.mixedCurrency);
  assert.equal((await readStockProfile(owner, cap, at)).metrics.revenue.value, null);
  await feed(caps.conflict);
  const conflict = await readStockProfile(owner, cap, at);
  assert.equal(conflict.metrics.available.value, null);
  assert.equal(conflict.forecast.expected, null);
  assert.ok(conflict.conflicts.length);
  const conflictingCases = await monitorProductStock(owner, [cap, unknown], at);
  assert.ok(conflictingCases.cases.length >= 2);
  await deliver({ businessId: owner.businessId, deliveryId: "fixture-product-stock-revocation", event: "revocation",
    provider: "shopify", providerAccountId: CAP_ACCOUNT, consentId: consent, synthetic: false });
  const withheld = await stockCases(owner, entity, location);
  assert.equal(withheld.some(row => row.id === capCase.id), false);
  await assert.rejects(() => stockCaseHistory(owner, entity, location, capCase.id), checkStatus(403));
  assert.equal((await readStockProfile(owner, cap, at)).metrics.available.value, null);
  assert.equal((await readStockProfile(owner, cap, at)).sourceRecords.some(ref => ref.system === "shopify"), false);
  console.log("PASS conflicting snapshots, unverified mapping, mixed currency and revocation of saved channel evidence and its Advertising request");
  console.log("Product & Stock PostgreSQL 17 acceptance passed");
  if (process.argv.includes("--regressions")) {
    const regression = await startCluster("threadflo_intelligence_20261001");
    if (typeof regression === "string") throw new Error(regression);
    try {
      await regression.client.query(PLATFORM);
      for (const file of await migrationFiles(true)) await regression.client.query(await migrationText(file));
      const regressionUrl = `postgresql://postgres@127.0.0.1:${regression.port}/threadflo_intelligence_20261001`;
      for (const script of ["scripts/intelligence-v4-tests.ts", "scripts/intelligence-explore-tests.ts"]) {
        const runner = spawn(process.execPath, ["--import", "tsx", script], { stdio: "inherit", env: { ...process.env,
          THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: regressionUrl, THREADFLO_PRODUCTION_TEST_DATABASE_URL: regressionUrl,
          INTELLIGENCE_TEST_PROVIDER: "deterministic", OPENAI_API_KEY: "",
        } });
        const [code] = await once(runner, "exit");
        assert.equal(code, 0, script);
      }
    } finally { await regression.stop(); }
  }
} finally {
  await closeProductStockCanonicalDB();
  await closeIntelligenceDB();
  await active.stop();
}
