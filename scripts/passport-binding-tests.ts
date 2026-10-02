import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {passportFixture} from './passport-tests';
async function main(){const db=new PGlite();const id=(n:number)=>`40000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table businesses(id uuid primary key);create table company_entities(id uuid primary key);create schema storage;create table storage.buckets(id text,public boolean,file_size_limit integer);create table products(id uuid primary key,business_group_id uuid);create table purchase_invoice_receipts(business_id uuid,business_group_id uuid,document jsonb,stage text,received_by uuid);`);
 await db.exec(await readFile('supabase/migrations/030_smart_capture_v2.sql','utf8'));
 const migration=await readFile('supabase/migrations/038_shared_product_passport.sql','utf8');await db.exec(migration);await db.exec(migration);
 await db.query('insert into businesses values($1)',[id(2)]);await db.query('insert into auth.users values($1)',[id(1)]);await db.query('insert into company_entities values($1)',[id(4)]);await db.query('insert into products values($1,$2)',[id(6),id(3)]);
 const p=passportFixture();p.subject={...p.subject,item_id:'draft:draft-fixture:line-fixture',scope:'design',variant_id:null};
 await db.query("insert into clothing_profiles(id,business_id,user_id,entity_id,target_type,target_id,line_id,document) values($1,$2,$3,$4,'draft','draft-fixture','line-fixture',$5)",[id(7),id(2),id(1),id(4),p]);
 const doc={id:'draft-fixture',h:{company_entity_id:id(4)},lines:[{id:'line-fixture',pid:id(6),clothingProfileId:id(7)}]};
 await assert.rejects(db.query('insert into purchase_invoice_receipts values($1,$2,$3,$4,$5)',[id(2),id(3),{...doc,lines:[{...doc.lines[0],id:'wrong-line'}]},'received',id(1)]),/draft_mismatch/);
 await db.query('insert into purchase_invoice_receipts values($1,$2,$3,$4,$5)',[id(2),id(3),doc,'received',id(1)]);
 const bound=(await db.query<any>('select * from clothing_profiles')).rows[0];assert.equal(bound.id,p.profile_id);assert.equal(bound.target_id,id(6));assert.equal(bound.target_type,'product');assert.equal(bound.document.subject.item_id,id(6));assert.deepEqual(bound.document.observations,p.observations);assert.deepEqual(bound.document.assets,p.assets);assert.deepEqual(bound.document.review_events,p.review_events);
 await db.query("update purchase_invoice_receipts set stage='posted'");assert.equal((await db.query<any>('select count(*) from product_profile_bindings')).rows[0].count,1);
 for(const role of ['anon','authenticated']){await db.exec(`set role ${role}`);await assert.rejects(db.query('select * from product_profile_bindings'),/permission denied/);await db.exec('reset role');}
 console.log('PASS migration 038 replay; receipt identity binding retains profile, evidence and review IDs; wrong-line rejection; private binding table; post replay does not duplicate.');
}finally{await db.close();}}
void main();
