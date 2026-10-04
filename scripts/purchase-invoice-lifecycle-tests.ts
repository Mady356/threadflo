import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { calculate, type VoucherDocument } from '../lib/threadflo/voucher-config';
import { amountInWords, invoiceInterstate, invoiceTaxSummary, validatePurchaseAction } from '../lib/threadflo/purchase-invoice';

async function main(){
 const db=new PGlite();
 const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);
   create table company_entities(id uuid primary key,business_group_id uuid);
   create table external_parties(id uuid primary key,business_group_id uuid);
   create table inventory_locations(id uuid primary key,company_entity_id uuid);
   create table products(id uuid primary key,business_group_id uuid,sku text,title text,category text,status text);
   create table purchase_entries(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,supplier_id uuid,invoice_number text,invoice_date date,status text,subtotal numeric,tax_total numeric,total numeric,created_by uuid,gstin_supplier text,gstin_buyer text,raw_ocr_payload jsonb);
   create table purchase_line_items(id uuid primary key default gen_random_uuid(),purchase_entry_id uuid,product_id uuid,raw_description text,internal_code text,quantity numeric,unit text,rate numeric,hsn_code text,gst_rate numeric,line_total numeric,metadata jsonb);
   create table inventory_movements(business_group_id uuid,product_id uuid,to_entity_id uuid,to_location_id uuid,movement_type text,quantity numeric,reason text,related_entity_type text,related_entity_id uuid,authorized_by uuid,created_by uuid);
   create table accounting_transactions(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,transaction_type text,related_entity_type text,related_entity_id uuid,transaction_date date,amount numeric,export_status text,gst_fields jsonb);
   create function vision_business_id() returns uuid language sql as $$select nullif(current_setting('test.business_id',true),'')::uuid$$;
   create table stock_calls(product_id uuid,quantity numeric);
   create function apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric) returns void language sql as $$ insert into stock_calls values($1,$4) $$;
   insert into businesses values('${id(1)}'),('${id(10)}');insert into business_groups values('${id(2)}','${id(1)}');
   insert into company_entities values('${id(3)}','${id(2)}');insert into external_parties values('${id(4)}','${id(2)}');insert into inventory_locations values('${id(5)}','${id(3)}');
   insert into products values('${id(6)}','${id(2)}','sku','Saree','saree','in_stock'),('${id(7)}','${id(10)}','other','Other','saree','in_stock');`);
  // Execute the existing purchase commit unchanged, with a transactional stock-call fixture.
  await db.exec('alter table products add column product_type text;alter table products add column supplier_id uuid;alter table products add column source_type text;alter table products add column created_by uuid;');
  const original=await readFile('supabase/migrations/019_operational_commit.sql','utf8');
  await db.exec(original.slice(original.indexOf('create or replace function public.commit_purchase_inward('),original.indexOf('create or replace function public.commit_job_issue(')));
  const sql=await readFile('supabase/migrations/026_purchase_invoice_lifecycle.sql','utf8');await db.exec(sql);await db.exec(sql);
  const doc:VoucherDocument={id:id(8),form:'pe',h:{company_entity_id:id(3),party:id(4),godown:id(5),bill_no:'INV-1',date:'2026-09-29',supplier_gstin:'24AAAAA0000A1Z1',buyer_gstin:'19AAAAA0000A1Z1',freight:1100,discount_ch:6070,reverse:false},lines:[{id:'a',pid:id(6),name:'Silk saree',code:'S1',qty:11,unit:'pcs',rate:9900,disc:0,gst:5,hsn:'500790'},{id:'b',pid:id(6),name:'Silk saree 2',code:'S2',qty:1,unit:'pcs',rate:12500,disc:0,gst:5,hsn:'500790'}],conf:{},history:[],sourceTotal:1};
  const totals=calculate(doc,invoiceInterstate(doc));assert.equal(totals.net,122252);assert.equal(invoiceTaxSummary(doc)[0].tax,5766.5);assert.equal(invoiceTaxSummary(doc)[1].tax,55);assert.match(amountInWords(122252),/One Lakh Twenty Two Thousand Two Hundred Fifty Two/);
  validatePurchaseAction(doc,'receive');assert.throws(()=>validatePurchaseAction(doc,'post'),/total/);
  const call=async(action:string,d=doc)=>{const t=calculate(d,invoiceInterstate(d));return (await db.query<{result:{document:VoucherDocument;stage:string}}>('select transition_purchase_invoice($1,$2,$3,$4,$5,$6,$7,$8) as result',[id(1),id(2),id(9),d.id,action,d,{...t,tax:t.igst+t.cgst+t.sgst},false])).rows[0].result;};
  const received=await call('receive');assert.equal(received.stage,'received');assert.equal((await db.query('select * from accounting_transactions')).rows.length,0);
  assert.equal((await db.query('select * from stock_calls')).rows.length,2);
  await call('receive');assert.equal((await db.query('select * from stock_calls')).rows.length,2);
  await assert.rejects(call('post',received.document),/supplier_total_mismatch/);
  const changed=structuredClone(received.document);changed.lines[0].qty=10;changed.sourceTotal=calculate(changed,true).net;
  await assert.rejects(call('post',changed),/received_stock_is_locked/);
  const ready=structuredClone(received.document);ready.sourceTotal=122252;
  assert.equal((await call('post',ready)).stage,'posted');await call('post',ready);
  assert.equal((await db.query('select * from accounting_transactions')).rows.length,1);assert.equal((await db.query('select * from stock_calls')).rows.length,2);
  await assert.rejects(call('receive',{...doc,id:id(11)}),/duplicate_supplier_invoice/);
  const foreign=structuredClone(doc);foreign.id=id(12);foreign.h.bill_no='OTHER';foreign.lines[0].pid=id(7);
  await assert.rejects(call('receive',foreign),/product_outside_business/);
  assert.equal((await db.query('select * from purchase_entries')).rows.length,1);
  const fresh=structuredClone(doc);fresh.id=id(13);fresh.h.bill_no='NEW-PRODUCT';fresh.lines[0].pid='';fresh.lines[0].needsSetup=true;
  await assert.rejects(call('receive',fresh),/product_needs_confirmation/);
  fresh.lines[0].needsSetup=false;
  const newReceipt=await call('receive',fresh);
  assert.ok(newReceipt.document.lines[0].pid);
  const created=await db.query<{status:string;product_type:string}>('select status,product_type from products where id=$1',[newReceipt.document.lines[0].pid]);
  assert.deepEqual(created.rows[0],{status:'active',product_type:'item'});
  await db.exec(`set role authenticated;set test.business_id='${id(10)}';`);
  assert.equal((await db.query('select * from purchase_invoice_receipts')).rows.length,0);
  await assert.rejects(call('receive'),/permission denied/);
  console.log('PASS: GST/HSN/words, mismatch receive/post rules, migration replay, stock-once/accounting-once, stock locks, duplicate invoice, cross-tenant rollback and RPC permissions.');
 }finally{await db.close();}
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
