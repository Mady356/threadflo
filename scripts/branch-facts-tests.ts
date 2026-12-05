import assert from "node:assert/strict";
import { AuthError } from "../lib/server/auth";
import type { OperationalActor } from "../lib/server/operational/authz";
import { closeProductionDB, productionAccess, productionWorkerPage } from "../lib/server/production-workspace";
import { closeSalesDB } from "../lib/server/sales-database";
import { allowedEntities, requireVisit } from "../lib/server/sales-workspace";
import { startCluster, type Cluster } from "./security-pg17-harness";

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const database = "threadflo_sales_v2_test_branch_facts";
const actor = (role: OperationalActor["role"], workspace = 1): OperationalActor => ({
  userId: id(100), businessId: id(200 + workspace), businessGroupId: id(workspace), role, isDemo: true,
});
const firstWorkspace = [11, 12, 13, 14, 15, 16, 17, 18, 19].map((n) => ({ id: id(n), business_group_id: id(1) }));
const branches = [...firstWorkspace, { id: id(21), business_group_id: id(2) }];

const grant = (n: number, branch: number, permissions: Record<string, boolean> | null, user = 100) => ({
  id: id(n), user_id: id(user), company_entity_id: id(branch), permissions,
});
const otherUserGrant = grant(306, 15, { view: true }, 101);
const otherBusinessGrant = grant(311, 21, { view: true });
const grants = [
  grant(301, 11, { view: true }),
  grant(302, 12, { view: true }),
  grant(303, 12, { view: false }),
  grant(304, 13, { view: true, sales_entry: false }),
  grant(305, 14, { view: true, browse_sale_products: false }),
  otherUserGrant,
  grant(307, 16, { view: true, job_issue: false }),
  grant(308, 17, { view: true, view_external_worker_ledger: false }),
  grant(309, 18, null),
  grant(310, 19, { view: false }),
  otherBusinessGrant,
];
const visits = [
  { id: id(411), business_id: id(201), company_entity_id: id(11), status: "confirmed" },
  { id: id(421), business_id: id(202), company_entity_id: id(21), status: "confirmed" },
  { id: id(422), business_id: id(202), company_entity_id: id(11), status: "confirmed" },
];
const status = (expected: number, message?: RegExp) => (error: unknown) =>
  error instanceof AuthError && error.status === expected && (!message || message.test(error.message));

async function verifyPolicy() {
  for (const role of ["owner", "admin", "manager"] as const) {
    assert.deepEqual(await allowedEntities(actor(role)), firstWorkspace.map((branch) => branch.id));
    assert.equal((await productionAccess(actor(role), id(15))).currentEntity, id(15));
    await assert.rejects(productionAccess(actor(role), id(12)), status(403, /Branch permission denied/));
    await assert.rejects(productionAccess(actor(role), id(21)), status(403, /Branch is not authorised/));
  }

  assert.deepEqual(await allowedEntities(actor("sales")), [11, 12, 16, 17].map(id));
  assert.deepEqual(await allowedEntities({ ...actor("sales"), userId: id(102) }), []);
  assert.deepEqual(await allowedEntities(actor("sales", 2)), [id(21)]);
  assert.deepEqual(await allowedEntities(actor("sales", 3)), []);
  assert.equal((await requireVisit(actor("sales"), id(411))).id, id(411));
  assert.equal((await requireVisit(actor("sales", 2), id(421))).id, id(421));
  await assert.rejects(requireVisit(actor("sales"), id(422)), status(404));
  await assert.rejects(requireVisit(actor("sales", 2), id(411)), status(404));
  await assert.rejects(requireVisit(actor("sales", 2), id(422)), status(404));

  const production = actor("production");
  const access = await productionAccess(production, id(11), "issue");
  assert.equal(access.actor.businessId, id(201));
  assert(access.grants.every((item) => item.company_entity_id !== id(21) && item.company_entity_id !== id(15)));
  assert.equal((await productionAccess(production, id(13), "receive")).currentEntity, id(13));
  await assert.rejects(productionAccess(production, id(12)), status(403, /Branch permission denied/));
  await assert.rejects(productionAccess(production, id(15)), status(403, /Branch is not authorised/));
  await assert.rejects(productionAccess(production, id(18)), status(403, /Branch is not authorised/));
  await assert.rejects(productionAccess(production, id(16), "issue"), status(403, /Branch permission denied/));
  assert.equal((await productionAccess(production, id(16), "receive")).currentEntity, id(16));
  await assert.rejects(productionAccess(actor("sales"), id(11)), status(403, /your role/));
  assert.equal((await productionAccess(actor("inventory"), id(11), "move")).currentEntity, id(11));
  await assert.rejects(productionAccess(actor("inventory"), id(11), "issue"), status(403, /your role/));
  const workerPage = { worker: "", workType: "", filter: "", query: "", offset: 0, limit: 10 };
  const inventory = actor("inventory");
  const inventoryAccess = await productionAccess(inventory, id(11));
  await assert.rejects(productionWorkerPage(inventory, id(11), workerPage, inventoryAccess), status(403, /Worker history/));
  const deniedLedger = await productionAccess(production, id(17));
  await assert.rejects(productionWorkerPage(production, id(17), workerPage, deniedLedger), status(403, /Worker history/));
  for (const action of ["payment", "worker_advance", "allocate_worker_advance"]) {
    await assert.rejects(productionAccess(production, id(11), action), status(403, /your role/));
    await assert.rejects(productionAccess(actor("manager"), id(11), action), status(403, /your role/));
    await assert.rejects(productionAccess(actor("admin"), id(17), action), status(403, /Worker history/));
    assert.equal((await productionAccess(actor("admin"), id(11), action)).currentEntity, id(11));
  }
  await assert.rejects(productionAccess(production, id(21)), status(403, /Branch is not authorised/));
  assert.equal((await productionAccess(actor("production", 2), id(21))).groupEntities.length, 1);
  await assert.rejects(productionAccess(actor("production", 2), id(11)), status(403, /Branch is not authorised/));
}

