import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { purchaseFinancialFixture } from "./purchase-financial-fixture";
import { id } from "./retail-test-fixture";
import { calculate, type VoucherDocument } from "../lib/threadflo/voucher-config";
import { purchaseIntent } from "../lib/threadflo/retail-workflow";
import { hashPayload } from "../lib/server/operational/authz";
import { purchaseAdjustment } from "../lib/threadflo/purchase-adjustment";
import { purchaseFinancialPosition, type PurchaseFinancialState } from "../lib/threadflo/purchase-financial-basis";
import { purchaseReturnValue } from "../lib/threadflo/purchase-return-basis";

async function main() {
 const input=process.env.THREADFLO_PURCHASE_FINANCE_TEST_DATABASE_URL;
 assert(input,"Set the explicit disposable local finance fixture URL.");
 const url=new URL(input);assert(url.hostname==='127.0.0.1'&&url.pathname==='/threadflo_purchase_finance_isolated_20261120','Refusing any database except the isolated loopback finance fixture.');
 const db=new Client({connectionString:input}),pool=new Pool({connectionString:input,max:4});await db.connect();
 try {
  assert.equal((await db.query("select 1 from pg_tables where schemaname='public'")).rowCount,0,'Refusing a nonempty database.');
  await purchaseFinancialFixture({exec:(sql:string)=>db.query(sql),query:(sql:string,values?:unknown[])=>db.query(sql,values)} as unknown as PGlite);
  await db.query(await readFile('supabase/migrations/20261120222635_purchase_retained_unit_financial_basis.sql','utf8'));
  await db.query(await readFile('supabase/migrations/20261125001156_purchase_atomic_return_financial_fence.sql','utf8'));
  await db.query("set statement_timeout='15s'");
  async function post(){
   const doc:VoucherDocument={id:randomUUID(),form:'pe',h:{item_identity_version:3,purchase_receiving_version:1,physical_receipt_confirmed:true,party:id(4),supplier_name:'Kalpana',company_entity_id:id(3),godown:id(5),bill_no:randomUUID(),date:'2026-10-01',reverse:false,tax_treatment:'cgst_sgst',round_off:0},conf:{},history:[],lines:[{id:randomUUID(),pid:'',name:'Finance race fixture',code:'',supplierCode:randomUUID(),category:'kurta',qty:10,receivedQty:10,unit:'pcs',rate:100,gst:5,hsn:'6204',receiptPartitions:JSON.stringify([{id:'navy-m',colour:'Navy',size:'M',quantity:10,location:id(5)}])}]};
   doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const t=calculate(doc,false);return(await db.query('select share_post_purchase($1,$2,$3,$4,$5,false) r',[id(1),id(2),id(9),doc,{...t,tax:t.cgst+t.sgst}])).rows[0].r;
  }
  const state=async(purchase:string)=>(await db.query<{r:PurchaseFinancialState}>('select purchase_financial_state($1,$2,$3,$4) r',[id(1),id(2),id(9),purchase])).rows[0].r;
  function returnRequest(record:any,s:PurchaseFinancialState,quantity:number){
   const doc=record.document as VoucherDocument,position=purchaseFinancialPosition(doc,1050,s),line=doc.lines[0],value=purchaseReturnValue(position.bases[0],position.returned[0],quantity),event=randomUUID(),operation=randomUUID();
   const lines=[{sourceLine:s.lineIds[0],productId:line.pid,location:id(5),colour:'Navy',size:'M',quantity,credit:value.total,operationId:operation,requestHash:operation}];
   const basis={document:doc,financialVersion:s.version,clientHash:event,allocations:[{sourceLine:s.lineIds[0],sourceIndex:0,colour:'Navy',size:'M',returnedBefore:position.returned[0],total:value.total,source:{sourceLine:s.lineIds[0],sourceDocumentLineId:line.id,batchId:event,colour:'Navy',size:'M'},taxSnapshot:{amount:Math.round(value.total*100),taxable:Math.round(value.base*100),cgst:Math.round(value.cgst*100),sgst:Math.round(value.sgst*100),igst:Math.round(value.igst*100),utgst:0,roundOff:Math.round(value.other*100),hsn:value.hsn,rate:value.rate}}]};
   return ()=>pool.query('select purchase_return_batch($1,$2,$3,$4,$5,$6,$7,$8,false,$9) r',[id(1),id(2),id(9),record.purchaseId,event,'2026-10-01','Finance race',JSON.stringify(lines),basis]);
  }
  function correctionRequest(record:any,s:PurchaseFinancialState,value:number){
   const target=`line:${record.document.lines[0].id}`,amount=purchaseAdjustment(record.document,1050,s.adjustments,target,value,s),body={id:randomUUID(),purchaseId:record.purchaseId,revision:s.adjustments.length,target,value,reason:'Kept units',date:'2026-10-01',reviewedTotal:amount.total,basisVersion:s.version};
   return ()=>pool.query('select purchase_amount_correct($1,$2,$3,$4,$5,$6,$7,$8,$9) r',[id(1),id(2),id(9),record.purchaseId,body.id,body.revision,record.document,body,amount]);
  }
  const first=await post();await returnRequest(first,await state(first.purchaseId),2)();
  const reviewed=await state(first.purchaseId),correct=correctionRequest(first,reviewed,80),giveBack=returnRequest(first,reviewed,1);
  const raced=await Promise.allSettled([correct(),giveBack()]);assert.equal(raced.filter(r=>r.status==='fulfilled').length,1,'One shared reviewed revision may commit; the other must re-review.');
  assert.equal(raced.filter(r=>r.status==='rejected').length,1);assert.match(String((raced.find(r=>r.status==='rejected') as PromiseRejectedResult).reason),/financial_basis_changed/);
  const fresh=await state(first.purchaseId),position=purchaseFinancialPosition(first.document,1050,fresh),finish=returnRequest(first,fresh,position.quantities[0]);const finished=await finish();assert.deepEqual((await finish()).rows,finished.rows);assert.equal(purchaseFinancialPosition(first.document,1050,await state(first.purchaseId)).balance,0);
  const second=await post(),s=await state(second.purchaseId),a=correctionRequest(second,s,80),b=correctionRequest(second,s,90),outcomes=await Promise.allSettled([a(),b()]);assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);const winner=outcomes[0].status==='fulfilled'?a:b;const replay=await Promise.all([winner(),winner()]);assert.deepEqual(replay[0].rows,replay[1].rows);assert.equal((await state(second.purchaseId)).adjustments.length,1);
  assert.equal((await db.query("select id from inventory_units where metadata->>'purchaseId'=$1 and status='in_stock'",[second.purchaseId])).rowCount,10,'Amount correction races do not alter stock');
  console.log('PASS native finance races: return-versus-correction revision fencing, re-reviewed full-return reconciliation, competing corrections, immutable amount-only stock and exact original-event replay.');
 } finally {await pool.end();await db.end();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
