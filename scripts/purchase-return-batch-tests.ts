import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {retailPurchaseFixture,addRetailSalesFixture,id} from './retail-test-fixture';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {purchaseIntent} from '../lib/threadflo/retail-workflow';
import {hashPayload} from '../lib/server/operational/authz';
import {purchaseReturnReason} from '../lib/threadflo/purchase-linked-history';

async function main(){
 assert.equal(purchaseReturnReason({reason:'Incorrect goods',lines:[]}),'Incorrect goods','Current object requests expose the actual saved reason in linked history');
 assert.equal(purchaseReturnReason([id(1),'2026-10-01','Legacy return reason',[]]),'Legacy return reason','Previously recorded RPC-array requests retain their reason');
 assert.equal(purchaseReturnReason({reason:{text:'not a valid saved reason'}}),'','Malformed request metadata never becomes a fictional event detail');
 const db=await retailPurchaseFixture();
 try{
  await addRetailSalesFixture(db);
  await db.exec(`alter table production_jobs add column product_id uuid;alter table production_jobs add column workspace jsonb;create table purchase_returns(id uuid primary key default gen_random_uuid(),purchase_entry_id uuid,supplier_id uuid,reason text,status text,total_amount numeric,product_id uuid,quantity numeric,accounting_date date,created_at timestamptz default now());create table bridge_return_commands(event_id uuid primary key,business_id uuid,request_hash text,request jsonb,result jsonb);`);
  for(const file of ['084_purchase_receipt_partitions','100_receipt_size_allocations','20261120194245_purchase_receiving_completion','046_purchase_return_safeguards','085_purchase_return_physical_identity'])await db.exec(await readFile(`supabase/migrations/${file}.sql`,'utf8'));
  const financial=await readFile('supabase/migrations/074_bridge_settlements_returns.sql','utf8'),start=financial.indexOf('create function bridge_commit_purchase_return('),end=financial.indexOf('end $$;',start)+7;assert(start>0&&end>start);await db.exec(financial.slice(start,end));
  await db.exec(await readFile('supabase/migrations/20261120195352_purchase_return_batches.sql','utf8'));
  await db.exec(await readFile('supabase/migrations/20261129054000_purchase_return_selected_units.sql','utf8'));
  const doc:VoucherDocument={id:randomUUID(),form:'pe',h:{item_identity_version:3,purchase_receiving_version:1,physical_receipt_confirmed:true,party:id(4),supplier_name:'Kalpana',company_entity_id:id(3),godown:id(5),bill_no:'ATOMIC-RETURN-ONLY',date:'2026-10-01',reverse:false},conf:{},history:[],lines:[100,200].map((rate,index)=>({id:randomUUID(),pid:'',name:`Return fixture ${index}`,code:`Fixture/Return${index}`,supplierCode:`RETURN-${index}`,category:'kurta',qty:5,receivedQty:5,unit:'pcs',rate,gst:0,receiptPartitions:JSON.stringify([{id:`part-${index}`,colour:'Navy',quantity:5,location:id(5)}])}))};
  doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const t=calculate(doc,false),record=(await db.query<any>('select share_post_purchase($1,$2,$3,$4,$5,true) r',[id(1),id(2),id(9),doc,{...t,tax:0}])).rows[0].r;
  const lines=record.document.lines.map((line:any,index:number)=>({productId:line.pid,location:id(5),quantity:1,credit:[100,200][index],operationId:randomUUID(),requestHash:`canonical-request-${index}`})),date=(await db.query<any>('select current_date::text d')).rows[0].d;
  const call=(event:string,rows:unknown,actor=id(9))=>db.query<any>('select purchase_return_batch($1,$2,$3,$4,$5,$6,$7,$8,true) r',[id(1),id(2),actor,record.purchaseId,event,date,'Reviewed return',rows]);
  const before=(await db.query('select * from inventory_units order by id')).rows;
  await assert.rejects(call(randomUUID(),[lines[0],{...lines[1],quantity:99,credit:19800}]),/exceeds_remaining/);assert.deepEqual((await db.query('select * from inventory_units order by id')).rows,before);assert.equal((await db.query('select * from purchase_returns')).rows.length,0,'Second allocation failure rolls back the first stock movement and return');
  const event=randomUUID(),result=await call(event,lines);assert.equal(result.rows[0].r.returns.length,2);assert.deepEqual((await call(event,lines)).rows,result.rows);assert.equal((await db.query('select * from purchase_returns')).rows.length,2);assert.equal((await db.query('select * from purchase_entries')).rows.length,1);
  await assert.rejects(call(event,[{...lines[0],quantity:2,credit:200},lines[1]]),/replay_conflict/);await assert.rejects(call(randomUUID(),lines,id(99)),/not_authorised/);
  assert.equal((await db.query("select * from inventory_units where status='in_stock'")).rows.length,8);
  const sourceLine=(await db.query<any>('select line_ids from purchase_invoice_receipts where purchase_id=$1',[record.purchaseId])).rows[0].line_ids[0],sourceEvent=randomUUID();
  const sourceRequest={...lines[0],sourceLine,colour:'Navy',size:'',itemId:'exact-source-line'},basis={document:record.document,clientHash:'fixture-body-hash',allocations:[{sourceLine,colour:'Navy',size:'',total:100,returnedBefore:1,source:{sourceLine,batchId:sourceEvent,colour:'Navy',size:''},taxSnapshot:{amount:10000,taxable:10000,cgst:0,sgst:0,igst:0,utgst:0,roundOff:0,hsn:'6204',rate:0}}]};
  const exact=(event:string,request:any=sourceRequest,reviewed:any=basis)=>db.query<any>('select purchase_return_batch($1,$2,$3,$4,$5,$6,$7,$8,true,$9) r',[id(1),id(2),id(9),record.purchaseId,event,date,'Exact source variant',[request],reviewed]);
  await assert.rejects(exact(randomUUID(),{...sourceRequest,size:'L'},{...basis,allocations:[{...basis.allocations[0],size:'L'}]}),/original_stock_unavailable/);assert.equal((await db.query("select * from inventory_units where status='in_stock'")).rows.length,8,'Wrong variant rolls back before any return persists');
  await assert.rejects(exact(randomUUID(),{...sourceRequest,unitIds:[randomUUID()]}),/return_unit_selection_changed/);
  const sourceResult=await exact(sourceEvent);assert.deepEqual((await exact(sourceEvent)).rows,sourceResult.rows);assert.equal((await db.query("select * from inventory_units where status='in_stock'")).rows.length,7);
  const exactRows=(await db.query<any>("select metadata,tax_snapshot from purchase_returns where metadata->>'batchId'=$1",[sourceEvent])).rows;assert.equal(exactRows.length,1);assert.equal(exactRows[0].metadata.sourceLine,sourceLine);assert.equal(exactRows[0].tax_snapshot.amount,10000);
  const availability=(await db.query<any>('select purchase_return_availability($1,$2,$3,$4) r',[id(1),id(2),id(9),record.purchaseId])).rows[0].r;assert.equal(availability.reduce((sum:number,row:any)=>sum+Number(row.quantity),0),7);
  const resolved=(await db.query<any>('select purchase_return_resolve($1,$2,$3,$4,$5) r',[id(1),id(2),id(9),record.purchaseId,sourceEvent])).rows[0].r;assert.equal(resolved.status,'committed');
  const cancelled=randomUUID(),absent=(await db.query<any>('select purchase_return_resolve($1,$2,$3,$4,$5) r',[id(1),id(2),id(9),record.purchaseId,cancelled])).rows[0].r;assert.equal(absent.status,'not_committed');await assert.rejects(call(cancelled,lines),/request_cancelled/);assert.equal((await db.query("select * from inventory_units where status='in_stock'")).rows.length,7);
  await db.exec('set role authenticated');await assert.rejects(db.query('select * from purchase_return_batches'),/permission/);await db.exec('reset role');
  console.log('PASS atomic Purchase return batch: real installed source-stock committer, second-line rollback, unchanged original invoice, one whole-request replay, altered-request and role rejection, service-only event storage.');
 }finally{await db.close();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
