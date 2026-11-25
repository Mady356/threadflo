import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Client,Pool} from 'pg';
import type {PGlite} from '@electric-sql/pglite';
import {retailPurchaseFixture,addRetailSalesFixture,id} from './retail-test-fixture';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {purchaseIntent,stagePiece} from '../lib/threadflo/retail-workflow';
import {hashPayload} from '../lib/server/operational/authz';
import {visitTotals,paymentAllocation,type SalesVisit} from '../lib/threadflo/sales-visit';
async function main(){
 const input=process.env.THREADFLO_RETAIL_TEST_DATABASE_URL;
 assert(input,'Set an explicit new isolated loopback database.');const url=new URL(input);
 assert(['localhost','127.0.0.1'].includes(url.hostname)&&(url.pathname==='/threadflo_retail_20261024'||/^\/threadflo_retail_fixture_[a-z0-9_]+$/.test(url.pathname)),'Refusing a non-fixture database.');
 const client=new Client({connectionString:input}),pool=new Pool({connectionString:input,max:5});await client.connect();
 try{
  assert.equal((await client.query("select 1 from pg_tables where schemaname='public'")).rowCount,0,'Refusing a nonempty database.');
  const adapter={exec:(sql:string)=>client.query(sql),query:(sql:string,values:unknown[])=>client.query(sql,values)} as unknown as PGlite;
  await retailPurchaseFixture(adapter);await addRetailSalesFixture(adapter);
  const doc:VoucherDocument={id:randomUUID(),form:'pe',h:{item_identity_version:3,party:id(4),supplier_name:'Fixture supplier',company_entity_id:id(3),godown:id(5),bill_no:'RACE-ONLY',date:'2026-10-01',physical_receipt_confirmed:true},conf:{},history:[],lines:[{id:randomUUID(),pid:'',code:'Fixture/R1',supplierCode:'RACE1',category:'saree',name:'Race fixture',qty:5,rate:100,unit:'pcs',gst:0}]};
  doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const totals=calculate(doc,false);
  const buy=()=>pool.query('select share_post_purchase($1,$2,$3,$4,$5,true) r',[id(1),id(2),id(9),doc,{...totals,tax:0}]);
  const deliveries=await Promise.all([buy(),buy(),buy()]);assert.deepEqual(deliveries[0].rows,deliveries[1].rows);assert.equal((await client.query('select * from purchase_entries')).rowCount,1);assert.equal((await client.query('select * from inventory_units where quantity>0')).rowCount,5);
  const product=deliveries[0].rows[0].r.document.lines[0].pid;
  await client.query('select retail_colour_command($1,$2,$3,$4,$5,$6)',[id(1),id(2),id(9),id(3),randomUUID(),{action:'catalogue_colour',productId:product,name:'Black'}]);
  const stocks=(await client.query('select * from inventory_units order by id')).rows;
  function visit(stock=stocks[0]):SalesVisit{
   const v={id:randomUUID(),revision:0,status:'active',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),operator:'Fixture',context:{buyingFor:'',age:'',occasion:'',budget:''},reactions:{},requests:[],filters:{query:'',category:'',occasion:'',liked:false,maxPrice:''},view:'bill',scroll:0,payments:[{id:randomUUID(),mode:'Cash',amount:200}],noPurchaseReason:'',document:{id:'',form:'si',h:{company_entity_id:id(3),godown:id(5),date:'2026-10-01',tax_inclusive:true,retail_workflow_version:1},lines:[],conf:{},history:[]}} as SalesVisit;
   v.document.id=v.id;v.document.lines=[stagePiece({id:randomUUID(),pid:product,name:'Race fixture',code:'RACE1',qty:1,unit:'pcs',rate:200,gst:0,handover:'Take now'},{id:stock.id,barcode:stock.barcode,quantity:1,colour:'',revision:0,unit:'pcs',serialized:true},[],'Black')];return v;
  }
  function command(v:SalesVisit,event=randomUUID(),action='confirm'){
   const t=visitTotals(v);return pool.query('select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) r',[id(1),id(2),id(9),v.id,v.revision,event,action,v,{requestHash:hashPayload({v,action}),payments:paymentAllocation(v.payments,t.net).allocations,allowCredit:false},{...t,lines:t.lines.map(l=>({...l,settledAmount:l.amount}))}]);
  }
  const left=visit(),right=visit(),outcomes=await Promise.allSettled([command(left),command(right)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.equal(outcomes.filter(x=>x.status==='rejected').length,1);
  assert.equal((await client.query("select * from sale_entries")).rowCount,1);assert.equal((await client.query("select * from inventory_units where barcode=$1 and quantity>0",[stocks[0].barcode])).rowCount,1);
  assert.equal(left.document.lines.length,1);assert.equal(right.document.lines.length,1,'Losing caller intent remains recoverable.');
  const same=visit(stocks[1]),event=randomUUID();const replay=await Promise.all([command(same,event),command(same,event)]);assert.deepEqual(replay[0].rows,replay[1].rows);assert.equal((await client.query('select * from sales_visit_events where id=$1',[event])).rowCount,1);
  const editor=visit(stocks[2]);const saved=await command(editor,randomUUID(),'save');editor.revision=saved.rows[0].r.revision;
  const c1=structuredClone(editor),c2=structuredClone(editor);c1.context.note='Operator one';c2.context.note='Operator two';const edits=await Promise.allSettled([command(c1,randomUUID(),'save'),command(c2,randomUUID(),'save')]);assert.equal(edits.filter(x=>x.status==='fulfilled').length,1);assert.equal(edits.filter(x=>x.status==='rejected').length,1);
  await client.query("insert into customers values($1,$2,'One','9999999000'),($3,$2,'Two','9999999001')",[id(80),id(2),id(81)]);
  const customerVisit=visit(stocks[3]);customerVisit.document.h.party=id(80);const attached=await command(customerVisit,randomUUID(),'save');customerVisit.revision=attached.rows[0].r.revision;customerVisit.document.h.party=id(81);await assert.rejects(command(customerVisit,randomUUID(),'save'),/open_new_visit_for_customer/);
  await client.query('set role authenticated');await assert.rejects(client.query('select * from retail_customer_challenges'),/permission denied/);await assert.rejects(client.query('select retail_sales_version()'),/permission denied/);await client.query('reset role');
  console.log('PASS real PostgreSQL: simultaneous receipt replay, one winner for exact piece, same sale operation replay, revision race, customer-switch isolation and authenticated-role denial.');
 }finally{await pool.end();await client.end();}
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
