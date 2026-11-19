import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {transferEffects,type Transfer} from '../lib/production/transfers';
import type {Stock} from '../lib/production/workspace';
const id=(n:number)=>`98000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function main(){const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);create table company_entities(id uuid primary key,business_group_id uuid);
 create table user_profiles(user_id uuid,business_id uuid,role text);create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
 create table operational_idempotency_keys(business_id uuid,operation text,idempotency_key text,request_hash text,status text,response_snapshot jsonb,updated_at timestamptz,unique(business_id,operation,idempotency_key));
 create table production_jobs(id uuid,workspace jsonb,business_group_id uuid,company_entity_id uuid,workspace_revision integer);
 create table inventory_units(id uuid primary key,product_id uuid,location_id uuid,company_entity_id uuid,quantity numeric,status text,sku text,barcode text,cost_price numeric,selling_price numeric,metadata jsonb,created_at timestamptz,updated_at timestamptz);
 create table products(id uuid primary key,business_group_id uuid);create table inventory_locations(id uuid primary key,company_entity_id uuid);
 create table inventory_movements(id uuid,business_group_id uuid,product_id uuid,from_location_id uuid,to_location_id uuid,from_entity_id uuid,to_entity_id uuid,movement_type text,quantity numeric,reason text,related_entity_type text,related_entity_id uuid,authorized_by uuid,created_by uuid,created_at timestamptz);
 insert into businesses values('${id(1)}');insert into business_groups values('${id(2)}','${id(1)}');insert into company_entities values('${id(3)}','${id(2)}');insert into user_profiles values('${id(4)}','${id(1)}','owner'),('${id(5)}','${id(1)}','sales');insert into inventory_locations values('${id(6)}','${id(3)}'),('${id(7)}','${id(3)}');insert into products values('${id(10)}','${id(2)}'),('${id(11)}','${id(2)}'),('${id(12)}','${id(2)}');`);
 await db.exec(await readFile('supabase/migrations/048_production_committed_response.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/097_godown_transfer_lifecycle.sql','utf8'));
 const stocks:Stock[]=['in_stock','reserved','damaged'].map((status,index)=>({id:id(20+index),product_id:id(10+index),company_entity_id:id(3),location_id:id(6),quantity:6,sku:'CODE-'+index,barcode:'BAR-'+index,status,cost_price:50,selling_price:100,metadata:{unit:index===1?'m':'pcs',...(status==='reserved'?{reservation:'existing-order'}:status==='damaged'?{condition:'quality_hold'}:{})}}));
 for(const stock of stocks)await db.query('insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,sku,barcode,status,cost_price,selling_price,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[stock.id,stock.product_id,stock.company_entity_id,stock.location_id,stock.quantity,stock.sku,stock.barcode,stock.status,stock.cost_price,stock.selling_price,stock.metadata]);
 let document:Transfer={id:id(30),entity:id(3),reference:'TR-TEST',revision:0,status:'draft',from:id(6),to:id(7),date:'2026-11-18',lines:stocks.map((stock,index)=>({id:id(40+index),stockId:stock.id,productId:stock.product_id,name:'Fixture '+index,code:stock.sku,unit:stock.metadata.unit,quantity:2,received:0})),createdBy:id(4),createdAt:'',updatedAt:''};
 const readStocks=async()=>(await db.query<any>('select * from inventory_units')).rows.map(row=>({...row,quantity:Number(row.quantity),cost_price:Number(row.cost_price),selling_price:Number(row.selling_price)})) as Stock[];
 const prepare=async(action:'save'|'dispatch'|'arrive',arrivals:{id:string;quantity:number}[]=[],op=randomUUID())=>({op,...transferEffects(document.revision?document:null,document,action,arrivals,await readStocks(),id(4),op,'2026-11-18T12:00:00Z',randomUUID)});
 const commit=async(prepared:Awaited<ReturnType<typeof prepare>>,revision=document.revision,hash=JSON.stringify(prepared),actor=id(4))=>(await db.query<any>('select commit_godown_transfer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r',[id(1),id(2),id(3),actor,document.id,revision,prepared.op,hash,prepared.document,prepared.effect])).rows[0].r;
 const saved=await prepare('save');document=(await commit(saved)).document;assert.equal((await readStocks()).length,3);assert.equal((await db.query<any>('select count(*) n from inventory_movements')).rows[0].n,0,'Draft moves no stock');
 const dispatch=await prepare('dispatch'),dispatched=await commit(dispatch);assert.deepEqual(await commit(dispatch,1),dispatched);document=dispatched.document;assert.equal(document.status,'in_transit');let rows=await readStocks();assert.equal(rows.filter(stock=>stock.location_id===id(7)&&stock.quantity>0).length,0,'Nothing available at destination before arrival');assert.equal(rows.filter(stock=>stock.status==='in_transit').length,3);
 const partial=await prepare('arrive',document.lines.map(line=>({id:line.id,quantity:1}))),arrived=await commit(partial);assert.deepEqual(await commit(partial,2),arrived);document=arrived.document;assert.equal(document.status,'in_transit');assert(document.lines.every(line=>line.received===1));
 rows=await readStocks();for(const original of stocks){const received=rows.find(stock=>stock.location_id===id(7)&&stock.product_id===original.product_id&&stock.quantity>0)!;assert.equal(received.status,original.status);assert.equal(received.barcode,original.barcode);assert.equal(received.cost_price,50);assert.equal(received.metadata.reservation,original.metadata.reservation);assert.equal(received.metadata.condition,original.metadata.condition);}
 const final=await prepare('arrive',document.lines.map(line=>({id:line.id,quantity:1}))),finalized=await commit(final);document=finalized.document;assert.equal(document.status,'arrived');assert.equal((await readStocks()).filter(stock=>stock.status==='in_transit'&&stock.quantity>0).length,0);
 assert.equal((await readStocks()).reduce((sum,stock)=>sum+stock.quantity,0),18,'Stock quantity conserved across all stages');assert.equal((await db.query<any>('select count(*) n from inventory_movements')).rows[0].n,9,'Retries produce no extra movements');
 assert.throws(()=>transferEffects(document,document,'arrive',[],stocks,id(4),randomUUID(),'2026-11-18T12:00:00Z',randomUUID),/cannot be edited/);
 await assert.rejects(commit(final,3,'changed'),/operation_payload_changed/);
 await assert.rejects(commit({...final,op:randomUUID()},3,undefined,id(5)),/transfer_scope_denied/);
 assert.equal((await db.query<any>(`select has_function_privilege('authenticated','commit_godown_transfer(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb)','execute') ok`)).rows[0].ok,false);
 console.log('PASS real SQL transfer lifecycle: draft no effects; dispatch unavailable at both locations; partial/final arrival; exact retry; no duplicate moves; original reservation/hold/barcode/cost retained; role fence; conserved quantities.');
}finally{await db.close();}}
void main().catch(error=>{console.error(error);process.exitCode=1;});
