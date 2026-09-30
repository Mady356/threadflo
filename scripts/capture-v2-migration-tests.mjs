import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
try{
 await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create table businesses(id uuid primary key);create table company_entities(id uuid primary key);');
 await db.exec("create schema storage;create table storage.buckets(id text primary key,public boolean,file_size_limit integer);insert into storage.buckets values('satvaseekr-evidence',false,10485760);");
 const sql=await readFile('supabase/migrations/030_smart_capture_v2.sql','utf8');await db.exec(sql);await db.exec(sql);
 assert.equal((await db.query("select file_size_limit from storage.buckets where id='satvaseekr-evidence'")).rows[0].file_size_limit,26214400);
 const biz='00000000-0000-4000-8000-000000000001',user='00000000-0000-4000-8000-000000000002',entity='00000000-0000-4000-8000-000000000003',profile='00000000-0000-4000-8000-000000000004';
 await db.query('insert into businesses values($1)',[biz]);await db.query('insert into auth.users values($1)',[user]);await db.query('insert into company_entities values($1)',[entity]);
 await db.query("insert into clothing_profiles(id,business_id,user_id,entity_id,target_type,target_id,line_id,document) values($1,$2,$3,$4,'draft','test-draft','test-line',$5)",[profile,biz,user,entity,{revision:1}]);
 assert.equal((await db.query('select save_clothing_profile($1,$2,1,$3) as ok',[biz,profile,{revision:2}])).rows[0].ok,true);
 assert.equal((await db.query('select save_clothing_profile($1,$2,1,$3) as ok',[biz,profile,{revision:2,overwrite:true}])).rows[0].ok,false);
 assert.equal((await db.query('select save_clothing_profile($1,$2,2,$3) as ok',[user,profile,{revision:3}])).rows[0].ok,false);
 const asset='00000000-0000-4000-8000-000000000005';
 const source={id:asset,business_id:biz,user_id:user,entity_id:entity,mode:'invoice',target_type:'draft',target_id:'test-draft',line_id:null,page_id:asset,version:1,capture_method:'upload',original_path:'private/original',expected_size:1024,expected_mime:'image/jpeg'};
 assert.equal((await db.query('select reserve_capture_asset($1) as ok',[source])).rows[0].ok,true);
 await db.query("update capture_assets set status='stored',metadata=$2 where id=$1",[asset,{original:{sha256:'immutable'}}]);
 await assert.rejects(db.query('update capture_assets set original_path=$2 where id=$1',[asset,'replacement']),/immutable/);
 await assert.rejects(db.query('update capture_assets set metadata=$2 where id=$1',[asset,{original:{sha256:'changed'}}]),/immutable/);
 await db.query('update capture_assets set metadata=$2 where id=$1',[asset,{original:{sha256:'immutable'},derivatives:[]}]);
 for(let i=10;i<13;i++){const id=`00000000-0000-4000-8000-0000000000${i}`;await db.query("insert into capture_runs(id,business_id,user_id,entity_id,mode,asset_ids,input_key) values($1,$2,$3,$4,'invoice','{}',$5)",[id,biz,user,entity,String(i)]);const result=await db.query('select claim_capture_run($1,$2,0) as ok',[biz,id]);assert.equal(result.rows[0].ok,i<12);}
 assert.equal((await db.query("select claim_capture_run($1,'00000000-0000-4000-8000-000000000010',0) as ok",[biz])).rows[0].ok,false);
 for(const role of ['anon','authenticated']){await db.exec(`set role ${role}`);for(const table of ['capture_assets','capture_runs','clothing_profiles'])await assert.rejects(db.query(`select * from ${table}`),/permission denied/);await assert.rejects(db.query('select save_clothing_profile($1,$2,2,$3)',[biz,profile,{revision:3}]),/permission denied/);await db.exec('reset role');}
 console.log('Migration 030: replay, private tables, wrong-tenant CAS rejection, stale revision rejection, two-worker tenant limit and duplicate claim suppression passed.');
}finally{await db.close();}
