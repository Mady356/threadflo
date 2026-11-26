import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {Client,Pool} from 'pg';
import type {PGlite} from '@electric-sql/pglite';
import {retailPurchaseFixture,addRetailSalesFixture,id} from './retail-test-fixture';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {purchaseIntent} from '../lib/threadflo/retail-workflow';
import {hashPayload} from '../lib/server/operational/authz';
async function main(){
 const input=process.env.THREADFLO_PURCHASE_TEST_DATABASE_URL;assert(input,'Set a new isolated loopback database.');const url=new URL(input);assert(['127.0.0.1','localhost'].includes(url.hostname)&&url.pathname==='/threadflo_purchase_isolated_20261120','Refusing any database except the explicit disposable fixture.');
 const client=new Client({connectionString:input}),pool=new Pool({connectionString:input,max:5});await client.connect();try{
 assert.equal((await client.query("select 1 from pg_tables where schemaname='public'")).rowCount,0,'Refusing nonempty database.');
 const adapter={exec:(sql:string)=>client.query(sql),query:(sql:string,values:unknown[])=>client.query(sql,values)} as unknown as PGlite;await retailPurchaseFixture(adapter);await addRetailSalesFixture(adapter);
 await client.query(`set statement_timeout='15s';alter table production_jobs add column product_id uuid;alter table production_jobs add column workspace jsonb;create table purchase_returns(id uuid primary key default gen_random_uuid(),purchase_entry_id uuid,supplier_id uuid,reason text,status text,total_amount numeric,product_id uuid,quantity numeric,accounting_date date,created_at timestamptz default now());create table bridge_return_commands(event_id uuid primary key,business_id uuid,request_hash text,request jsonb,result jsonb);`);
 for(const file of ['084_purchase_receipt_partitions','100_receipt_size_allocations','20261120194245_purchase_receiving_completion','046_purchase_return_safeguards','085_purchase_return_physical_identity'])await client.query(await readFile(`supabase/migrations/${file}.sql`,'utf8'));
 const financial=await readFile('supabase/migrations/074_bridge_settlements_returns.sql','utf8'),start=financial.indexOf('create function bridge_commit_purchase_return('),end=financial.indexOf('end $$;',start)+7;await client.query(financial.slice(start,end));await client.query(await readFile('supabase/migrations/20261120195352_purchase_return_batches.sql','utf8'));
 async function post(quantity:number,received:number){const doc:VoucherDocument={id:randomUUID(),form:'pe',h:{item_identity_version:3,purchase_receiving_version:1,physical_receipt_confirmed:true,party:id(4),supplier_name:'Kalpana',company_entity_id:id(3),godown:id(5),bill_no:randomUUID(),date:'2026-10-01',reverse:false},conf:{},history:[],lines:[{id:randomUUID(),pid:'',name:'Concurrency fixture',code:'Fixture/Concurrent',supplierCode:'CONCURRENT',category:'kurta',qty:quantity,receivedQty:received,unit:'pcs',rate:100,gst:0,hsn:'6204',receiptPartitions:JSON.stringify([{id:'navy-m',colour:'Navy',size:'M',quantity:received,location:id(5)}])}]};doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const t=calculate(doc,false);return(await client.query('select share_post_purchase($1,$2,$3,$4,$5,false) r',[id(1),id(2),id(9),doc,{...t,tax:0}])).rows[0].r;}
 const request=(record:any,received:number)=>[{id:record.document.lines[0].id,receivedQty:received,partitions:[{id:'navy-m',colour:'Navy',size:'M',quantity:received,location:id(5)}]}];
 const receive=(record:any,event:string,revision:number,received:number)=>pool.query('select purchase_receive_remaining($1,$2,$3,$4,$5,$6,$7) r',[id(1),id(2),id(9),record.purchaseId,event,revision,JSON.stringify(request(record,received))]);
 const stock=async(record:any)=>Number((await client.query("select coalesce(sum(quantity),0) q from inventory_units where metadata->>'purchaseId'=$1 and status='in_stock'",[record.purchaseId])).rows[0].q);
 const first=await post(10,6),race=await Promise.allSettled([receive(first,randomUUID(),0,8),receive(first,randomUUID(),0,9)]);assert.equal(race.filter(row=>row.status==='fulfilled').length,1);assert.equal(race.filter(row=>row.status==='rejected').length,1);
 const event=randomUUID(),replay=await Promise.all([receive(first,event,1,10),receive(first,event,1,10)]);assert.deepEqual(replay[0].rows,replay[1].rows);assert.equal(await stock(first),10);assert.equal((await client.query('select * from purchase_receiving_events where purchase_id=$1',[first.purchaseId])).rowCount,2);assert.equal((await client.query('select * from accounting_transactions where related_entity_id=$1',[first.purchaseId])).rowCount,1);
 function returnGoods(record:any,quantity:number,event=randomUUID()){return pool.query('select purchase_return_batch($1,$2,$3,$4,$5,current_date,$6,$7,false) r',[id(1),id(2),id(9),record.purchaseId,event,'Concurrency fixture',JSON.stringify([{productId:record.document.lines[0].pid,location:id(5),quantity,credit:quantity*100,operationId:id(800),requestHash:'fixture-return'}])]);}
 const returns=await Promise.allSettled([returnGoods(first,6),returnGoods(first,6)]);assert.equal(returns.filter(row=>row.status==='fulfilled').length,1);assert.equal(await stock(first),4);
 const mixed=await post(20,10);const outcomes=await Promise.all([receive(mixed,randomUUID(),0,20),returnGoods(mixed,8)]);assert.equal(outcomes.length,2);assert.equal(await stock(mixed),12,'Concurrent receipt and return are deadlock-free and preserve exact net custody');
 const same=await post(5,5),returnId=randomUUID(),repeat=await Promise.all([returnGoods(same,2,returnId),returnGoods(same,2,returnId)]);assert.deepEqual(repeat[0].rows,repeat[1].rows);assert.equal(await stock(same),3);
 console.log('PASS native PostgreSQL: one winning receipt revision, concurrent original-event replay, no duplicate accounting, one winning competing return, atomic return replay and deadlock-free receipt-versus-return custody.');
 }finally{await pool.end();await client.end();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
