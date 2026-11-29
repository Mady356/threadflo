import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {retailPurchaseFixture,id} from './retail-test-fixture';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {purchaseIntent} from '../lib/threadflo/retail-workflow';
import {hashPayload} from '../lib/server/operational/authz';
import {pendingReceiptSummary,receivingErrors,setReceivingQuantity,receivingAllocations,receiptInvoicedSummary,receiptProgressSummary,receiptVariantSummary} from '../lib/threadflo/purchase-receiving';

async function main(){
 const db=await retailPurchaseFixture();
 try{
  for(const file of ['084_purchase_receipt_partitions','100_receipt_size_allocations','20261120194245_purchase_receiving_completion'])await db.exec(await readFile(`supabase/migrations/${file}.sql`,'utf8'));
  const make=(n:number,received=16):VoucherDocument=>({id:id(n),form:'pe',h:{item_identity_version:3,purchase_receiving_version:1,physical_receipt_confirmed:true,party:id(4),supplier_name:'Kalpana',company_entity_id:id(3),godown:id(5),bill_no:`RECEIVING-${n}`,date:'2026-10-01',reverse:false},conf:{},history:[],lines:[{id:id(n+1),pid:'',name:'Fixture kurta',code:'Fixture/Kurta',supplierCode:'NEW-RECEIVING',category:'kurta',qty:20,receivedQty:received,unit:'pcs',rate:100,gst:0,receiptPartitions:JSON.stringify([{id:'navy-m',colour:'Navy',size:'M',quantity:received,location:id(5)}])}]});
  const post=async(doc:VoucherDocument)=>{doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const t=calculate(doc,false);return(await db.query<any>('select share_post_purchase($1,$2,$3,$4,$5,false) r',[id(1),id(2),id(9),doc,{...t,tax:t.cgst+t.sgst+t.igst}])).rows[0].r;};
  const quantity=async(purchase:string)=>Number((await db.query<any>("select coalesce(sum(quantity),0) q from inventory_units where metadata->>'purchaseId'=$1",[purchase])).rows[0].q);
  const receive=async(purchase:string,event:string,revision:number,lines:unknown,actor=id(9))=>(await db.query<any>('select purchase_receive_remaining($1,$2,$3,$4,$5,$6,$7) r',[id(1),id(2),actor,purchase,event,revision,lines])).rows[0].r;
  const doc=make(400),record=await post(doc);assert.equal(record.stage,'posted');assert.equal(await quantity(record.purchaseId),16);assert.equal(record.document.lines[0].qty,20);assert.equal(Number((await db.query<any>('select total from purchase_entries where id=$1',[record.purchaseId])).rows[0].total),2000);
  const original=(await db.query<any>("select id,barcode,cost_price,metadata from inventory_units where metadata->>'purchaseId'=$1 order by id",[record.purchaseId])).rows;
  assert(original.every(row=>!row.metadata.condition));assert.deepEqual(await post(doc),record);
  const request=[{id:doc.lines[0].id,receivedQty:20,partitions:[{id:'navy-m',colour:'Navy',size:'M',quantity:20,location:id(5)}]}],event=randomUUID();
  const result=await receive(record.purchaseId,event,0,request);assert.equal(result.purchaseId,record.purchaseId);assert.equal(await quantity(record.purchaseId),20);assert.equal(result.document.lines[0].qty,20);assert.equal(result.document.h.receipt_revision,1);assert.deepEqual(await receive(record.purchaseId,event,0,request),result);assert.equal(await quantity(record.purchaseId),20);
  assert.deepEqual((await db.query<any>('select id,barcode,cost_price,metadata from inventory_units where id=any($1) order by id',[original.map(row=>row.id)])).rows,original,'Existing identities and costs unchanged');
  assert.equal((await db.query('select id from purchase_entries')).rows.length,1);assert.equal((await db.query('select id from accounting_transactions')).rows.length,1,'One original invoice accounting entry, no later receipt accounting');
  const resolved=(await db.query<any>('select purchase_receiving_resolve($1,$2,$3,$4,$5) r',[id(1),id(2),id(9),record.purchaseId,event])).rows[0].r;assert.equal(resolved.status,'committed');assert.deepEqual(resolved.document,result.document);
  const late=randomUUID(),cancelled=(await db.query<any>('select purchase_receiving_resolve($1,$2,$3,$4,$5) r',[id(1),id(2),id(9),record.purchaseId,late])).rows[0].r;assert.equal(cancelled.status,'not_committed');await assert.rejects(receive(record.purchaseId,late,1,request),/request_cancelled/);assert.equal(await quantity(record.purchaseId),20,'Resolved absent request cannot commit later under a delayed RPC');
  await assert.rejects(receive(record.purchaseId,randomUUID(),0,request),/revision_conflict/);
  await assert.rejects(receive(record.purchaseId,event,0,[{...request[0],receivedQty:19}]),/payload_changed/);
  const second=make(410,0),empty=await post(second);assert.equal(empty.stage,'posted');assert.equal(await quantity(empty.purchaseId),0);
  const bad=[{id:second.lines[0].id,receivedQty:4,partitions:[{id:'navy-m',colour:'Navy',size:'M',quantity:5,location:id(5)}]}];
  await assert.rejects(receive(empty.purchaseId,randomUUID(),0,bad),/do_not_reconcile/);assert.equal(await quantity(empty.purchaseId),0,'Late validation rolls back every stock insertion');
  const good=[{id:second.lines[0].id,receivedQty:4,partitions:[{id:'navy-m',colour:'Navy',size:'M',quantity:4,location:id(5)}]}];await receive(empty.purchaseId,randomUUID(),0,good);assert.equal(await quantity(empty.purchaseId),4);
  await assert.rejects(receive(empty.purchaseId,randomUUID(),1,[{...good[0],receivedQty:4.5,partitions:[{...good[0].partitions[0],quantity:4.5}]}]),/invalid_received/);
  await assert.rejects(receive(empty.purchaseId,randomUUID(),1,[{...good[0],receivedQty:5,partitions:[{...good[0].partitions[0],quantity:5,location:id(99)}]}]),/immutable/);
  await assert.rejects(receive(empty.purchaseId,randomUUID(),1,good,id(90)),/not_authorised/);
  const multi=make(420).lines[0];multi.receiptPartitions=JSON.stringify([{id:'m',colour:'Navy',size:'M',quantity:8,location:id(5)},{id:'l',colour:'Navy',size:'L',quantity:12,location:id(5)}]);delete multi.receivedQty;
  const partial=setReceivingQuantity(multi,'16',id(5));assert.equal(receivingAllocations(partial,id(5))[0].quantity,8,'No invented M/L split');assert(receivingErrors([partial],id(5),[id(5)]).some(error=>error.includes('equal')));
  assert.equal(receiptVariantSummary(multi),'Navy · M 8 · L 12');assert.equal(receiptVariantSummary(partial),'Navy · M 8 · L 12','Partial edits retain the invoiced variant plan in the card');
  assert.equal(receiptVariantSummary({...doc.lines[0],receiptPartitions:undefined,colour:'Navy',size:'M'}),'Navy · M','Legacy line-level colour and size remain visible without partitions');
  const invoicePlan = {...partial, receiptVariantPlan: multi.receiptPartitions};
  const actualReceipt = receivingAllocations(invoicePlan, id(5)).map(row => ({...row, quantity: 8}));
  assert.equal(pendingReceiptSummary(invoicePlan, actualReceipt), '4 Navy / L pending');
  assert.equal(pendingReceiptSummary(invoicePlan, actualReceipt.slice(1)), '4 pcs pending', 'Unreconciled receipt cannot identify a missing size');
  assert.equal(pendingReceiptSummary({...invoicePlan, receiptVariantPlan: '[]'}, actualReceipt), '4 pcs pending', 'Unknown invoice allocation shows only the verified pending count');
  const addingLocation={...doc.lines[0],receiptPartitions:JSON.stringify([{id:'existing',colour:'Navy',size:'M',quantity:16,location:id(5)},{id:'added',colour:'Navy',size:'M',quantity:0,location:''}])};
  assert.equal(receivingAllocations(addingLocation,id(5))[1].location,'','Add location stays an explicit pending choice instead of silently merging into the default');
  assert(receivingErrors([addingLocation],id(5),[id(5)]).some(error=>error.includes('choose an available')),'A pending zero allocation must be chosen or removed before reaching the receipt RPC');
  const pendingLocation={...addingLocation,receiptPartitions:JSON.stringify([{id:'existing',colour:'Navy',size:'M',quantity:12,location:id(5)},{id:'added',colour:'Navy',size:'M',quantity:4,location:''}])};
  assert(receivingErrors([pendingLocation],id(5),[id(5)]).some(error=>error.includes('choose an available')),'Positive allocation needs an explicit valid location');
  const legacyLocation={...doc.lines[0],receiptPartitions:JSON.stringify([{id:'legacy',colour:'Navy',size:'M',quantity:16}])};assert.equal(receivingAllocations(legacyLocation,id(5))[0].location,id(5),'Legacy missing location still inherits the default');
  assert.equal(receiptInvoicedSummary({...doc,lines:[{...doc.lines[0],qty:12},{...doc.lines[0],qty:8}]}),'20 pcs');
  assert.equal(receiptProgressSummary({...doc,lines:[{...doc.lines[0],qty:12,receivedQty:8},{...doc.lines[0],qty:8,receivedQty:8}]}),'16 received · 4 pending');
  const mixed={...doc,lines:[{...doc.lines[0],qty:12,receivedQty:8},{...doc.lines[0],qty:1.5,receivedQty:1.25,unit:'m'}]};assert.equal(receiptInvoicedSummary(mixed),'12 pcs + 1.5 m');assert.equal(receiptProgressSummary(mixed),'8 pcs received · 4 pcs pending · 1.25 m received · 0.25 m pending','Mixed units never combine into a fictional piece count');
  assert(receivingErrors([{...doc.lines[0],receivedQty:21}],id(5),[id(5)]).length);assert(receivingErrors([{...doc.lines[0],receivedQty:1.5}],id(5),[id(5)]).length);
  console.log('PASS consolidated Purchase SQL: full invoice + partial stock, zero initial stock, delta-only same purchase, replay, immutable earlier pieces/costs, no duplicate accounting, stale/role/location/whole-piece guards, atomic rollback and no inferred partial variant split.');
 }finally{await db.close();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
