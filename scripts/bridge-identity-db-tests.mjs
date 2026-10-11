// Isolated local PostgreSQL fixture only; migration + fictional data roll back.
import { Client } from "pg";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const connectionString = process.env.BRIDGE_RECEIPT_TEST_DATABASE_URL;
assert(connectionString, "Explicit local fixture URL required");
const url = new URL(connectionString);
assert(["127.0.0.1", "localhost"].includes(url.hostname));
assert.equal(url.pathname, "/threadflo_bridge_20261011");
const db = new Client({ connectionString });
await db.connect();
const one = async (sql, args=[]) => (await db.query(sql,args)).rows[0];
const rejected = async (fn, pattern) => {
  await db.query("savepoint expected_rejection");
  await assert.rejects(fn,pattern);
  await db.query("rollback to savepoint expected_rejection");
};
try {
  await db.query("begin");
  const migration = await readFile(new URL("../supabase/migrations/058_bridge_identity_baseline.sql", import.meta.url),"utf8");
  await db.query(migration.replace(/^begin;/," ").replace(/commit;\s*$/," "));
  const seed = await one("select v.*,u.user_id actor from sales_visits v join user_profiles u on u.business_id=v.business_id and u.role='owner' limit 1");
  assert(seed);
  const conn=randomUUID();
  const config={company:"Fixture only",companyGuid:"fixture-company-guid"};
  const scope=JSON.stringify(["tally","bridge_local_http",null,"127.0.0.1",9000,config.company,config.companyGuid]);
  await db.query("insert into erp_connections(id,business_id,provider,display_name,connection_mode,config) values($1,$2,'tally','Identity fixture','bridge_local_http',$3)",[conn,seed.business_id,config]);
  const baseline = () => one("select bridge_approve_identity_baseline($1,$2,$3,$4) result",[seed.business_id,conn,seed.actor,scope]);
  await rejected(baseline,/all_master_snapshots_required/);
  const source={sourceId:"customer-guid",sourceVersion:"1",name:"Existing customer"};
  const jobs={};
  const stage = (kind, records) => one("select bridge_stage_source_records($1,$2,$3,$4,$5) result",[seed.business_id,jobs[kind],scope,kind,JSON.stringify(records)]);
  for (const [kind,operation] of [["customer","get_customers"],["supplier","get_suppliers"],["product","get_items"]]) {
    jobs[kind]=randomUUID();
    await db.query("insert into sync_jobs(id,business_id,connection_id,category,operation,direction,title,status,connection_scope) values($1,$2,$3,'erp',$4,'pull','Read only','running',$5)",[jobs[kind],seed.business_id,conn,operation,scope]);
    await stage(kind,kind==="customer"?[source]:[]);
  }
  await stage("customer",[source]);
  assert.equal(Number((await one("select count(*) n from bridge_source_records where connection_id=$1",[conn])).n),1);
  await rejected(()=>stage("customer",[{...source,name:"Changed without version"}]),/source_version_content_changed/);
  await rejected(()=>stage("customer",[source,source]),/duplicate_source_identity/);
  await rejected(baseline,/unreviewed_identities/);
  const record=await one("select id from bridge_source_records where connection_id=$1",[conn]);
  const customer=randomUUID();
  await db.query("insert into customers(id,business_group_id,name) values($1,$2,'Existing fictional customer')",[customer,seed.business_group_id]);
  const otherBusiness=randomUUID(),otherGroup=randomUUID(),otherCustomer=randomUUID();
  await db.query("insert into businesses(id,name) values($1,'Other isolated fixture business')",[otherBusiness]);
  await db.query("insert into business_groups(id,name,auth_business_id) values($1,'Other isolated fixture group',$2)",[otherGroup,otherBusiness]);
  await db.query("insert into customers(id,business_group_id,name) values($1,$2,'Same name, wrong tenant')",[otherCustomer,otherGroup]);
  const supplier=randomUUID(),product=randomUUID();
  await db.query("insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Existing fictional supplier','supplier')",[supplier,seed.business_group_id]);
  await db.query("insert into products(id,business_group_id,title,status) values($1,$2,'Existing fictional item','active')",[product,seed.business_group_id]);
  const review = (canonical=customer,actor=seed.actor) => one("select bridge_review_source_record($1,$2,$3,'linked',$4,'Verified exact original identity',$5) result",[seed.business_id,record.id,actor,canonical,scope]);
  await rejected(()=>review(randomUUID()),/canonical_identity_outside_business/);
  await rejected(()=>review(otherCustomer),/canonical_identity_outside_business/);
  await rejected(()=>review(customer,randomUUID()),/identity_review_not_authorised/);
  const countSql="select (select count(*) from customers) customers,(select count(*) from external_parties) suppliers,(select count(*) from products) products,(select count(*) from sale_entries) sales,(select count(*) from inventory_movements) stock";
  const counts=await one(countSql);
  assert.equal((await review()).result.status,"linked");
  assert.equal((await review()).result.status,"already_reviewed");
  await rejected(()=>review(randomUUID()),/approved_identity_immutable/);
  const approved=(await baseline()).result;
  assert.equal(approved.status,"approved"); assert.equal(approved.automaticEnabled,false);
  assert.deepEqual(await one(countSql),counts);
  for (const [kind,canonicalId] of [["supplier",supplier],["product",product]]) {
    await stage(kind,[{sourceId:`${kind}-guid`,sourceVersion:"1",name:`Existing fixture ${kind}`}]);
    await rejected(baseline,/unreviewed_identities/);
    const row=await one("select id from bridge_source_records where connection_id=$1 and kind=$2",[conn,kind]);
    assert.equal((await one("select bridge_review_source_record($1,$2,$3,'linked',$4,'Verified original fixture identity',$5) result",[seed.business_id,row.id,seed.actor,canonicalId,scope])).result.status,"linked");
  }
  assert.equal((await baseline()).result.status,"approved");
  assert.deepEqual(await one(countSql),counts);
  await stage("customer",[{...source,sourceVersion:"2",name:"Changed customer"}]);
  await rejected(baseline,/unreviewed_identities/);
  await db.query("update erp_connections set config=jsonb_set(config,'{companyGuid}','\"different-company\"') where id=$1",[conn]);
  await rejected(()=>stage("customer",[source]),/source_scope_changed/);
  await rejected(baseline,/source_scope_changed/);
  assert.equal((await one("select has_table_privilege('authenticated','bridge_source_records','INSERT') allowed")).allowed,false);
  assert.equal((await one("select has_function_privilege('authenticated','bridge_approve_identity_baseline(uuid,uuid,uuid,text)','EXECUTE') allowed")).allowed,false);
  console.log("PASS: complete snapshots, stable GUID/version, immutable approved crosswalk, unresolved baseline blocking, owner/tenant checks, company-change fencing, no new masters/money/stock, service-only RPCs.");
} finally {
  await db.query("rollback");
  await db.end();
}
