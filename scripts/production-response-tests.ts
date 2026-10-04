import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
async function main(){
 const db=new PGlite(),id=(n:number)=>`80000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table operational_idempotency_keys(business_id uuid,operation text,idempotency_key text,request_hash text,status text,response_snapshot jsonb,updated_at timestamptz,unique(business_id,operation,idempotency_key));
   create table production_jobs(id uuid,workspace jsonb,business_group_id uuid,company_entity_id uuid,workspace_revision integer);
   create table inventory_units(id uuid primary key,product_id uuid,location_id uuid,company_entity_id uuid,quantity numeric,status text,metadata jsonb,created_at timestamptz,updated_at timestamptz);
   create table company_entities(id uuid,business_group_id uuid);
   create table products(id uuid,business_group_id uuid);
   create table inventory_locations(id uuid,company_entity_id uuid);
  `);
  await db.exec(await readFile('supabase/migrations/048_production_committed_response.sql','utf8'));
  await db.query('insert into company_entities values($1,$2)',[id(4),id(2)]);
  await db.query('insert into products values($1,$2)',[id(5),id(2)]);
  await db.query('insert into inventory_locations values($1,$2)',[id(6),id(4)]);
  const after={id:id(7),product_id:id(5),location_id:id(6),company_entity_id:id(4),quantity:5,status:'in_stock',metadata:{}};
  const effect={job:null,event:{action:'move'},stocks:[{before:null,after}],movements:[]};
  const run=async(operation:string,payload:unknown,hash='same')=>(await db.query<{result:any}>('select commit_production_workspace($1,$2,$3,$4,$5,$6,$7,$8,$9) result',[id(1),id(2),id(3),id(4),id(8),0,operation,hash,JSON.stringify(payload)])).rows[0].result;
  const result=await run(id(9),effect);
  assert.equal(result.stockChanges[0].after.quantity,5);assert.ok(result.stockChanges[0].after.created_at);
  assert.deepEqual(await run(id(9),effect),result);
  await assert.rejects(run(id(9),effect,'different'),/operation_payload_changed/);
  const before=result.stockChanges[0].after;
  const updated=await run(id(10),{...effect,stocks:[{before,after:{...before,quantity:3}}]});
  assert.equal(updated.stockChanges[0].after.quantity,3);
  await assert.rejects(run(id(11),{...effect,stocks:[{before,after:{...before,quantity:2}}]}),/stock_revision_conflict/);
  assert.equal(Number((await db.query<{quantity:string}>('select quantity from inventory_units')).rows[0].quantity),3);
  assert.equal((await db.query<{ok:boolean}>(`select has_function_privilege('authenticated','commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)','execute') ok`)).rows[0].ok,false);
  console.log('PASS isolated production response: committed stock rows, timestamps, exact idempotent replay, changed-payload rejection, stale-stock rejection, service-only RPC.');
 }finally{await db.close();}
}
void main();
