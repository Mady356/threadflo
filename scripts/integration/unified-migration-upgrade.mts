import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { blankJob, payable } from "../../lib/production/workspace";
import { basename, join } from "node:path";
import pg from "pg";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "../security-pg17-harness";
import { publicRows, seedMigrationWitness } from "../integration-migration-witness";
import { migrate } from "../../lib/research/db";

const main = "12b1b97dd1343a275cb4ce44cc80c397bffe25cc";
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });

async function operationalUpgrade() {
  const cluster = await startCluster("unified_operational_upgrade");
  if (typeof cluster === "string") throw Error(cluster);
  const db = cluster.client;
  const researchPool = new pg.Pool({ host: "127.0.0.1", port: cluster.port, user: "postgres", database: "unified_operational_upgrade" });
  try {
    await db.query(PLATFORM);
    const mainFiles = git("ls-tree", "-r", "--name-only", main, "supabase/migrations").trim().split("\n");
    const installed = new Set(mainFiles.map(p => basename(p)));
    const files = await migrationFiles(true);
    assert.equal(files.filter(f => installed.has(f.name)).length, installed.size);
    for (const file of files.filter(f => installed.has(f.name))) {
      const path = join("supabase/migrations", file.name);
      assert.equal(await readFile(path, "utf8"), git("show", main + ":" + path), path);
      await db.query(await migrationText(file));
      if (file.name === "20261123203427_sales_v2_collection_documents.sql") await seedMigrationWitness(db);
    }
    await db.query(`with worker as (
      insert into external_parties(name,party_type,business_group_id)
      select 'Upgrade fixture worker','karigar',business_group_id from company_entities limit 1 returning id,business_group_id
    ) insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,debit_account,credit_account,amount)
      select worker.business_group_id,e.id,'payment','worker',worker.id,date '2026-11-23','Worker payable','Cash',125
      from worker join company_entities e using (business_group_id) limit 1`);
    const { rows: [witness] } = await db.query(`select e.id as entity, e.business_group_id as tenant, w.id as worker
      from external_parties w join company_entities e using (business_group_id) where w.name='Upgrade fixture worker'`);
    const job = blankJob(randomUUID(), witness.entity, new Date().toISOString());
    job.worker = witness.worker;
    job.status = "completed";
    job.rate = { status: "agreed", basis: "fixed", due: "approval", rate: 500, approved: 500, version: 1 };
    job.paid = 125;
    await db.query("insert into production_jobs(id,business_group_id,company_entity_id,stage,assigned_party_id,status,workspace) values($1,$2,$3,'karigar',$4,'completed',$5)",
      [job.id, witness.tenant, witness.entity, witness.worker, job]);
    const outstanding = async () => payable((await db.query("select workspace from production_jobs where id=$1", [job.id])).rows[0].workspace);
    assert.equal(await outstanding(), 375);
    const before = await publicRows(db);
    for (const name of ["inventory_units", "customers", "sale_entries", "sales_receipts", "accounting_transactions"]) assert.ok(before[name].count, name);
    await assert.rejects(migrate(researchPool), /dedicated research database/);
    const additions = files.filter(f => !installed.has(f.name));
    for (const file of additions) await db.query(await migrationText(file));
    assert.equal(await outstanding(), 375);
    const cols = Object.fromEntries(Object.entries(before).map(([table, row]) => [table, row.columns]));
    const after = await publicRows(db, cols);
    for (const [table, row] of Object.entries(before)) assert.deepEqual(after[table], row, table);
    const {rows:[security]} = await db.query(`select to_regclass('public.research_migrations') is null as separate,
      not has_table_privilege('authenticated','public.meta_ads_connections','select') as private,
      has_table_privilege('service_role','public.meta_ads_connections','select,insert,update,delete') as service,
      (select relrowsecurity from pg_class where oid='public.meta_ads_connections'::regclass) as rls`);
    assert.deepEqual(security, { separate: true, private: true, service: true, rls: true });
    console.log("PASS populated main upgrade", installed.size, "+", additions.length, "migrations;", Object.keys(before).length,
      "original tables preserved, including stock, barcode, invoice, customer, payment and worker ledger rows. Protected Meta storage and independent research store verified.");
  } finally { await researchPool.end(); await cluster.stop(); }
}

async function researchUpgrade() {
  const cluster = await startCluster("unified_research_upgrade");
  if (typeof cluster === "string") throw Error(cluster);
  const pool = new pg.Pool({ host: "127.0.0.1", port: cluster.port, user: "postgres", database: "unified_research_upgrade" });
  try {
    const dir = "lib/research/migrations";
    const files = (await readdir(dir)).filter(f => f.endsWith(".sql")).sort();
    await pool.query("create table public.research_migrations(name text primary key, applied_at timestamptz default now())");
    for (const name of files.filter(f => Number(f.slice(0, 3)) <= 14)) {
      await pool.query(await readFile(join(dir, name), "utf8"));
      await pool.query("insert into public.research_migrations(name) values ($1)", [name]);
    }
    const insert = await pool.query("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('Upgrade fixture','fixture',now()) returning *");
    await migrate(pool);
    const applied = () => pool.query("select name,applied_at from public.research_migrations order by name");
    const first = await applied();
    assert.deepEqual(first.rows.map(r => r.name), files);
    await migrate(pool);
    assert.deepEqual((await applied()).rows, first.rows);
    assert.deepEqual((await pool.query("select * from research.tenants where id=$1", [insert.rows[0].id])).rows, insert.rows);
    assert.equal((await pool.query("select value from research.store_meta where key='schema_version'")).rows[0].value, "20");
    assert.equal((await pool.query("select count(*) from research.trial_provider_approvals")).rows[0].count, "0");
    console.log("PASS populated research upgrade from 014 through 020, migration replay, retained tenant and zero trial approvals.");
  } finally { await pool.end(); await cluster.stop(); }
}
await operationalUpgrade();
await researchUpgrade();
