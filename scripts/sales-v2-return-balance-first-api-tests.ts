/** Fictional loopback HTTP -> real scoped commands -> native PostgreSQL.
 * No schema install, resets, hosted endpoints, documents or inference. */
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
import {accountingToday} from "../lib/threadflo/accounting-date";
import type {SalesVisit} from "../lib/threadflo/sales-visit";
const connection=process.env.THREADFLO_SALES_TEST_DATABASE_URL||"",database=new URL(connection),base=process.env.SALES_API_TEST_BASE||"http://localhost:3201",token=process.env.THREADFLO_SALES_TEST_TOKEN;
assert(["127.0.0.1","localhost"].includes(database.hostname)&&database.port==="55498"&&/^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(database.pathname));
assert(token&&["localhost","127.0.0.1"].includes(new URL(base).hostname));
const id=(n:number)=>`20000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
async function main(){const db=new Pool({connectionString:connection});try{
  const installed=(await db.query("select to_regclass('public.sales_return_financial_allocations') t")).rows[0].t;
  assert(installed,"Apply the reviewed forward migration locally before this test");
  const customer=randomUUID();await db.query("insert into customers(id,business_group_id,name,phone) values($1,$2,'Fictional due-first return customer','')",[customer,id(3)]);
  const profile=(await db.query("select profile from item_tax_profiles where item_master_id=$1 and business_group_id=$2 order by created_at desc limit 1",[id(7),id(3)])).rows[0].profile;
  const headers={"content-type":"application/json","x-sales-test-token":token!,cookie:"satvaseekr_dev_auth=1"};
  const http=async(path:string,body?:unknown)=>{const r=await fetch(base+path,{headers,...(body?{method:"POST",body:JSON.stringify(body)}:{})});return{status:r.status,body:await r.json()};};
  async function issue(paid=600){const visit=randomUUID(),stock=randomUUID(),now=new Date().toISOString();await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,selling_price,metadata) values($1,$2,2,$3,$4,'in_stock',1050,'{}')",[stock,id(7),id(4),id(5)]);
    const draft={id:visit,revision:0,status:"active",createdAt:now,updatedAt:now,operator:id(1),document:{id:visit,form:"si",h:{date:accountingToday(),acc_date:accountingToday(),company_entity_id:id(4),godown:id(5),seller_gstin:"27AAACF1234A1Z3",tax_inclusive:true,supply_mode:"pickup",sale_type:"Retail",party:customer,customer_name:"Fictional due-first return customer",customer_context:"staff",retail_workflow_version:1,gst_reviewed:true},lines:[{id:randomUUID(),pid:id(7),name:"Actual mixed-return kurta",code:"RETURN-SPLIT",qty:2,unit:"pcs",rate:1050,stockId:stock,priceKnown:true,tax_profile:JSON.stringify(profile),handover:"Take now",handoverExplicit:true}],conf:{},history:[]},context:{buyingFor:"",age:"",occasion:"",budget:""},reactions:{},requests:[],filters:{query:"",category:"",occasion:"",liked:false,maxPrice:""},view:"items",scroll:0,payments:paid?[{id:randomUUID(),mode:"UPI",amount:paid}]:[],credits:[],noPurchaseReason:""} as SalesVisit;
    const result=await http("/api/sales/visits",{id:visit,revision:0,eventId:randomUUID(),action:"confirm",document:draft,payload:{}});assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.body.returnAllocationVersion,1);return result.body;
  }
  const snapshot=async(visit:string)=>(await db.query(`select jsonb_build_object('visit',(select to_jsonb(v) from sales_visits v where id=$1),'lines',(select jsonb_agg(l order by id) from sales_visit_lines l where visit_id=$1),'events',(select jsonb_agg(e order by id) from sales_visit_events e where visit_id=$1),'payables',(select jsonb_agg(p order by id) from sales_refund_payables p where visit_id=$1),'receipts',(select jsonb_agg(r order by id) from sales_receipts r where visit_id=$1),'stock',(select jsonb_agg(u order by id) from inventory_units u),'movements',(select jsonb_agg(m order by id) from inventory_movements m),'allocations',(select jsonb_agg(a order by event_id) from sales_return_financial_allocations a where visit_id=$1),'sequences',(select jsonb_agg(s order by company_entity_id,kind,fiscal_year) from sales_v2_document_sequences s)) result`,[visit])).rows[0].result;
  const request=(record:any,qty:number,outcome="Refund",extra={})=>({id:record.id,revision:record.revision,eventId:randomUUID(),action:"return",payload:{location:id(5),accountingDate:accountingToday(),outcome,...(outcome==="Refund"?{refundPayableVersion:1,refundMethod:"UPI"}:{}),returnAllocation:{version:1,dueBefore:record.balance_due,returnValue:qty*1050,balanceReduction:Math.min(record.balance_due,qty*1050),excess:Math.max(0,qty*1050-record.balance_due)},lines:[{id:record.lines[0].id,quantity:qty,condition:"Sellable",disposition:"Back to sale",checked:true}],...extra}});
  const source=await issue(),op=request(source,1),prior=await snapshot(source.id);
  const missing={...op,payload:{...op.payload,returnAllocation:undefined}};assert.notEqual((await http('/api/sales/visits',missing)).status,200);assert.deepEqual(await snapshot(source.id),prior);
  const malformed={...op,payload:{...op.payload,returnAllocation:{...op.payload.returnAllocation,excess:NaN}}};assert.equal((await http('/api/sales/visits',malformed)).status,400);assert.deepEqual(await snapshot(source.id),prior);
  const bad={...op,payload:{...op.payload,returnAllocation:{...op.payload.returnAllocation,excess:1}}};assert.notEqual((await http('/api/sales/visits',bad)).status,200);assert.deepEqual(await snapshot(source.id),prior);
  const returned=await http('/api/sales/visits',op);assert.equal(returned.status,200,JSON.stringify(returned));assert.equal(Number(returned.body.balance_due),450);assert.equal(Number(returned.body.paid),600);assert.equal(Number(returned.body.returned),1050);
  const after=await snapshot(source.id);assert.equal((await http('/api/sales/visits',op)).status,200);assert.deepEqual(await snapshot(source.id),after);
  assert.equal((await http('/api/sales/visits',{...op,payload:{...op.payload,refundMethod:"Cash"}})).status,409);assert.deepEqual(await snapshot(source.id),after);
  assert.equal((await db.query("select count(*)::int n from sales_refund_payables where visit_id=$1",[source.id])).rows[0].n,0);
  const creditSource=await issue(),creditOp=request(creditSource,2,'Store credit'),credit=await http('/api/sales/visits',creditOp);assert.equal(credit.status,200,JSON.stringify(credit));
  const history=await http(`/api/sales/credit-history?entity=${id(4)}&customer=${customer}`);assert.equal(history.status,200);const sc=history.body.documents.find((d:any)=>d.event_id===creditOp.eventId);assert.equal(sc.amount,600);assert.equal(sc.remaining,600);assert.match(sc.reference,/^SC\/\d{4}\/\d{6}$/);
  const sr=(await db.query('select amount,snapshot from sales_return_documents where event_id=$1',[creditOp.eventId])).rows[0];assert.equal(Number(sr.amount),2100);assert.equal(sr.snapshot.financialAllocation.balanceReduction,1500);assert.equal(sr.snapshot.financialAllocation.excess,600);
  const payoutSource=await issue(),payoutOp=request(payoutSource,2,'Refund',{actualRefund:{sent:true,reference:""}}),payoutBefore=await snapshot(payoutSource.id);
  assert.equal((await http('/api/sales/visits',{...payoutOp,payload:{...payoutOp.payload,actualRefund:{sent:false,reference:""}}})).status,400);assert.deepEqual(await snapshot(payoutSource.id),payoutBefore);
  const paid=await http('/api/sales/visits',payoutOp);assert.equal(paid.status,200,JSON.stringify(paid));
  assert.equal(Number((await db.query("select amount from sales_receipts where visit_id=$1 and mode='Refund'",[payoutSource.id])).rows[0].amount),600);
  const paidAfter=await snapshot(payoutSource.id);assert.equal((await http('/api/sales/visits',payoutOp)).status,200);assert.deepEqual(await snapshot(payoutSource.id),paidAfter);
  const noMoneySource=await issue(),noMoneyOp=request(noMoneySource,1,'Refund',{actualRefund:{sent:true,reference:""}}),zeroBefore=await snapshot(noMoneySource.id);const noMoney=await http('/api/sales/visits',noMoneyOp);assert.equal(noMoney.status,409);assert.equal(noMoney.body.code,'return_not_committed');assert.deepEqual(await snapshot(noMoneySource.id),zeroBefore,"Conflicting zero-excess payout intent is rejected atomically");
  const readBefore=await snapshot(source.id);assert.equal((await http(`/api/sales/visits?id=${source.id}`)).status,200);assert.deepEqual(await snapshot(source.id),readBefore,"Authorised source read changes no stock, money, counters or immutable documents");
  const denied=await fetch(`${base}/api/sales/visits?id=${source.id}`);assert.equal(denied.status,401);
  console.log('PASS actual HTTP balance-first returns: real partial-paid SI, reviewed-source guard, no-write denied intents, exact replay/changed409, due-first/600SC and explicit600payout, zero-excess never pays, immutable full SR and read-only source');
}finally{await db.end();}}
main().catch(error=>{console.error(error);process.exit(1);});
