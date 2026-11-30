import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { blankJob, payable } from "../../lib/production/workspace";
import { join } from "node:path";
import pg from "pg";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "../security-pg17-harness";
import { publicRows, seedMigrationWitness } from "../integration-migration-witness";
import { migrate } from "../../lib/research/db";

const main = "12b1b97dd1343a275cb4ce44cc80c397bffe25cc";
const published = "d8eefd4cb5d955b757b15b9da3cd8535c26d8dec";
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
const importMigrations = [
  "20261130060401_source_faithful_handover.sql", "20261130060402_verified_opening_position.sql",
  "20261130060403_historical_financial_events.sql", "20261130060404_opening_continuations.sql",
  "20261130060405_opening_advance_applications.sql", "20261130060406_historical_source_corrections.sql",
  "20261130060407_migration_read_checks_and_receipt_prices.sql",
];

async function verifiedSources(revision: string, count: number) {
  const dir = "supabase/migrations/";
  const entries = git("ls-tree", "-r", "-z", revision, dir).split("\0").filter(Boolean);
  assert.equal(entries.length, count, revision);
  const names = new Set<string>();
  for (const entry of entries) {
    const [header, path] = entry.split("\t");
    const [, type, blob] = header.split(" ");
    assert.equal(type, "blob");
    const data = await readFile(path);
    const actual = createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
    assert.equal(actual, blob, `${revision}:${path}`);
    names.add(path.slice(dir.length));
  }
  return names;
}

type TableSnapshot = Awaited<ReturnType<typeof publicRows>>;
async function retainedTables(db: pg.Client, previous: TableSnapshot) {
  const columns = Object.fromEntries(Object.entries(previous).map(([name, row]) => [name, row.columns]));
  const current = await publicRows(db, columns);
  for (const [name, row] of Object.entries(previous)) assert.deepEqual(current[name], row, name);
  return createHash("sha256").update(JSON.stringify(previous)).digest("hex");
}

async function seedNativeReadWitness(db: pg.Client) {
  const { rows: [scope] } = await db.query(`select g.auth_business_id business, g.id tenant,
    u.id actor, e.id entity, c.id customer, i.location_id location, i.product_id product, i.barcode
    from public.inventory_units i join public.company_entities e on e.id=i.company_entity_id
    join public.business_groups g on g.id=e.business_group_id
    join public.customers c on c.business_group_id=g.id and c.name='Fictional customer'
    join auth.users u on u.email='migration-witness@fixture.invalid'
    where i.barcode='FICTIONAL-MIGRATION-WITNESS'`);
  assert(scope);
  const restricted = randomUUID(), supplier = randomUUID(), purchase = randomUUID();
  await db.query("insert into auth.users(id,email) values($1,'upgrade-reader@fixture.invalid')", [restricted]);
  await db.query(`insert into user_profiles(user_id,business_id,full_name,role) values
    ($1,$2,'Upgrade owner','owner'),($3,$2,'Upgrade production user','production')`, [scope.actor, scope.business, restricted]);
  await db.query(`insert into external_parties(id,business_group_id,name,party_type)
    values($1,$2,'Native upgrade supplier','supplier')`, [supplier, scope.tenant]);
  await db.query(`insert into purchase_entries(id,business_group_id,company_entity_id,supplier_id,invoice_number,invoice_date,total,status,raw_ocr_payload)
    values($1,$2,$3,$4,'PI-UPGRADE-NATIVE','2026-11-23',750,'confirmed','{}')`, [purchase, scope.tenant, scope.entity, supplier]);
  await db.query(`insert into purchase_payments(id,business_id,company_entity_id,supplier_id,purchase_id,amount,mode,accounting_date,actor_id)
    values($1,$2,$3,$4,$5,150,'Cash','2026-11-23',$6)`, [randomUUID(), scope.business, scope.entity, supplier, purchase, scope.actor]);
  await db.query("update inventory_units set selling_price=325,cost_price=175 where barcode=$1", [scope.barcode]);
  return { ...scope, restricted, supplier };
}

async function nativeReads(db: pg.Client, scope: Awaited<ReturnType<typeof seedNativeReadWitness>>) {
  const account = async (party: string, kind: string, actor: string) =>
    (await db.query("select party_account_read($1,$2,$3,$4,$5,$6,0) result",
      [scope.business, scope.tenant, scope.entity, actor, party, kind])).rows[0].result;
  const stock = async (barcode: string | null) =>
    (await db.query("select retail_stock_rows_v2($1,$2,$3,$4,$5) result",
      [scope.tenant, scope.entity, scope.location, scope.product, barcode])).rows[0].result;
  await db.query("set role service_role");
  try {
    const customer = await account(scope.customer, "customer", scope.actor);
    const supplier = await account(scope.supplier, "supplier", scope.actor);
    assert.equal(customer.summary.balanceDue, 400);
    assert.equal(supplier.summary.balanceDue, 600);
    assert(customer.entries.some((row: { kind: string }) => row.kind === "invoice"));
    assert(supplier.entries.some((row: { kind: string }) => row.kind === "supplier_payment"));
    for (const [kind, party] of [["customer", scope.customer], ["supplier", scope.supplier]]) {
      await assert.rejects(account(party, kind, scope.restricted), { code: "42501" });
    }
    const inventory = await stock(null);
    assert.equal(inventory.hasMore, false);
    assert.equal(inventory.rows.length, 1);
    assert.equal(inventory.rows[0].barcode, scope.barcode);
    assert.equal(inventory.rows[0].quantity, 1);
    assert.equal(inventory.rows[0].selling_price, 325);
    assert.equal(Object.hasOwn(inventory.rows[0], "cost_price"), false);
    assert.deepEqual(await stock(scope.barcode), inventory);
    return { customer, supplier, inventory };
  } finally { await db.query("reset role"); }
}

async function verifyDefaultGate(db: pg.Client, business: string, actor: string) {
  assert.equal((await db.query("select count(*)::int n from bridge_migration_enrollments")).rows[0].n, 0);
  for (const role of ["anon", "authenticated", "service_role"]) {
    const acl = (await db.query(`select
      has_table_privilege($1::name,'public.bridge_migration_enrollments','select,insert,update,delete,truncate,references,trigger') as enrollment,
      has_function_privilege($1::name,'bridge_migration_enabled(uuid)','execute') as gate,
      has_function_privilege($1::name,'party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer)','execute') as account,
      has_function_privilege($1::name,'retail_stock_rows_v2(uuid,uuid,uuid,uuid,text)','execute') as stock`, [role])).rows[0];
    assert.deepEqual(acl, { enrollment: false, gate: role === "service_role", account: role === "service_role", stock: role === "service_role" }, role);
  }
  await db.query("set role service_role");
  try {
    assert.equal((await db.query("select bridge_migration_enabled($1) enabled", [business])).rows[0].enabled, false);
    await assert.rejects(db.query("select bridge_migration_owner($1,$2)", [business, actor]), { code: "42501", message: "source_migration_disabled" });
  } finally { await db.query("reset role"); }
}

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
    assert.equal((await pool.query("select value from research.store_meta where key='schema_version'")).rows[0].value, "17");
    assert.equal((await pool.query("select count(*) from research.trial_provider_approvals")).rows[0].count, "0");
    console.log("PASS populated research upgrade from 014 through 017, migration replay, retained tenant and zero trial approvals.");
  } finally { await pool.end(); await cluster.stop(); }
}
await operationalUpgrade();
await researchUpgrade();
