import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {addSaleLine,paymentAllocation,setReaction,validateVisit,visitTotals,type SalesVisit} from '../lib/threadflo/sales-visit';
const id=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function fixture(n=10):SalesVisit{return {id:id(n),revision:0,status:'active',createdAt:'2026-09-29T10:00:00Z',updatedAt:'2026-09-29T10:00:00Z',operator:'Test operator',context:{buyingFor:'Unknown / not shared',age:'Unknown / not shared',occasion:'Unknown / not shared',budget:''},reactions:{},requests:[],filters:{query:'',category:'',occasion:'',liked:false,maxPrice:''},view:'items',scroll:0,payments:[{id:id(500),mode:'UPI',amount:5000},{id:id(501),mode:'Cash',amount:2000}],noPurchaseReason:'',document:{id:id(n),form:'si',h:{company_entity_id:id(3),godown:id(4),party:id(5),customer_name:'Test customer',date:'2026-09-29',tax_inclusive:true},conf:{},history:[],lines:[{id:id(n*10),pid:id(6),name:'Banarasi saree',code:'S1',qty:1,unit:'pcs',rate:6900,disc:0,gst:5,handover:'Take now'},{id:id(n*10+1),pid:id(7),name:'Ivory silk dupatta',code:'D1',qty:1,unit:'pcs',rate:2400,disc:0,gst:5,handover:'Collect later',service:'Add tassels',instructions:'Gold tassels at both ends',readyDate:'2026-10-01',serviceCharge:0}]}};}
async function main(){
 const sample=fixture();validateVisit(sample,true);assert.equal(visitTotals(sample).net,9300);assert.equal(paymentAllocation(sample.payments,9300).remaining,2300);
 assert.equal(paymentAllocation([{id:'cash',mode:'Cash',amount:10000}],9300).allocations[0].change,700);
 assert.throws(()=>paymentAllocation([{id:'upi',mode:'UPI',amount:10000}],9300),/exceed/);
 setReaction(sample,id(6),'like');assert.equal(sample.document.lines.length,2);setReaction(sample,id(6),'pass');assert.equal(sample.document.lines.length,2);
 assert.throws(()=>addSaleLine(sample,sample.document.lines[0],true),/already/);
 const missing=fixture();missing.context={age:'',buyingFor:'',occasion:'',budget:''};assert.doesNotThrow(()=>validateVisit(missing,true));
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);
 create table company_entities(id uuid primary key,business_group_id uuid);create table inventory_locations(id uuid primary key,company_entity_id uuid);
 create table customers(id uuid primary key,business_group_id uuid,name text,phone text);create table products(id uuid primary key,business_group_id uuid);
 create table inventory_units(id uuid primary key default gen_random_uuid(),product_id uuid,company_entity_id uuid,location_id uuid,sku text,barcode text,quantity numeric,status text,cost_price numeric,created_at timestamptz default now(),updated_at timestamptz default now());
 create table sale_entries(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,customer_id uuid,invoice_number text,sale_date date,total numeric,subtotal numeric,tax_total numeric,discount_total numeric,status text,customer_name text,created_by uuid);
 create table sale_line_items(id uuid primary key default gen_random_uuid(),sale_entry_id uuid,product_id uuid,quantity numeric,selling_price numeric,discount numeric,hsn_code text,gst_rate numeric,line_total numeric);
 create table alteration_requests(id uuid primary key default gen_random_uuid(),sale_id uuid,product_id uuid,customer_id uuid,request_type text,instructions text,charging_decision text,status text);
 create table sales_returns(id uuid primary key default gen_random_uuid(),business_group_id uuid,sale_id uuid,product_id uuid,quantity numeric,reason text,condition text,refund_amount numeric,status text);
 create table inventory_movements(id uuid primary key default gen_random_uuid(),business_group_id uuid,product_id uuid,from_location_id uuid,to_location_id uuid,movement_type text,quantity numeric,reason text,related_entity_type text,related_entity_id uuid,authorized_by uuid,created_by uuid);
 create table accounting_transactions(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,transaction_type text,related_entity_type text,related_entity_id uuid,transaction_date date,amount numeric,export_status text,gst_fields jsonb);
 insert into businesses values('${id(1)}'),('${id(9)}');insert into business_groups values('${id(2)}','${id(1)}');insert into company_entities values('${id(3)}','${id(2)}');insert into inventory_locations values('${id(4)}','${id(3)}');insert into customers values('${id(5)}','${id(2)}');insert into products values('${id(6)}','${id(2)}'),('${id(7)}','${id(2)}');
 insert into inventory_units(product_id,company_entity_id,location_id,sku,quantity,status) values('${id(6)}','${id(3)}','${id(4)}','S1',10,'in_stock'),('${id(7)}','${id(3)}','${id(4)}','D1',10,'in_stock');`);
 await db.exec(await readFile('supabase/migrations/015_fix_stock_delta_move.sql','utf8'));
 const sql=await readFile('supabase/migrations/027_sales_workspace.sql','utf8');await db.exec(sql);await db.exec(sql);
 let event=1000;
 const command=async(v:SalesVisit,action:string,payload:Record<string,unknown>={},eventId=id(++event))=>{
  const t=visitTotals(v);let assigned=0;const financial={...t,lines:t.lines.map((l,i)=>{const settledAmount=i===t.lines.length-1?t.net-assigned:Math.round(l.amount*100)/100;assigned+=settledAmount;return {...l,settledAmount}})};
  payload.allowCredit=payload.allowCredit??true;
  if(action==='confirm'&&!payload.payments)payload.payments=paymentAllocation(v.payments,t.net).allocations.filter(p=>p.amount>0);
  return (await db.query<{result:any}>('select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as result',[id(1),id(2),id(8),v.id,v.revision,eventId,action,v,payload,financial,false])).rows[0].result;
 }
 const count=async(table:string)=>(await db.query(`select * from ${table}`)).rows.length;
 const customer=await db.query<{result:any}>('select sales_customer_create($1,$2,$3,$4) as result',[id(2),id(801),'Test customer','9876543210']);
 const duplicate=await db.query<{result:any}>('select sales_customer_create($1,$2,$3,$4) as result',[id(2),id(802),'Same mobile','+91 98765 43210']);
 assert.equal(customer.rows[0].result.customer.id,duplicate.rows[0].result.customer.id);assert.equal(duplicate.rows[0].result.duplicate,true);
 await assert.rejects(command(fixture(18),'confirm',{allowCredit:false}),/manager_required_for_credit/);
 let v=fixture(),saved=await command(v,'save');v.revision=saved.revision;assert.equal(await count('sale_entries'),0);assert.equal(await count('sales_receipts'),0);
 const ev=id(++event);const posted=await command(v,'confirm',{},ev);assert.equal(posted.total,9300);assert.equal(posted.paid,7000);assert.equal(posted.fulfilled,false);
 await command(v,'confirm',{},ev);assert.equal(await count('sale_entries'),1);assert.equal(await count('sales_receipts'),2);assert.equal(await count('alteration_requests'),1);assert.equal(await count('inventory_movements'),2);
 await assert.rejects(command(v,'save'),/revision_conflict/);v.revision=posted.revision;
 const paid=await command(v,'payment',{payments:[{mode:'Cash',amount:2300}]});assert.equal(paid.paid,9300);assert.equal(paid.fulfilled,false);v.revision=paid.revision;
 await assert.rejects(command(v,'handover',{lines:[{id:id(101),quantity:1}]}),/alteration_ready/);
 const delivered=await command(v,'handover',{lines:[{id:id(101),quantity:1,serviceComplete:true}]});assert.equal(delivered.fulfilled,true);assert.equal(delivered.paid,9300);assert.equal(await count('inventory_movements'),2);v.revision=delivered.revision;
 const before=await count('inventory_movements');const no=fixture(11);no.reactions[id(6)]='like';const closed=await command(no,'no_purchase');assert.equal(closed.status,'no_purchase');assert.equal(await count('inventory_movements'),before);assert.equal(await count('sale_entries'),1);
 const returnEvent=id(++event),returned=await command(v,'return',{outcome:'Store credit',lines:[{id:id(100),quantity:1,condition:'Repair'}]},returnEvent);assert.equal(returned.returned,6900);assert.equal(returned.paid,2400);await command(v,'return',{},returnEvent);assert.equal(await count('sales_returns'),1);
 assert.equal((await db.query("select * from inventory_units where status='returned'")).rows.length,1);v.revision=returned.revision;
 await assert.rejects(command(v,'return',{outcome:'Refund',lines:[{id:id(100),quantity:1,condition:'Sellable'}]}),/exceeds_handed/);
 const credits=await db.query<{id:string}>('select id from sales_return_resolutions');
 const exchange=fixture(12);exchange.document.lines=[{...exchange.document.lines[0],rate:7500}];exchange.payments=[{id:id(999),mode:'Cash',amount:600}];
 const replacement=await command(exchange,'confirm',{payments:[{mode:'Cash',amount:600}],creditIds:[credits.rows[0].id]});assert.equal(replacement.total,7500);assert.equal(replacement.paid,7500);
 const credit=await db.query<{credit_remaining:number;replacement_visit_id:string}>('select credit_remaining,replacement_visit_id from sales_return_resolutions');assert.equal(Number(credit.rows[0].credit_remaining),0);assert.equal(credit.rows[0].replacement_visit_id,exchange.id);
 const stockout=fixture(13);stockout.document.lines[0].qty=999;stockout.payments=[];const invoices=await count('sale_entries');await assert.rejects(command(stockout,'confirm'),/insufficient_stock/);assert.equal(await count('sale_entries'),invoices);
 await db.exec('set role authenticated');await assert.rejects(command(fixture(14),'save'),/permission denied/);await assert.rejects(db.query('select * from sales_visits'),/permission denied/);
 console.log('PASS: tax-inclusive fixture, cash change, independent reactions, duplicate pieces, explicit context, save/close without posting, atomic stock, receipts, fulfilment, alterations exactly once, stale revisions, return limits/condition, original values, exchange credit and role isolation.');
 }finally{await db.close()}
}
void main().catch(e=>{console.error(e);process.exitCode=1});
