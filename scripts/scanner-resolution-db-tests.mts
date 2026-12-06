// Isolated native PostgreSQL. No configured application database or device is used.
import pg from "pg";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  PLATFORM,
  migrationFiles,
  migrationText,
  startCluster,
} from "./security-pg17-harness";
import { resolveCandidates } from "../lib/scanner/identity";
import { blankJob } from "../lib/production/workspace";

const databaseName = "threadflo_sales_v2_test_scanner";
const fixturePort = process.env.SCANNER_LOCAL_FIXTURE_PORT;
if (fixturePort && !/^\d{4,5}$/.test(fixturePort))
  throw Error("Expected a loopback fixture port");
const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
async function localFixture() {
  if (!fixturePort) return startCluster(databaseName);
  const config = {
    host: "127.0.0.1",
    port: Number(fixturePort),
    user: "postgres",
  };
  const database = "threadflo_scanner_fixture_" + suffix;
  const admin = new pg.Client({ ...config, database: "postgres" });
  await admin.connect();
  try {
    await admin.query("create database " + database);
  } finally {
    await admin.end();
  }
  const client = new pg.Client({ ...config, database });
  await client.connect();
  return { client, stop: () => client.end() };
}
const cluster = await localFixture();
if (typeof cluster === "string") throw Error(cluster);
const db = cluster.client;
try {
  await db.query(PLATFORM);
  const files = await migrationFiles(true);
  for (const file of files) {
    try {
      const sql = await migrationText(file);
      // The optional shared native server has cluster-wide principals. Give only this
      // fixture's private Bridge transport roles unique names on fresh replay.
      await db.query(
        fixturePort
          ? sql.replace(
              /\bbridge_research_(owner|runtime|cleanup|migration_installer)\b/g,
              "scanner_" + suffix + "_$1",
            )
          : sql,
      );
    } catch (e) {
      throw new Error(file.name + ": " + String(e));
    }
  }
  const user = "20000000-0000-4000-8000-000000000001";
  await db.query(
    "insert into auth.users(id,email) values($1,'scanner@fixture.invalid')",
    [user],
  );
  async function shop(code: string, group: string = randomUUID()) {
    const entity = randomUUID(),
      location = randomUUID(),
      product = randomUUID();
    await db.query("insert into businesses(id,name) values($1,'Fixture')", [
      group,
    ]);
    await db.query(
      "insert into business_groups(id,name,auth_business_id) values($1,'Fixture',$1)",
      [group],
    );
    await db.query(
      "insert into company_entities(id,name,business_group_id) values($1,'Branch',$2)",
      [entity, group],
    );
    await db.query(
      "insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Counter',$2,$3)",
      [location, entity, group],
    );
    await db.query(
      "insert into products(id,title,sku,business_group_id,current_entity_id,status) values($1,'Fictional saree',$2,$3,$4,'active')",
      [product, code, group, entity],
    );
    return { group, entity, location, product };
  }
  const a = await shop("FIC-A-01", "20000000-0000-4000-8000-000000000003"),
    b = await shop("OTHER-22");
  async function stock(barcode: string, serial: boolean) {
    const id = randomUUID();
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,sku,barcode,metadata) values($1,$2,$3,$4,'in_stock',1,'FIC-A-01',$5,$6)",
      [
        id,
        a.product,
        a.entity,
        a.location,
        barcode,
        serial ? { physicalIdentityVersion: 1, unit: "pcs" } : { unit: "pcs" },
      ],
    );
    return id;
  }
  const lot = await stock("FICBARA0001", false),
    piece = await stock("TFP-000184", true);
  const resolve = async (
    code: string,
    scope: { group: string; entity: string; location: string | null } = a,
    production = true,
  ) =>
    resolveCandidates(
      (
        await db.query(
          "select scanner_label_candidates($1,$2,$3,$4,$5,$6) rows",
          [scope.group, scope.entity, scope.location, code, production, user],
        )
      ).rows[0].rows,
    );
  const match = async (code: string, kind: string, id: string) => {
    const r = await resolve(code);
    assert.equal(r.kind, "match", code);
    assert.equal(r.record.kind, kind);
    assert.equal(r.record.id, id);
    return r.record;
  };
  assert.deepEqual(
    await match("fic-a-01", "product", a.product),
    await match("FIC-A-01", "product", a.product),
  );
  assert.equal((await resolve("FIC-A-O1")).kind, "suggestion");
  for (const text of [
    "FICA01",
    "FIC-A-1",
    " FIC-A-01",
    "TFP-000185",
    "OTHER-22",
  ])
    assert.equal((await resolve(text)).kind, "unknown", text);
  assert.equal((await resolve("FIC-A-01", b)).kind, "unknown");
  assert.equal(
    (await resolve("FICBARA0001", { ...a, location: b.location })).kind,
    "unknown",
  );
  for (const code of ["FIC-A-01", "FIC-A-O1"]) {
    assert.equal(
      (await resolve(code, { ...a, location: b.location }, false)).kind,
      "unknown",
    );
  }
  assert.equal((await match("ficbara0001", "lot", lot)).productId, a.product);
  assert.equal(
    (await match("TFP-000184", "piece", piece)).productId,
    a.product,
  );
  const related = async () =>
    (
      await db.query("select id from scanner_related_jobs($1,$2,$3,$4)", [
        a.group,
        a.entity,
        a.product,
        user,
      ])
    ).rows;
  assert.equal((await related()).length, 0);
  const jobs = [];
  for (const reference of ["JOB-1042", "JOB-0981"]) {
    const id = randomUUID(),
      job = blankJob(id, a.entity, new Date().toISOString());
    job.reference = reference;
    await db.query(
      "insert into production_jobs(id,business_group_id,company_entity_id,product_id,stage,status,workspace,created_by) values($1,$2,$3,$4,'karigar','completed',$5,$6)",
      [id, a.group, a.entity, a.product, job, user],
    );
    jobs.push(id);
    assert.equal(
      (await match(reference.toLowerCase(), "job", id)).code,
      reference,
    );
  }
  assert.equal((await related()).length, 2);
  await db.query(
    "update inventory_units set status='in_production',metadata=metadata || jsonb_build_object('productionJob',$2::uuid) where id=$1",
    [piece, jobs[0]],
  );
  assert.equal(
    (await match("tfp-000184", "piece", piece)).reason,
    "in production",
  );
  assert.equal((await match("TFP-000184", "piece", piece)).id, piece);
  const branch = randomUUID(),
    restrictedProduct = randomUUID();
  await db.query(
    "insert into company_entities(id,name,business_group_id) values($1,'Other branch',$2)",
    [branch, a.group],
  );
  await db.query(
    "insert into products(id,title,sku,business_group_id,current_entity_id,status) values($1,'Other branch item','BRANCH-ONLY-08',$2,$3,'active')",
    [restrictedProduct, a.group, branch],
  );
  assert.equal((await resolve("BRANCH-ONLY-08")).kind, "unknown");
  assert.equal((await resolve("BRANCH-ONLY-09")).kind, "unknown");
  assert.equal(
    (await resolve("FIC-A-01", { ...a, entity: branch, location: null })).kind,
    "unknown",
  );
  await db.query(
    "insert into products(id,title,sku,business_group_id,current_entity_id,status) values($1,'Case collision','fic-a-01',$2,$3,'active')",
    [randomUUID(), a.group, a.entity],
  );
  assert.equal((await resolve("FIC-A-01")).kind, "ambiguous");
  assert.equal((await resolve("fic-a-01")).kind, "ambiguous");
  await stock("tfp-000184", true);
  assert.equal((await resolve("TFP-000184")).kind, "ambiguous");
  const signature =
    "scanner_label_candidates(uuid,uuid,uuid,text,boolean,uuid)";
  for (const role of ["anon", "authenticated", "service_role"]) {
    const permission = (
      await db.query("select has_function_privilege($1,$2,'execute') ok", [
        role,
        signature,
      ])
    ).rows[0].ok;
    assert.equal(permission, role === "service_role");
  }
  if (process.env.SCANNER_TEST_HTTP === "1" && "port" in cluster) {
    const base = "http://127.0.0.1:3197",
      token = randomUUID();
    const database =
      "postgresql://postgres@127.0.0.1:" + cluster.port + "/" + databaseName;
    const app = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "dev",
        "-H",
        "127.0.0.1",
        "-p",
        "3197",
      ],
      {
        stdio: ["ignore", "inherit", "inherit"],
        env: {
          ...process.env,
          THREADFLO_SALES_TEST_DATABASE_URL: database,
          THREADFLO_PRODUCTION_TEST_DATABASE_URL: database,
          THREADFLO_SALES_TEST_TOKEN: token,
          THREADFLO_PRODUCTION_TEST_TOKEN: token,
        },
      },
    );
    const exited = once(app, "exit");
    try {
      let ready = false;
      for (let i = 0; i < 60 && !ready; i++) {
        if (app.exitCode !== null)
          throw Error("Isolated scanner server stopped");
        try {
          ready = (await fetch(base + "/login")).ok;
        } catch {}
        if (!ready) await delay(1000);
      }
      assert(ready, "Isolated scanner server ready");
      const read = (
        workflow: string,
        code: string,
        entity = a.entity,
        authorized = true,
      ) =>
        fetch(
          base +
            "/api/scanner/resolve?" +
            new URLSearchParams({
              workflow,
              code,
              entity,
              location: workflow === "sales" ? a.location : "",
              related: workflow === "production" ? "1" : "",
            }),
          {
            headers: {
              Cookie: "satvaseekr_dev_auth=1",
              ...(authorized
                ? {
                    "x-sales-test-token": token,
                    "x-production-test-token": token,
                  }
                : {}),
            },
          },
        );
      for (const workflow of ["find", "sales", "production"]) {
        assert.equal(
          (await read(workflow, "FICBARA0001", a.entity, false)).status,
          401,
        );
        assert.equal((await read(workflow, "OTHER-22", b.entity)).status, 403);
        const response = await read(workflow, "ficbara0001");
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.equal(result.record.id, lot);
        assert.equal(result.record.productId, a.product);
        if (workflow === "production") assert.equal(result.jobs?.length, 2);
      }
      const slip = await (await read("production", "job-1042")).json();
      assert.equal(slip.record.id, jobs[0]);
      console.log(
        "PASS local authenticated HTTP: Find, Production, Sales, real scoped PostgreSQL rows and job history.",
      );
    } finally {
      app.kill("SIGTERM");
      await exited;
    }
  }
  console.log(
    "PASS",
    files.length,
    "operational migrations; two businesses, exact aliases and case, suggestion, collisions, lot/serial origin, job links, stable production identity and database grants.",
  );
} finally {
  await cluster.stop();
}