async function verifyRestTransport() {
  const origin = "http://127.0.0.1:4317";
  process.env.NEXT_PUBLIC_SUPABASE_URL = origin;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fixture-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service";
  const actualFetch = globalThis.fetch;
  const requests: URL[] = [];
  let fault: "none" | "grant-error" | "missing-count" | "empty-page" | "count-changed" | "wrong-business" | "wrong-grantee" | "duplicate-page" = "none";

  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    assert.equal(options?.method, "GET");
    requests.push(url);
    const query = url.searchParams;
    const equal = (key: string) => query.get(key)?.replace(/^eq\./, "");
    const table = url.pathname.split("/").at(-1);
    let rows: Array<(typeof branches)[number] | ((typeof grants)[number] & { company_entities: { business_group_id: string } })>;
    if (table === "company_entities") {
      assert.equal(query.get("select"), "id,business_group_id");
      assert(query.get("business_group_id")?.startsWith("eq."));
      rows = branches.filter((branch) => branch.business_group_id === equal("business_group_id"));
    } else if (table === "entity_access") {
      assert.equal(query.get("select"), "id,user_id,company_entity_id,permissions,company_entities!inner(business_group_id)");
      assert(query.get("company_entities.business_group_id")?.startsWith("eq."));
      assert(query.get("user_id")?.startsWith("eq."));
      if (fault === "grant-error") return Response.json({ message: "fixture read failed" }, { status: 400 });
      rows = grants.flatMap((item) => {
        const branch = branches.find((candidate) => candidate.id === item.company_entity_id);
        if (!branch || item.user_id !== equal("user_id") || branch.business_group_id !== equal("company_entities.business_group_id")) return [];
        return [{ ...item, company_entities: { business_group_id: branch.business_group_id } }];
      });
      if (fault === "wrong-business") rows = [{ ...otherBusinessGrant, company_entities: { business_group_id: id(2) } }];
      if (fault === "wrong-grantee") rows = [{ ...otherUserGrant, company_entities: { business_group_id: id(1) } }];
    } else {
      assert.equal(table, "sales_visits");
      assert(query.get("business_id")?.startsWith("eq."));
      assert(query.get("company_entity_id")?.startsWith("in.("));
      return Response.json(visits.filter((visit) => visit.business_id === equal("business_id") &&
        visit.id === equal("id") && query.get("company_entity_id")?.includes(visit.company_entity_id)));
    }

    assert.equal(query.get("order"), "id.asc");
    assert.equal(new Headers(options?.headers).get("Prefer"), "count=exact");
    const cursor = query.get("id")?.replace(/^gt\./, "");
    const remaining = cursor ? rows.filter((row) => row.id > cursor) : rows;
    const page = fault === "empty-page" && cursor ? [] : fault === "duplicate-page" && cursor
      ? rows.slice(0, 2) : remaining.slice(0, 2);
    const count = remaining.length + (fault === "count-changed" && cursor ? 1 : 0);
    // The API may limit each response below the requested page size.
    const range = page.length ? `0-${page.length - 1}` : "*";
    return Response.json(page, { headers: fault === "missing-count" ? {} : { "Content-Range": `${range}/${count}` } });
  };

  try {
    await verifyPolicy();
    assert(requests.some((url) => url.pathname.endsWith("/company_entities") && url.searchParams.get("id")?.startsWith("gt.")));
    assert(requests.some((url) => url.pathname.endsWith("/entity_access") && url.searchParams.get("id")?.startsWith("gt.")));
    fault = "grant-error";
    const before = requests.length;
    assert.equal((await allowedEntities(actor("owner"))).length, firstWorkspace.length);
    assert(requests.slice(before).every((url) => url.pathname.endsWith("/company_entities")));
    await assert.rejects(allowedEntities(actor("sales")), status(503, /Could not verify location access/));
    await assert.rejects(productionAccess(actor("owner"), id(11)), status(503, /Production storage is unavailable/));
    for (const failure of ["missing-count", "empty-page", "count-changed", "wrong-business", "wrong-grantee", "duplicate-page"] as const) {
      fault = failure;
      const start = requests.length;
      await assert.rejects(requireVisit(actor("sales"), id(411)), status(503));
      assert(requests.slice(start).every((url) => !url.pathname.endsWith("/sales_visits")));
      await assert.rejects(productionAccess(actor("admin"), id(11)), status(503));
    }
  } finally {
    globalThis.fetch = actualFetch;
  }
  console.log("PASS: Sales and Production facts through the Supabase SDK with scoped pagination, role and workspace checks, and failed/incomplete reads");
}

