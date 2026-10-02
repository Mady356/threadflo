import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {stockBuckets,type StockUnit} from '../lib/passport/shared';
const id=(n:number)=>`40000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function main(){
 const db=new PGlite();
 try {
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create table products(id uuid primary key,business_group_id uuid,current_entity_id uuid,current_location_id uuid);
    create table inventory_locations(id uuid primary key,company_entity_id uuid,name text,location_type text);
    create table inventory_units(id serial primary key,product_id uuid,company_entity_id uuid,location_id uuid,quantity numeric,status text,metadata jsonb);`);
  const migration=await readFile('supabase/migrations/039_passport_stock_summary.sql','utf8');
  await db.exec(migration);await db.exec(migration);
  await db.query('insert into products values($1,$2,$3,$4)',[id(1),id(2),id(3),id(4)]);
  for(const [n,entity,name,type] of [[4,3,'Store','shop_floor'],[5,3,'Godown','godown'],[6,3,'Ravi','external_party'],[7,8,'Private branch','godown']] as const)
    await db.query('insert into inventory_locations values($1,$2,$3,$4)',[id(n),id(entity),name,type]);
  const units:StockUnit[]=[
    {location_id:id(4),quantity:10,status:'in_stock'},
    {location_id:id(4),quantity:1,status:'reserved'},
    {location_id:id(4),quantity:1,status:'in_stock',metadata:{condition:'held'}},
    {location_id:id(5),quantity:6,status:'in_stock'},
    {location_id:id(6),quantity:3,status:'in_production',metadata:{productionJob:'job',unit:'pcs'}},
    {location_id:id(6),quantity:2,status:'in_production',metadata:{productionJob:'job',unit:'pcs'}},
    {location_id:id(6),quantity:99,status:'sold'},
  ];
  const insert=async(u:StockUnit,entity=id(3))=>db.query('insert into inventory_units(product_id,company_entity_id,location_id,quantity,status,metadata) values($1,$2,$3,$4,$5,$6)',[id(1),entity,u.location_id,u.quantity,u.status,u.metadata||{}]);
  for(const u of units)await insert(u);
  await insert({location_id:id(7),quantity:999,status:'in_stock'},id(8));
  const read=async()=> (await db.query<{value:any}>('select passport_stock_summary($1,$2,$3) as value',[id(2),id(1),id(3)])).rows[0].value;
  let summary=await read();
  assert.equal(summary.locations.length,2);assert.equal(summary.locations.find((l:any)=>l.id===id(4)).available,10);
  assert.deepEqual(summary.custody,[{location:'Ravi',quantity:5,unit:'pcs',jobId:'job'}]);
  const edge:StockUnit[]=[
    {location_id:id(4),quantity:2,status:'reserved',metadata:{condition:'held'}},
    {location_id:id(4),quantity:1,status:'in_stock',metadata:{customerOwned:true}},
    {location_id:id(4),quantity:1,status:'in_stock',metadata:{rework:{job:'x'}}},
    {location_id:id(4),quantity:2,status:'in_stock',metadata:{reservation:false,condition:0}},
    {location_id:id(4),quantity:1,status:'in_stock',metadata:{reservation:[],condition:{}}},
  ];
  for(const u of edge)await insert(u);
  // More than the old 10,000-row limit; counts remain exact with a small response.
  await db.query("insert into inventory_units(product_id,company_entity_id,location_id,quantity,status,metadata) select $1,$2,$3,0,'in_stock','{}' from generate_series(1,10001)",[id(1),id(3),id(4)]);
  summary=await read();const {id:_,name,here,...counts}=summary.locations.find((l:any)=>l.id===id(4));
  assert.deepEqual(counts,stockBuckets([...units,...edge].filter(u=>u.location_id===id(4))));assert.equal(here,true);assert.ok(JSON.stringify(summary).length<1500);
  await assert.rejects(db.query('select passport_stock_summary($1,$2,$3)',[id(99),id(1),id(3)]),/Product not available/);
  for(const role of ['anon','authenticated']){await db.exec(`set role ${role}`);await assert.rejects(read(),/permission denied/);await db.exec('reset role');}
  await db.exec('set role service_role');await read();await db.exec('reset role');
  console.log('PASS migration 039: repeatable, JS-equivalent stock buckets, held/reserved overlap, customer-owned/rework exclusion, grouped current custody, tenant isolation, service-only access, >10k units with bounded response.');
 }finally{await db.close();}
}
void main();
