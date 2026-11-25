import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {id} from './retail-test-fixture';
import {purchaseFinancialFixture} from './purchase-financial-fixture';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {purchaseIntent} from '../lib/threadflo/retail-workflow';
import {hashPayload} from '../lib/server/operational/authz';
import {purchaseAdjustment} from '../lib/threadflo/purchase-adjustment';
import {purchaseCreditBases,purchaseReturnValue} from '../lib/threadflo/purchase-return-basis';
import {purchaseFinancialPosition,type PurchaseFinancialState} from '../lib/threadflo/purchase-financial-basis';
async function main(){
 const db=await purchaseFinancialFixture();try{
 const doc:VoucherDocument={id:randomUUID(),form:'pe',h:{item_identity_version:3,purchase_receiving_version:1,physical_receipt_confirmed:true,party:id(4),supplier_name:'Kalpana',company_entity_id:id(3),godown:id(5),bill_no:'FINANCIAL-ONLY-FIXTURE',date:'2026-10-01',reverse:false,tax_treatment:'cgst_sgst',freight:100,freight_gst:12,discount_percent:5,round_off:0.25},conf:{},history:[],lines:[5,18].map((gst,index)=>({id:randomUUID(),pid:'',name:`Mixed GST ${index}`,code:`Financial/Fixture/${index}`,supplierCode:`FIN-${index}`,category:'kurta',qty:5,receivedQty:5,unit:'pcs',rate:100,gst,hsn:'6204',receiptPartitions:JSON.stringify([{id:`navy-${index}`,colour:'Navy',size:'M',quantity:5,location:id(5)}])}))};
 doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const t=calculate(doc,false),record=(await db.query<any>('select share_post_purchase($1,$2,$3,$4,$5,false) r',[id(1),id(2),id(9),doc,{...t,tax:t.cgst+t.sgst}])).rows[0].r;
 const saved=record.document as VoucherDocument,before=(await db.query('select * from inventory_units order by id')).rows,originalPurchase=(await db.query('select * from purchase_entries')).rows;
 const value=purchaseAdjustment(saved,t.net,[],`line:${saved.lines[0].id}`,80),request={id:randomUUID(),purchaseId:record.purchaseId,revision:0,target:value.target,value:80,reason:'Supplier price correction',date:'2026-10-01',reviewedTotal:value.total};
 const correct=(body:any=request,actor=id(9),rev=0)=>db.query<any>('select purchase_amount_correct($1,$2,$3,$4,$5,$6,$7,$8,$9) r',[id(1),id(2),actor,record.purchaseId,body.id,rev,saved,body,value]);
 const corrected=await correct();assert.equal(corrected.rows[0].r.total_delta,value.total);assert.deepEqual((await correct()).rows,corrected.rows);assert.deepEqual((await db.query('select * from inventory_units order by id')).rows,before,'Amount-only correction never changes stock identity, cost, quantity or status');assert.deepEqual((await db.query('select * from purchase_entries')).rows,originalPurchase,'Original purchase is immutable');
 assert.equal((await db.query('select * from purchase_amount_adjustments')).rows.length,1);assert.equal((await db.query('select * from accounting_transactions')).rows.length,2);
 await assert.rejects(correct({...request,value:79}),/replay_conflict/);await assert.rejects(correct({...request,id:randomUUID()},id(99)),/not_authorised/);await assert.rejects(correct({...request,id:randomUUID()}),/revision_conflict/);
 const balance=(await db.query<any>('select party_account_read($1,$2,$3,$4,$5,$6,0) r',[id(1),id(2),id(3),id(9),id(4),'supplier'])).rows[0].r.summary.balanceDue;assert.equal(Number(balance),t.net+value.total);
 const summary=(await db.query<any>('select party_account_read($1,$2,$3,$4,$5,$6,0) r',[id(1),id(2),id(3),id(9),id(4),'supplier'])).rows[0].r.summary;assert.equal(Number(summary.returnCredit),0,'Price correction is not misreported as returned goods');assert.equal(Number(summary.adjustments),value.total);
 const bases=purchaseCreditBases(saved,t.net);assert(bases[1].cgst>bases[0].cgst,'Mixed GST retains source-line tax, not an invoice-average rate');
 for(const basis of bases){const parts=Array.from({length:5},(_,index)=>purchaseReturnValue(basis,index,1));assert.equal(Math.round(parts.reduce((sum,row)=>sum+row.total,0)*100),Math.round(basis.total*100),'Cumulative split-return cents reconcile');}
 const batch=randomUUID(),returnId=randomUUID(),noteId=randomUUID();await db.query('insert into purchase_return_batches(id,business_id,purchase_id,actor_id,request,response)values($1,$2,$3,$4,$5,$6)',[batch,id(1),record.purchaseId,id(9),[],{}]);await db.query(`insert into purchase_returns(id,purchase_entry_id,supplier_id,reason,status,total_amount,product_id,quantity,metadata)values($1,$2,$3,'Test return','posted',105,$4,1,$5)`,[returnId,record.purchaseId,id(4),saved.lines[0].pid,{batchId:batch}]);
 const note={reference:'SUPPLIER-CN-1',date:'2026-10-01',amount:105},link=(event:string,body:any=note)=>db.query<any>('select purchase_supplier_credit_link($1,$2,$3,$4,$5,$6,$7) r',[id(1),id(2),id(9),record.purchaseId,batch,event,body]);
 const accountingBefore=(await db.query('select * from accounting_transactions')).rows;await link(noteId);await link(noteId);assert.equal((await db.query('select * from purchase_supplier_credit_notes')).rows.length,1);assert.deepEqual((await db.query('select * from accounting_transactions')).rows,accountingBefore,'Linking supplier evidence never records another credit or payment');assert.deepEqual((await db.query('select * from inventory_units order by id')).rows,before);
 await assert.rejects(link(randomUUID()),/already_linked/);await assert.rejects(correct({...request,id:randomUUID()},id(9),1),/returned_purchase_needs_reconciliation/);
  const recovery=(event:string,kind:string)=>db.query<any>('select purchase_financial_resolve($1,$2,$3,$4,$5,$6,$7) r',[id(1),id(2),id(9),record.purchaseId,event,kind,kind==='credit'?batch:null]);
  assert.equal((await recovery(request.id,'amount')).rows[0].r.status,'committed');assert.equal((await recovery(noteId,'credit')).rows[0].r.record.reference,note.reference);
  const fenced=randomUUID();assert.equal((await recovery(fenced,'amount')).rows[0].r.status,'not_committed');await assert.rejects(correct({...request,id:fenced},id(9),1),/request_cancelled/);
 await db.exec('set role authenticated');for(const table of ['purchase_amount_adjustments','purchase_supplier_credit_notes','purchase_supplier_credit_files'])await assert.rejects(db.query(`select * from ${table}`),/permission/);await db.exec('reset role');
 await db.exec(await readFile('supabase/migrations/20261120222635_purchase_retained_unit_financial_basis.sql','utf8'));
 const postDoc=async(d:VoucherDocument)=>{d.h.retailRequestHash=hashPayload(purchaseIntent(d));const t=calculate(d,false);return(await db.query<any>('select share_post_purchase($1,$2,$3,$4,$5,false) r',[id(1),id(2),id(9),d,{...t,tax:t.cgst+t.sgst+t.igst}])).rows[0].r;};
 const financialState=async(purchase:string)=>(await db.query<{r:PurchaseFinancialState}>('select purchase_financial_state($1,$2,$3,$4) r',[id(1),id(2),id(9),purchase])).rows[0].r;
 async function returnUnits(record:any,quantity:number,index=0){
  const source=record.document as VoucherDocument,total=calculate(source,false).net,state=await financialState(record.purchaseId),position=purchaseFinancialPosition(source,total,state),line=source.lines[index],value=purchaseReturnValue(position.bases[index],position.returned[index],quantity),event=randomUUID();
  const allocation={sourceLine:state.lineIds[index],sourceIndex:index,colour:'Navy',size:'M',returnedBefore:position.returned[index],total:value.total,source:{sourceLine:state.lineIds[index],sourceDocumentLineId:line.id,batchId:event,colour:'Navy',size:'M',location:id(5)},taxSnapshot:{amount:Math.round(value.total*100),taxable:Math.round(value.base*100),cgst:Math.round(value.cgst*100),sgst:Math.round(value.sgst*100),igst:Math.round(value.igst*100),utgst:0,roundOff:Math.round(value.other*100),hsn:value.hsn,rate:value.rate}};
  const lines=[{sourceLine:state.lineIds[index],productId:line.pid,location:id(5),quantity,credit:value.total,colour:'Navy',size:'M',operationId:randomUUID(),requestHash:'fixture-return'}],basis={document:source,financialVersion:state.version,allocations:[allocation],clientHash:event};
  const send=()=>db.query<any>('select purchase_return_batch($1,$2,$3,$4,$5,$6,$7,$8,false,$9) r',[id(1),id(2),id(9),record.purchaseId,event,'2026-10-01','Verified supplier return',lines,basis]);
  const saved=await send();assert.deepEqual((await send()).rows,saved.rows,'Financially adjusted return replays exactly once');return value;
 }
 async function adjust(record:any,value:number,target=`line:${record.document.lines[0].id}`){
  const state=await financialState(record.purchaseId),source=record.document as VoucherDocument,amount=purchaseAdjustment(source,calculate(source,false).net,state.adjustments,target,value,state),body={id:randomUUID(),purchaseId:record.purchaseId,revision:state.adjustments.length,target,value,reason:'Verified kept-unit correction',date:'2026-10-01',reviewedTotal:amount.total,basisVersion:state.version};
  const send=(payload=amount)=>db.query<any>('select purchase_amount_correct($1,$2,$3,$4,$5,$6,$7,$8,$9) r',[id(1),id(2),id(9),record.purchaseId,body.id,body.revision,source,body,payload]);
  const inventory=(await db.query('select * from inventory_units order by id')).rows;await send();await send();assert.deepEqual((await db.query('select * from inventory_units order by id')).rows,inventory,'Kept-unit correction does not mutate any stock');return amount;
 }
 const keptDoc=structuredClone(doc);keptDoc.id=randomUUID();keptDoc.h.bill_no='KEPT-UNITS';Object.assign(keptDoc.h,{freight:0,discount_percent:0,round_off:0});keptDoc.lines=[{...keptDoc.lines[0],id:randomUUID(),supplierCode:'KEPT-UNITS',qty:10,receivedQty:10,receiptPartitions:JSON.stringify([{id:'kept',colour:'Navy',size:'M',quantity:10,location:id(5)}])}];const keptRecord=await postDoc(keptDoc),keptSource=keptRecord.document as VoucherDocument;
 assert.equal((await returnUnits(keptRecord,2)).total,210);
 const reduction=await adjust(keptRecord,80);assert.equal(reduction.total,-168);assert.equal(reduction.lineDeltas[0].quantity,8,'Only eight kept units receive the rate reduction');
 assert.equal((await returnUnits(keptRecord,2)).total,168,'A later return uses the corrected unit price, not the original price');
 const increase=await adjust(keptRecord,90);assert.equal(increase.total,63);assert.equal(increase.lineDeltas[0].quantity,6);
 assert.equal((await returnUnits(keptRecord,6)).total,567);
 const finalState=await financialState(keptRecord.purchaseId);assert.equal(purchaseFinancialPosition(keptSource,1050,finalState).balance,0,'All credited returns plus kept-unit adjustments reconcile exactly');
 assert.equal(Number((await db.query<any>('select total from purchase_entries where id=$1',[keptRecord.purchaseId])).rows[0].total),1050,'Source invoice never changes');
 await assert.rejects(adjust(keptRecord,70),/units kept/);
 const freeDoc=structuredClone(keptDoc);freeDoc.id=randomUUID();freeDoc.h.bill_no='KEPT-ZERO-RATE';freeDoc.lines[0].id=randomUUID();freeDoc.lines[0].supplierCode='KEPT-ZERO-RATE';const free=await postDoc(freeDoc);await returnUnits(free,2);assert.equal((await adjust(free,0)).total,-840,'A genuine zero rate can reduce the eight kept units without fabricating tax');assert.equal((await returnUnits(free,8)).total,0,'Zero-value stock can still be returned after its price was fully credited');assert.equal(purchaseFinancialPosition(free.document,1050,await financialState(free.purchaseId)).balance,0);
 const mixedDoc=structuredClone(doc);mixedDoc.id=randomUUID();mixedDoc.h.bill_no='KEPT-MIXED-GST';mixedDoc.lines=mixedDoc.lines.map((line,i)=>({...line,id:randomUUID(),supplierCode:`KEPT-MIXED-${i}`}));const mixedRecord=await postDoc(mixedDoc);await returnUnits(mixedRecord,1);await adjust(mixedRecord,80);await adjust(mixedRecord,50,'freight');await returnUnits(mixedRecord,4);await returnUnits(mixedRecord,5,1);const mixedState=await financialState(mixedRecord.purchaseId);assert.equal(purchaseFinancialPosition(mixedRecord.document,calculate(mixedRecord.document,false).net,mixedState).balance,0,'Mixed GST, invoice discount, freight GST and round-off reconcile after returns and both rate/charge corrections');
 console.log('PASS original tax bases, mixed GST/charges, cumulative cents, immutable kept-unit corrections, corrected later returns, replay/revision/role/state guards, actual supplier balances, separate credit evidence and private records.');
 }finally{await db.close();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
