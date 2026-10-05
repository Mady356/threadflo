import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {uploadPurchaseInvoice} from '../lib/threadflo/purchase-invoice-upload';
import type {PurchasePhoto} from '../lib/threadflo/purchase-photo-outbox';

const id=(n:number)=>`80000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function databaseTests(){
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
   create table businesses(id uuid primary key);create table auth.users(id uuid primary key);
   create table company_entities(id uuid primary key);
   create table visual_pipeline_runs(id uuid primary key,business_id uuid,capture_run_id uuid,job_input jsonb,status text,output jsonb,error text,attempts int,started_at timestamptz,completed_at timestamptz);
  `);
  const base=await readFile('supabase/migrations/009_vision_review.sql','utf8');
  await db.exec(base.slice(base.indexOf('create table public.vision_documents'),base.indexOf('create table public.item_image_analyses')));
  const capture=await readFile('supabase/migrations/030_smart_capture_v2.sql','utf8');
  await db.exec(capture.slice(capture.indexOf('create table if not exists public.capture_assets'),capture.indexOf('create table if not exists public.clothing_profiles')));
  await db.exec(capture.slice(capture.indexOf('create or replace function public.reserve_capture_asset'),capture.indexOf('create or replace function public.protect_capture_source')));
  await db.exec(await readFile('supabase/migrations/050_invoice_ingestion.sql','utf8'));
  await db.query('insert into businesses values($1),($2)',[id(1),id(2)]);
  await db.query('insert into auth.users values($1),($2)',[id(3),id(4)]);
  await db.query('insert into company_entities values($1)',[id(5)]);
  const target={entity:id(5),mode:'invoice',targetType:'draft',targetId:id(6)};
  const files=[{name:'first.jpg',mime:'image/jpeg',size:100},{name:'second.jpg',mime:'image/jpeg',size:200}];
  const reserve=async(b=id(1),u=id(3),f=files)=>(await db.query<{r:any}>('select reserve_invoice_ingestion($1,$2,$3,$4,$5,$6) r',[id(7),b,u,JSON.stringify(target),JSON.stringify(f),'fixture-model'])).rows[0].r;
  const first=await reserve(),again=await reserve();assert.deepEqual(first.asset_ids,again.asset_ids);
  for(const table of ['invoice_ingestions','vision_documents','document_extractions'])assert.equal((await db.query<{n:number}>(`select count(*)::int n from ${table}`)).rows[0].n,1);
  assert.equal((await db.query<{status:string}>('select status from document_extractions')).rows[0].status,'waiting_for_source');
  assert.equal((await db.query<{s:string}>('select persistence_status s from vision_documents')).rows[0].s,'reserved');
  await assert.rejects(reserve(id(2)),/Ingestion unavailable/);
  await assert.rejects(reserve(id(1),id(4)),/Ingestion unavailable/);
  await assert.rejects(reserve(id(1),id(3),[...files].reverse()),/source changed/);
  const assetRows=(await db.query<{id:string;expected_size:number}>('select id,expected_size from capture_assets')).rows;
  assert.equal(assetRows.find(r=>r.id===first.asset_ids[0])?.expected_size,100);
  assert.equal(assetRows.find(r=>r.id===first.asset_ids[1])?.expected_size,200);
  await db.query(`insert into visual_pipeline_runs values($1,$2,$3,'{"kind":"invoice"}','processing',null,null,1,now(),null)`,[id(8),id(1),id(7)]);
  assert.equal((await db.query<{status:string}>('select status from document_extractions')).rows[0].status,'waiting_for_source','unverified source cannot mirror results');
  await db.query(`update invoice_ingestions set upload_status='ready' where id=$1`,[id(7)]);
  await db.query(`update vision_documents set persistence_status='ready' where id=$1`,[id(7)]);
  await db.query(`update visual_pipeline_runs set status='failed',error='provider_timeout' where id=$1`,[id(8)]);
  assert.equal((await db.query<{s:string}>('select persistence_status s from vision_documents')).rows[0].s,'ready','OCR failure retains durable source');
  await db.query(`update visual_pipeline_runs set status='needs_review',output='{"invoice":{"fixture":"survives reload"}}',completed_at=now() where id=$1`,[id(8)]);
  assert.deepEqual((await db.query<{r:unknown}>('select normalized_extraction_json r from document_extractions')).rows[0].r,{fixture:'survives reload'});
  assert.equal((await db.query<{ok:boolean}>(`select has_function_privilege('authenticated','reserve_invoice_ingestion(uuid,uuid,uuid,jsonb,jsonb,text)','execute') ok`)).rows[0].ok,false);
  console.log('PASS isolated SQL: one identity, replay/lost acknowledgement, tenant/user denial, manifest immutability/order, non-durable source blocked, OCR failure preserves source, durable result, service-only reservation.');
 }finally{await db.close();}
}
async function clientTests(){
 const file=new File(['original'],'invoice.jpg',{type:'image/jpeg'});
 let saved:PurchasePhoto={id:id(10),scope:'test',lineId:'__invoice__',createdAt:Date.now(),target:{entity:id(5),mode:'invoice',targetType:'draft',targetId:id(6)},invoiceFiles:[file],status:'pending'};
 let transfers=0,controls=0,reserved=false,failFinalize=true;
 const io={read:async()=>[saved],store:async(row:PurchasePhoto)=>{saved=row;},reserve:async()=>{controls++;return {id:id(10),sessions:[{id:id(11),pageId:id(11),version:1}]};},
  upload:async(f:File,_target:unknown,options?:any)=>{assert(reserved,'identity delivered before file transfer');assert.equal(options.checkpoint.session.id,id(11));assert.equal(f,file);transfers++;return {id:id(11),pageId:id(11),version:1,url:'/asset'};},
  request:async(url:string)=>{controls++;assert.equal(url,`/api/vision/ingestions/${id(10)}`);if(failFinalize)throw Error('lost finalization acknowledgement');return {id:id(10),stage:'queued'};}};
 await assert.rejects(uploadPurchaseInvoice(saved,io,undefined,()=>{reserved=true;}),/lost finalization/);
 assert.equal(saved.invoiceFiles?.[0],file);assert.equal(saved.status,'failed');
 failFinalize=false;
 await uploadPurchaseInvoice(saved,io,undefined,()=>{reserved=true;});
 assert.equal(transfers,1,'lost response retry must not retransfer original');
 assert.equal(saved.invoiceRun?.id,id(10));assert.equal(saved.invoiceFiles,undefined);
 const before=controls;await uploadPurchaseInvoice(saved,io);assert.equal(controls,before,'completed ingestion is a no-op');
 console.log('PASS client: early reservation, no /extract POST, one full-file transfer across acknowledgement retry, retained original, no duplicate completed work.');
 const source=await readFile('components/vision/InvoicePurchase.tsx','utf8');
 const read=source.slice(source.indexOf('async function read('),source.indexOf('async function applyCleanup'));
 assert(!read.includes('/extract'));assert(!read.includes('uploadEvidence'));
 for(const path of ['app/api/purchase-invoices/share-post/route.ts','app/api/purchase-invoices/lifecycle/route.ts','lib/server/operational/mutations.ts'])assert((await readFile(path,'utf8')).includes('assertDurableInvoiceSource'));
 console.log('PASS posting guard wiring and primary legacy client cutover (source assertions).');
}
void (async()=>{await databaseTests();await clientTests();})().catch(e=>{console.error(e);process.exitCode=1;});
