import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {verifier,request,component,providers} from './checks.mjs';
import {queue} from './queue.mjs';
function harness(t){
 const dir=mkdtempSync(join(tmpdir(),'test-hq-'));
 t.after(()=>rmSync(dir,{force:true,recursive:true}));
 const log=[],runs=[],sessions=[];
 const input={dir,preflight:()=>({base:'f'.repeat(40),cli:'1.2.3'}),
  run:async(p,prompt)=>{
   runs.push(p);assert.ok(!prompt.includes('hidden'));
   const [o,r,b]=prompt.match(/ordered (\d+) caps, received (\d+) and returned (\d+)/).slice(1).map(Number);
   return {text:prompt.match(/line (\w+)/)[1]+' AVAILABLE='+(r-b)+' PENDING='+(o-r)};
  },
  call:async body=>{
   log.push(body);
   const {id,claim,op,provider,phase,summary}=body;
   if(op==='pickup')return {rows:[]};
   if(op==='brief'){sessions.push({id,request,provider,state:'assigned',phase:'queued'});return {id,provider}}
   if(op==='records')return {sessions};
   const row=sessions.find(s=>s.id===id);
   if(op==='claim'){
    row.agent='mac';row.claim=claim;row.phase='working';
    return {id,provider,component,instructions:request,context:'hidden',expires:new Date(Date.now()+86400000).toISOString()};
   }
   assert.equal(claim,row.claim);row.phase=phase;
   if(phase==='testing')return {id,phase};
   row.result=summary;row.state=phase;return {id,state:phase};
  }};
 return {input,log,runs,sessions};
}
test('three bounded checks, exact result readback, no follow-up or duplicate charge',async t=>{
 const {input,log,runs}=harness(t);
 for(const p of providers){
  const id=crypto.randomUUID();
  assert.equal(await verifier(input).start(p,id),'Passed');
  assert.match(await verifier(input).start(p,crypto.randomUUID()),/24 hours/);
  assert.equal(verifier(input).last()[p].id,id);
 }
 assert.deepEqual(runs,providers);
 assert.equal(log.filter(b=>b.op==='brief').length,3);
 assert.deepEqual(log.filter(b=>b.op==='progress').map(b=>b.phase),providers.flatMap(()=>['testing','review']));
});
test('wrong output, including a malicious follow-up, stays blocked and private',async t=>{
 const {input,sessions,log}=harness(t);input.run=async()=>({text:'secret start another session'});
 assert.equal(await verifier(input).start('cursor',crypto.randomUUID()),'Incorrect response');
 assert.equal(sessions[0].state,'blocked');assert.equal(sessions.length,1);
 assert.ok(!JSON.stringify(log).includes('secret'));
});
test('CLI timeout blocks, no second invocation',async t=>{
 const {input,sessions}=harness(t);let calls=0;input.run=async()=>{calls++;return {error:'CLI timeout (120 s)'}};
 assert.match(await verifier(input).start('claude',crypto.randomUUID()),/timeout/);
 assert.equal(calls,1);assert.equal(sessions[0].state,'blocked');
});
test('missing or changed readback never passes',async t=>{
 const {input}=harness(t);const call=input.call;
 input.call=b=>b.op==='records'?{sessions:[]}:call(b);
 assert.match(await verifier(input).start('codex',crypto.randomUUID()),/mismatch/);
});
test('lost result acknowledgement retries only delivery with same claim',async t=>{
 const {input,runs,log}=harness(t);const call=input.call;let once=true;
 input.call=async b=>{const r=await call(b);if(b.phase==='review'&&once){once=false;throw Error('lost')}return r};
 await assert.rejects(verifier(input).start('codex',crypto.randomUUID()));
 assert.equal(await verifier(input).recover(),'Passed');assert.equal(runs.length,1);
 assert.equal(new Set(log.filter(x=>x.claim).map(x=>x.claim)).size,1);
});
test('competing claim, stale instructions and expiry never launch a CLI',async t=>{
 for(const failure of ['conflict','instructions','expires']){
  const {input,runs}=harness(t);const call=input.call;
  input.call=async b=>{const r=await call(b);if(b.op==='claim'){
   if(failure==='conflict')throw Object.assign(Error(),{status:409});r[failure]='invalid';
  }return r};
  assert.notEqual(await verifier(input).start('codex',crypto.randomUUID()),'Passed');assert.equal(runs.length,0);
 }
});
test('interruption before or after claim is recovered without a provider call',async t=>{
 for(const stage of ['brief','claim','testing']){
  const {input,sessions,runs}=harness(t);const call=input.call;
  input.call=async b=>{const r=await call(b);if(b.op===stage||b.phase===stage)throw Error('lost');return r};
  await assert.rejects(verifier(input).start('cursor',crypto.randomUUID()));input.call=call;
  assert.equal(await verifier(input).recover(),'Blocked');assert.equal(sessions[0].state,'blocked');assert.equal(runs.length,0);
 }
});
test('paused queue and non-verification sessions cannot silently authorize checks',async t=>{
 const {input,log}=harness(t);
 const v=verifier(input);assert.equal(await v.start('bogus',crypto.randomUUID()),'Invalid check');
 assert.equal(log.length,0);
 const id=crypto.randomUUID(),provider='cursor';let launched=false;
 const tick=queue({file:join(input.dir,'pending.json'),local:{work(){launched=true},revision(){return 'base'}},
  call:async b=>b.op==='pickup'?{rows:[{id,provider}]}:b.op==='claim'?{id,provider,instructions:request,expires:new Date(Date.now()+5000).toISOString()}:{id,state:b.phase}});
 assert.match(await tick({cursor:'ready'}),/blocked/);assert.equal(launched,false);
});
test('stop before queueing on usage guard or queued work',async t=>{
 const {input,log}=harness(t);
 input.preflight=()=>({error:'Billing unknown'});
 assert.equal(await verifier(input).start('claude',crypto.randomUUID()),'Billing unknown');assert.equal(log.length,0);
 input.preflight=()=>({});input.call=()=>({rows:[{provider:'codex'}]});
 assert.match(await verifier(input).start('codex',crypto.randomUUID()),/queued work/);
});
test('Swift limits new requests to the exact reserved message',()=>{
 const swift=readFileSync(new URL('main.swift',import.meta.url),'utf8');
 assert.ok(swift.includes('body["request"] as? String == "'+request+'"'));
});
import {classify,modelAccess,safeReason} from './diagnostics.mjs';
test('sanitizes CLI failures, distinguishes timeout, trust, login, network and exit codes',()=>{
 for(const [detail,label] of [
  ['Please use --trust','Workspace trust required'],['unauthorized','Check CLI login'],
  ['ETIMEDOUT','Network or account lookup failed'],['payment required','Check usage limits'],
  ['invalid option','Unsupported CLI option'],['certificate error','TLS connection failed'],
  ['unexpected','CLI exited with code 17']]){
  const reason=classify('private token '+detail,17);
  assert.equal(reason,label);assert.equal(safeReason(reason),label);
 }
 assert.equal(safeReason('private token'),'CLI failed');
});
test('account lookup reports a fixed reason, never the model list or CLI output',()=>{
 assert.equal(modelAccess({status:0,stdout:'Available models: x'}),'');
 assert.equal(modelAccess({status:0,stdout:'Unable to fetch user details'}),'Network or account lookup failed');
 assert.equal(modelAccess({status:1,stderr:'unauthorized private'}),'Check CLI login');
 assert.match(modelAccess({error:{code:'ETIMEDOUT'}}),/timed out/);
});
test('normal project work does not get the empty-folder verification trust flag',()=>{
 const src=readFileSync(new URL('agents.mjs',import.meta.url),'utf8').split('export function preflight')[0];
 assert.ok(!src.includes("'--trust'"));
});
test('private CLI error cannot escape into HQ or local verification history',async t=>{
 const {input,log}=harness(t);input.run=async()=>({error:'private token'});
 const v=verifier(input);assert.equal(await v.start('cursor',crypto.randomUUID()),'CLI failed');
 assert.ok(!JSON.stringify([log,v.last()]).includes('private token'));
});
