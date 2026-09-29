import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {draftKeyBelongsTo,validDraftKey,writeLocalDraft,syncDraft,draftSyncMessage} from '../lib/threadflo/draft-sync';
import {chooseDraft,parseDraft} from '../lib/threadflo/durable-visual';
import type {VoucherDocument} from '../lib/threadflo/voucher-config';
const id=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function main(){
 const key=`threadflo:draft:v1:${id(1)}:${id(2)}:${id(3)}:pe`;
 assert(validDraftKey(key));assert(draftKeyBelongsTo(key,id(2),[id(1)]));
 assert(!draftKeyBelongsTo(key,id(9),[id(1)]));assert(!draftKeyBelongsTo(key,id(2),[id(9)]));
 assert(!draftKeyBelongsTo(key,id(2).slice(0,-1),[id(1)]));
 const doc:VoucherDocument={id:id(10),form:'pe',h:{party:'',freight:1100,discount_ch:6070},lines:[],conf:{},history:[]};
 const payload={savedAt:100,doc};let retained='';
 assert(writeLocalDraft({setItem:(_,value)=>{retained=value;}},key,payload));
 assert.deepEqual(parseDraft(retained),payload);assert(!writeLocalDraft({setItem:()=>{throw Error('quota');}},key,payload));
 assert.equal(chooseDraft(payload,{savedAt:90,doc})?.savedAt,100);
 assert.equal(chooseDraft(payload,{savedAt:110,doc})?.savedAt,110);
 for(const status of [401,403,409,503]){
  await assert.rejects(syncDraft(key,id(1),payload,async()=>Response.json({error:`failure ${status}`},{status})),new RegExp(`failure ${status}`));
  assert.deepEqual(parseDraft(retained),payload);
 }
 await syncDraft(key,id(1),payload,async(_url,init)=>{assert(init?.signal);assert.equal(JSON.parse(String(init?.body)).doc.h.freight,1100);return Response.json({stored:'cloud'});});
 assert.match(draftSyncMessage(new DOMException('slow','TimeoutError')),/timed out/);
 const db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key);create table businesses(id uuid primary key);
   insert into auth.users values('${id(2)}'),('${id(4)}');insert into businesses values('${id(1)}'),('${id(5)}');`);
  const sql=await readFile('supabase/migrations/028_voucher_drafts.sql','utf8');await db.exec(sql);await db.exec(sql);
  const save=async(time:number,d=doc,business=id(1),user=id(2))=>(await db.query<{saved:boolean}>('select save_voucher_draft($1,$2,$3,$4,$5) saved',[business,user,key,time,d])).rows[0].saved;
  assert(await save(100));assert(await save(100));assert(await save(200,{...doc,h:{...doc.h,freight:1200}}));
  assert.equal(await save(100),false);assert.equal(await save(200),false);
  const row=(await db.query<{document:VoucherDocument}>('select document from voucher_drafts')).rows[0];assert.equal(row.document.h.freight,1200);
  assert(await save(50,doc,id(5),id(4)));assert.equal((await db.query('select * from voucher_drafts')).rows.length,2);
  await db.exec('set role authenticated');await assert.rejects(db.query('select * from voucher_drafts'),/permission denied/);
  await assert.rejects(db.query('select save_voucher_draft($1,$2,$3,$4,$5)',[id(1),id(2),key,300,doc]),/permission denied/);
  await db.exec('reset role;set role service_role');assert(await save(300));await db.exec('reset role');
  await db.query('delete from voucher_drafts where business_id=$1 and user_id=$2 and draft_key=$3',[id(1),id(2),key]);
  assert.equal((await db.query('select * from voucher_drafts')).rows.length,1);
 }finally{await db.close();}
 console.log('PASS: local retention, sync errors/timeouts, incomplete draft, key ownership, migration rerun, durable save/read/delete, stale-write rejection, RLS/grants and tenant scoping.');
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
