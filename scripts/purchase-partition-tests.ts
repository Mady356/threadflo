import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {retailPurchaseFixture,id} from './retail-test-fixture';
import {hashPayload} from '../lib/server/operational/authz';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {purchaseIntent} from '../lib/threadflo/retail-workflow';
import {partitionErrors} from '../lib/threadflo/receipt-partitions';

async function main(){
 const db=await retailPurchaseFixture();
 try{
  await db.exec(await readFile('supabase/migrations/084_purchase_receipt_partitions.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/100_receipt_size_allocations.sql','utf8'));
  await db.exec(`insert into inventory_locations values('${id(50)}','${id(3)}','store');
   create table production_jobs(id uuid,product_id uuid,workspace jsonb,status text);
   create table sales_visits(id uuid,status text);create table sales_visit_lines(visit_id uuid,product_id uuid,handed numeric,returned numeric,quantity numeric);
   create table purchase_returns(id uuid primary key default gen_random_uuid(),purchase_entry_id uuid,supplier_id uuid,reason text,status text,total_amount numeric,product_id uuid,quantity numeric);
   alter table inventory_movements add column from_location_id uuid;`);
  for(const file of ['046_purchase_return_safeguards','085_purchase_return_physical_identity'])await db.exec(await readFile(`supabase/migrations/${file}.sql`,'utf8'));
  const document=(n:number):VoucherDocument=>({id:id(n),form:'pe',h:{item_identity_version:3,party:id(4),supplier_name:'Kalpana',company_entity_id:id(3),godown:id(5),bill_no:`PARTITION-${n}`,date:'2026-11-01',physical_receipt_confirmed:true,reverse:false},conf:{},history:[],lines:[{id:id(n+1),pid:'',code:'Test',supplierCode:`TEST-${n}`,category:'saree',name:'Saree',qty:5,rate:100,unit:'pcs',gst:0,receiptPartitions:JSON.stringify([{id:id(90),colour:'Blue',quantity:2,location:id(50)}])}]});
  async function post(doc:VoucherDocument){doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const totals=calculate(doc,false);return(await db.query<any>('select share_post_purchase($1,$2,$3,$4,$5,false) r',[id(1),id(2),id(9),doc,{...totals,tax:totals.igst+totals.cgst+totals.sgst}])).rows[0].r;}
  const doc=document(300);const sized=JSON.parse(String(doc.lines[0].receiptPartitions));sized[0].size='M';doc.lines[0].receiptPartitions=JSON.stringify(sized);assert.deepEqual(partitionErrors(doc.lines[0]),[]);
  assert.deepEqual(partitionErrors({...doc.lines[0],receiptPartitions:'[]'}),[]);
  assert(partitionErrors({...doc.lines[0],receiptPartitions:'[null]'}).length);
  const result=await post(doc),product=result.document.lines[0].pid;
  const units=(await db.query<any>("select * from inventory_units where metadata->>'purchaseId'=$1 order by id",[result.purchaseId])).rows;
  assert.equal(units.length,5);assert.equal(units.filter(row=>row.location_id===id(50)&&row.metadata.pieceColour==='Blue').length,2);
  assert(units.filter(row=>row.metadata.pieceColour==='Blue').every(row=>row.metadata.pieceSize==='M'),'Size allocation is persisted on each received physical piece');
  assert.equal(units.filter(row=>row.location_id===id(5)&&row.metadata.pieceColour==='').length,3);
  assert.equal((await db.query<any>('select * from purchase_line_items where purchase_entry_id=$1',[result.purchaseId])).rows.length,1,'Colour groups never duplicate the financial line');
  assert.deepEqual(await post(doc),result,'Colour-group receipt replay is unchanged');
  const replacement=document(310);replacement.lines[0].supplierCode='TEST-300';delete replacement.lines[0].receiptPartitions;const second=await post(replacement);
  const bad=document(320);bad.lines[0].receiptPartitions=JSON.stringify([{id:id(90),colour:'Blue',quantity:6,location:id(50)}]);await assert.rejects(post(bad),/partition_exceeds_received/);
  const before=(await db.query<any>('select count(*) n from purchase_returns')).rows[0].n;
  await db.query('select commit_safe_purchase_return($1,$2,$3,$4,$5,2,$6,$7,$8,200,false)',[id(2),id(9),product,id(50),id(3),result.purchaseId,id(4),'Incorrect colour']);
  const returned=(await db.query<any>("select * from inventory_units where status='returned'")).rows;assert.equal(returned.length,2);assert(returned.every(row=>Number(row.quantity)===1&&row.barcode&&row.metadata.purchaseId===result.purchaseId&&row.metadata.pieceRevision===1));
  await assert.rejects(db.query('select commit_safe_purchase_return($1,$2,$3,$4,$5,1,$6,$7,$8,100,false)',[id(2),id(9),product,id(50),id(3),result.purchaseId,id(4),'Again']),/original_stock_unavailable/);
  assert.equal((await db.query<any>('select count(*) n from purchase_returns')).rows[0].n,Number(before)+1,'Failed return is atomic');
  assert.equal((await db.query<any>("select count(*) n from inventory_units where metadata->>'purchaseId'=$1 and status='in_stock'",[second.purchaseId])).rows[0].n,5,'A return cannot consume a different original purchase');
  console.log('PASS receipt colour/location partitions, one financial line, unspecified remainder, exact replay, invalid quantity rollback, origin-bound serialized supplier returns, immutable barcodes and newer-receipt isolation.');
 }finally{await db.close();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
