import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
async function main(){
 const db=new PGlite(),id=(n:number)=>`70000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table user_profiles(user_id uuid,business_id uuid,role text);
   create table business_groups(id uuid,auth_business_id uuid);
   create table company_entities(id uuid,business_group_id uuid);
   create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
   create table external_parties(id uuid,business_group_id uuid,party_type text,gstin text);
   create table products(id uuid,business_group_id uuid,supplier_id uuid,metadata jsonb,internal_code text,image_url text,current_entity_id uuid);
   create table purchase_item_code_map(business_id uuid,supplier_id uuid,supplier_item_code text,business_code text,product_id uuid,primary key(business_id,supplier_id,supplier_item_code));
   create table voucher_drafts(business_id uuid,user_id uuid,draft_key text,saved_at bigint,document jsonb,updated_at timestamptz default now(),primary key(business_id,user_id,draft_key));
   create table purchase_invoice_receipts(business_id uuid,draft_id uuid,document jsonb,stage text);
   create table product_photo_finalizations(business_id uuid,operation_id uuid,asset_id uuid,profile_id uuid);
   create table capture_assets(id uuid,entity_id uuid,status text,target_type text,target_id text,line_id text,source_line_identity jsonb);
   create table clothing_profiles(id uuid);
   create table transition_calls(action text);
   -- Isolate the new wrapper; stock/accounting transition internals are unchanged.
   create function transition_purchase_invoice(b uuid,g uuid,a uuid,d uuid,action text,doc jsonb,f jsonb,demo boolean) returns jsonb language plpgsql as $$
   begin
    insert into transition_calls values(action);
    if f->>'fail'='true' and action='post' then raise exception 'test_post_failure';end if;
    doc:=doc||jsonb_build_object('recordId',d,'confirmed',action='post');
    if action='receive' then insert into purchase_invoice_receipts values(b,d,doc,'received');
    else update purchase_invoice_receipts set document=doc,stage='posted' where business_id=b and draft_id=d;end if;
    return jsonb_build_object('document',doc,'stage',case when action='post' then 'posted' else 'received' end,'purchaseId',d);
   end $$;`);
  await db.exec(await readFile('supabase/migrations/047_nonblocking_purchase_photos.sql','utf8'));
  await db.query("insert into user_profiles values($1,$2,'owner')",[id(1),id(2)]);
  await db.query('insert into business_groups values($1,$2)',[id(3),id(2)]);
  await db.query('insert into company_entities values($1,$2)',[id(4),id(3)]);
  await db.query("insert into external_parties values($1,$2,'supplier',null)",[id(5),id(3)]);
  await db.query("insert into products values($1,$2,$3,'{}','K-1',null,$4)",[id(6),id(3),id(5),id(4)]);
  const doc={id:id(7),form:'pe',h:{party:id(5),company_entity_id:id(4)},lines:[{id:'line',pid:id(6),code:'K-1',supplierCode:'SUP',qty:1,photoUploadId:id(8),visualUploadStatus:'uploading'}]};
  const call=(d=doc,f={},actor=id(1))=>db.query<any>('select share_post_purchase($1,$2,$3,$4,$5,true) r',[id(2),id(3),actor,d,f]);
  const first=(await call()).rows[0].r;assert.equal(first.stage,'posted');assert.equal(first.document.lines[0].photo,undefined);
  assert.equal((await db.query<any>('select document from voucher_drafts')).rows[0].document.lines[0].photoUploadId,id(8));
  await call();assert.equal((await db.query<any>('select count(*)::int n from transition_calls')).rows[0].n,2);
  await assert.rejects(call(doc,{},id(99)),/permission/);
  await assert.rejects(call({...doc,id:id(9)},{fail:true}),/test_post_failure/);
  assert.equal((await db.query<any>('select count(*)::int n from voucher_drafts')).rows[0].n,1);
  assert.equal((await db.query<any>('select count(*)::int n from transition_calls')).rows[0].n,2);
  console.log('PASS isolated SQL wrapper: pending-photo posting, durable source identity, idempotent replay, role rejection, transaction rollback. Existing stock transition stubbed.');
 }finally{await db.close();}
}
void main().catch(e=>{console.error(e.message);process.exitCode=1;});