export async function verifyPostgresBranchFacts(cluster: Pick<Cluster, "client" | "port">) {
  assert.equal(cluster.client.host, "127.0.0.1");
  assert.equal(cluster.client.database, database);
  const url = `postgresql://postgres@127.0.0.1:${cluster.port}/${database}`;
  process.env.THREADFLO_SALES_TEST_DATABASE_URL = url;
  process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL = url;
  try {
    await cluster.client.query(`
      create table company_entities (id uuid primary key, business_group_id uuid);
      create table entity_access (user_id uuid, company_entity_id uuid references company_entities(id), permissions jsonb);
      create table sales_visits (id uuid primary key, business_id uuid, company_entity_id uuid, status text);
    `);
    for (const branch of branches) await cluster.client.query("insert into company_entities values ($1,$2)", [branch.id, branch.business_group_id]);
    for (const item of grants) await cluster.client.query("insert into entity_access values ($1,$2,$3)", [item.user_id, item.company_entity_id, item.permissions]);
    for (const visit of visits) await cluster.client.query("insert into sales_visits values ($1,$2,$3,$4)", [visit.id, visit.business_id, visit.company_entity_id, visit.status]);
    await verifyPolicy();
    await cluster.client.query("drop table entity_access");
    assert.equal((await allowedEntities(actor("owner"))).length, firstWorkspace.length);
    await assert.rejects(allowedEntities(actor("sales")), status(503, /Could not verify location access/));
    await assert.rejects(productionAccess(actor("owner"), id(11)), status(503, /Production storage is unavailable/));
  } finally {
    await Promise.all([closeSalesDB(), closeProductionDB()]);
    delete process.env.THREADFLO_SALES_TEST_DATABASE_URL;
    delete process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL;
  }
  console.log("PASS: policy parity and unavailable grants through disposable PostgreSQL adapters");
}

async function main() {
  process.env.SATVASEEKR_APP_ENV = "development";
  process.env.VERCEL_ENV = "development";
  delete process.env.THREADFLO_SALES_TEST_DATABASE_URL;
  delete process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL;
  await verifyRestTransport();
  if (process.argv.includes("--postgres")) {
    const cluster = await startCluster(database);
    if (typeof cluster === "string") throw new Error(cluster);
    try {
      await verifyPostgresBranchFacts(cluster);
    } finally {
      await cluster.stop();
    }
  }
}

if (process.argv[1]?.endsWith("/branch-facts-tests.ts")) {
  void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}
