import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite(),
  b = "10000000-0000-4000-8000-000000000001",
  u = "10000000-0000-4000-8000-000000000002",
  e = "10000000-0000-4000-8000-000000000003";
const one = async (s, a = []) => (await db.query(s, a)).rows[0];
async function reject(s, a, re) {
  await db.exec("savepoint expected");
  await assert.rejects(db.query(s, a), re);
  await db.exec("rollback to savepoint expected");
}
try {
  await db.exec(`create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;
 create role anon;create role authenticated;create role service_role;
 create table businesses(id uuid primary key,name text);create table user_profiles(id uuid default gen_random_uuid(),user_id uuid,business_id uuid,role text);
 create table business_groups(id uuid primary key,auth_business_id uuid);create table company_entities(id uuid primary key,business_group_id uuid,name text);
 create table inventory_locations(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,name text,location_type text);
 create table products(id uuid primary key default gen_random_uuid(),business_group_id uuid,sku text unique not null,title text,category text,status text,product_type text,origin_entity_id uuid,current_entity_id uuid,source_type text,created_by uuid,metadata jsonb);
 create table customers(id uuid primary key default gen_random_uuid(),business_group_id uuid,name text,phone text,location text,metadata jsonb);
 create table external_parties(id uuid primary key default gen_random_uuid(),business_group_id uuid,name text,party_type text,phone text,gstin text,location text,metadata jsonb);
 insert into businesses values('${b}','Fixture');insert into auth.users values('${u}');insert into user_profiles(user_id,business_id,role) values('${u}','${b}','owner');insert into business_groups values('${b}','${b}');insert into company_entities values('${e}','${b}','Fixture');`);
  for (const n of [
    "053_threadflo_bridge.sql",
    "058_bridge_identity_baseline.sql",
    "075_bridge_shop_import.sql",
    "20261130021225_bridge_shop_historical_ranges.sql",
  ])
    await db.exec(
      readFileSync(
        new URL("../supabase/migrations/" + n, import.meta.url),
        "utf8",
      ),
    );
  await db.exec("begin");
  const d = (
    await one(
      `insert into bridge_devices(business_id,name,secret_hash) values($1,'Fixture','none') returning id`,
      [b],
    )
  ).id;
  const c = await one(
    `insert into erp_connections(business_id,provider,display_name,connection_mode,device_id,config) values($1,'tally','Fixture','bridge_local_http',$2,'{"company":"Fixture","companyGuid":"fixture-guid","expectedCompanyGuid":"fixture-guid"}') returning *`,
    [b, d],
  );
  const scope = (
    await one(
      "select bridge_connection_scope(c)::text as s from erp_connections c where id=$1",
      [c.id],
    )
  ).s;
  const run = await one(
    `insert into bridge_shop_runs(id,business_id,connection_id,connection_scope,as_of,requested_by) values(gen_random_uuid(),$1,$2,$3,'2026-10-01',$4) returning *`,
    [b, c.id, scope, u],
  );
  const task = await one(
    `insert into bridge_shop_tasks(business_id,run_id,task_key,query,status) values($1,$2,'ledgers:page:all','{"dataset":"ledgers","mode":"page"}','queued') returning *`,
    [b, run.id],
  );
  const job = await one(
    `insert into sync_jobs(business_id,connection_id,device_id,operation,category,direction,title,status,is_idempotent,connection_scope,entity_type,entity_id) values($1,$2,$3,'get_shop_data','erp','pull','Shop read','running',true,$4,'shop_import',$5) returning *`,
    [b, c.id, d, scope, task.id],
  );
  await db.query("update bridge_shop_tasks set job_id=$1 where id=$2", [
    job.id,
    task.id,
  ]);
  const record = {
    sourceId: "customer-guid",
    version: "1",
    name: "Existing Customer",
    masterId: 1,
    hash: "a".repeat(64),
    data: {
      GUID: "customer-guid",
      NAME: "Existing Customer",
      PARENT: "Sundry Debtors",
      CLOSINGBALANCE: "-55.00",
      LEDGERMOBILE: "9000000000",
    },
  };
  const args = [
    b,
    task.id,
    job.id,
    "a".repeat(64),
    JSON.stringify([record]),
    null,
  ];
  await db.query("select bridge_stage_shop_page($1,$2,$3,$4,$5,$6)", args);
  await db.query("select bridge_stage_shop_page($1,$2,$3,$4,$5,$6)", args);
  assert.equal(
    (await one("select count(*)::int n from bridge_shop_records")).n,
    1,
  );
  await reject(
    "select bridge_stage_shop_page($1,$2,$3,$4,$5,$6)",
    [...args.slice(0, 3), "b".repeat(64), args[4], null],
    /replay_conflict/,
  );
  await reject(
    "select bridge_stage_shop_page($1,$2,$3,$4,$5,$6)",
    ["20000000-0000-4000-8000-000000000001", ...args.slice(1)],
    /task_missing/,
  );
  await db.query(
    `update bridge_shop_runs set status='ready',report=$1 where id=$2`,
    [JSON.stringify({ hash: "reviewed", blocking: 0 }), run.id],
  );
  await reject(
    "select bridge_approve_shop($1,$2,$3,$4)",
    [b, run.id, u, "wrong"],
    /not_ready/,
  );
  await db.query("update user_profiles set role='viewer' where user_id=$1", [
    u,
  ]);
  await reject(
    "select bridge_approve_shop($1,$2,$3,$4)",
    [b, run.id, u, "reviewed"],
    /owner_required/,
  );
  await db.query("update user_profiles set role='owner' where user_id=$1", [u]);
  await db.query("select bridge_approve_shop($1,$2,$3,$4)", [
    b,
    run.id,
    u,
    "reviewed",
  ]);
  assert.equal(
    (
      await one("select bridge_approve_shop($1,$2,$3,$4) result", [
        b,
        run.id,
        u,
        "reviewed",
      ])
    ).result.replayed,
    true,
  );
  const imported = (
    await one("select bridge_import_shop_master($1,$2,$3,$4,$5,$6,$7,$8) id", [
      b,
      run.id,
      u,
      "ledgers",
      "customer-guid",
      "customer",
      null,
      e,
    ])
  ).id;
  assert.equal(
    (
      await one(
        "select bridge_import_shop_master($1,$2,$3,$4,$5,$6,$7,$8) id",
        [b, run.id, u, "ledgers", "customer-guid", "customer", null, e],
      )
    ).id,
    imported,
  );
  assert.equal((await one("select count(*)::int n from customers")).n, 1);
  assert.equal(
    (await one("select phone from customers where id=$1", [imported])).phone,
    "9000000000",
  );
  await reject(
    "select bridge_import_shop_master($1,$2,$3,$4,$5,$6,$7,$8)",
    [b, run.id, u, "ledgers", "customer-guid", "supplier", null, e],
    /kind_mismatch/,
  );
  await reject(
    "select bridge_import_shop_master($1,$2,$3,$4,$5,$6,$7,$8)",
    [
      b,
      run.id,
      u,
      "ledgers",
      "customer-guid",
      "customer",
      "20000000-0000-4000-8000-000000000001",
      e,
    ],
    /identity_immutable/,
  );
  // Identity reuse across a later scan never creates another master.
  const next = (
    await one(
      `insert into bridge_shop_runs(id,business_id,connection_id,connection_scope,as_of,requested_by,status,report) values(gen_random_uuid(),$1,$2,$3,'2026-10-02',$4,'ready','{"hash":"next","blocking":0}') returning id`,
      [b, c.id, scope, u],
    )
  ).id;
  await db.query(
    "insert into bridge_shop_records select business_id,$1,dataset,source_id,source_version,master_id,name,data_hash,data from bridge_shop_records where run_id=$2",
    [next, run.id],
  );
  await db.query("select bridge_approve_shop($1,$2,$3,$4)", [
    b,
    next,
    u,
    "next",
  ]);
  assert.equal(
    (
      await one(
        "select bridge_import_shop_master($1,$2,$3,$4,$5,$6,$7,$8) id",
        [b, next, u, "ledgers", "customer-guid", "customer", null, e],
      )
    ).id,
    imported,
  );
  await db.query(
    `update erp_connections set config=jsonb_set(config,'{companyGuid}','"other-guid"') where id=$1`,
    [c.id],
  );
  await reject(
    "select bridge_approve_shop($1,$2,$3,$4)",
    [b, next, u, "next"],
    /scope_changed/,
  );
  await db.exec("set local role authenticated");
  await assert.rejects(
    db.query("select * from bridge_shop_records"),
    /permission denied/,
  );
  console.log(
    "Shop import SQL passed: immutable pages, replay, tenant/role/GUID fences, baseline approval and canonical master reuse without duplicates",
  );
} finally {
  await db.close();
}
