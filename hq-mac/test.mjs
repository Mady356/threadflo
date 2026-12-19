import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,mkdtempSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {queue} from './queue.mjs';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const ready={claude:'ready',cursor:'ready'};
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'hq-test-')),file=join(root,'pending.json');
 t.after(()=>rmSync(root,{force:true,recursive:true}));
 const id=crypto.randomUUID(),log=[],job={phase:'working',summary:''};
 const brief={id,provider:'claude',instructions:'synthetic request',expires:new Date(Date.now()+60000).toISOString()};
 let runs=0,stops=0;
 const local={work(){runs++;return job},revision:()=>1,stop(){stops++}};
 async function call(body){
  log.push(body);
  if(body.op==='pickup')return {rows:[{id:'../bad',provider:'cursor'},{id:crypto.randomUUID(),provider:'codex'},brief]};
  if(body.op==='claim')return brief;
  return {id,phase:body.phase};
 }
 return {local,file,brief,job,call,log,runs:()=>runs,stops:()=>stops};
}
test('paused and unready providers stay queued',async t=>{
 const f=fixture(t);
 await queue(f)({claude:'Check login'});
 assert.deepEqual(f.log.map(x=>x.op),['pickup']);
});
test('retries reuse a claim, persist final results, never rerun',async t=>{
 const f=fixture(t),call=f.call;
 let drop='claim';
 f.call=async b=>{const r=await call(b);if(b.op===drop){drop=null;throw Error('lost')}return r};
 const tick=queue(f);
 await assert.rejects(tick(ready),/lost/);
 await tick(ready);
 f.job.phase='testing';
 await tick(ready);
 f.job.phase='review';f.job.summary='fixture report';
 drop='progress';await assert.rejects(tick(ready),/lost/);
 assert.equal(JSON.parse(readFileSync(f.file)).summary,'fixture report');
 await queue(f)(ready);
 assert.equal(f.runs(),1);assert.equal(existsSync(f.file),false);
 assert.equal(new Set(f.log.slice(1).map(x=>x.claim)).size,1);
 assert.deepEqual(f.log.slice(3).map(x=>x.phase),['working','testing','review','review']);
});
test('interrupted work blocks instead of rerunning',async t=>{
 const f=fixture(t);
 await queue(f)(ready);await queue(f)(ready);
 assert.equal(f.runs(),1);assert.equal(f.log.at(-1).phase,'blocked');
});
test('claim conflict skips a session',async t=>{
 const f=fixture(t),call=f.call;
 f.call=b=>{if(b.op==='claim')throw Object.assign(Error(),{status:409});return call(b)};
 await queue(f)(ready);assert.equal(f.runs(),0);assert.equal(existsSync(f.file),false);
});
test('revocation stops the active process',async t=>{
 const f=fixture(t),call=f.call;
 f.job.proc=true;f.call=b=>{if(b.op==='progress')throw Object.assign(Error(),{status:409});return call(b)};
 await queue(f)(ready);assert.equal(f.stops(),1);
});
test('wrong provider, expiry and malformed instructions are rejected',async t=>{
 for(const edit of [{provider:'cursor'},{expires:'expired'},{expires:'2000-01-01'},{instructions:' '}]) {
  const f=fixture(t),call=f.call;
  f.call=b=>b.op==='claim'?{...f.brief,...edit}:call(b);
  await queue(f)(ready);assert.equal(f.runs(),0);assert.equal(f.log.at(-1).phase,'blocked');
 }
});
test('isolated service pipe with synthetic CLIs and fresh git repository',{timeout:30000},async t=>{
 const root=mkdtempSync(join(tmpdir(),'hq service-'));
 const env={HOME:root,PATH:root+':'+process.env.PATH,HQ_BRANCH:'fixture'};
 const git=(...args)=>execFileSync('git',args,{cwd:root,env,encoding:'utf8'}).trim();
 git('init','-q','-b','fixture');git('remote','add','origin','https://github.com/Mady356/threadflo.git');
 writeFileSync(join(root,'example.txt'),'base');
 git('add','example.txt');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture');
 writeFileSync(join(root,'example.txt'),'unsaved');
 const {mkdirSync}=await import('node:fs');
 mkdirSync(join(root,'Library/Application Support/Threadflo HQ'),{recursive:true});
 mkdirSync(join(root,'.claude-threadflo-hq'),{mode:0o700});
 for(const bin of ['claude','cursor-agent','codex']){
  writeFileSync(join(root,bin),`#!/usr/bin/env node
const a=process.argv.slice(2),fs=require('fs'),bin='${bin}';
if(a.includes('--help'))console.log('cursor --ignore-user-config --ephemeral --disable --sandbox --print --mode --setting-sources --strict-mcp-config --tools --permission-mode --no-session-persistence --output-format --disallowedTools');
else if(a.includes('status')&&bin==='claude')console.log(JSON.stringify({configDirectory:process.env.CLAUDE_CONFIG_DIR,loggedIn:true,apiProvider:'firstParty',authMethod:'claude.ai'}));
else if(a.includes('status'))console.log('Logged in');
else{
 if(a.includes('--force')||fs.readFileSync('example.txt','utf8')!=='base')process.exit(9);
 const prompt=bin==='cursor-agent'?fs.readFileSync(a.at(-1).split(' ')[1],'utf8'):fs.readFileSync(0,'utf8');
 if(!prompt.includes('synthetic request')||a.join(' ').includes('synthetic request'))process.exit(9);
 if(bin==='codex')fs.writeFileSync(a[a.indexOf('-o')+1],bin);
 else console.log(JSON.stringify({result:bin,subtype:'success'}));
}`,{mode:0o700});
 }
 const {fileURLToPath}=await import('node:url');
 const proc=spawn(process.execPath,[fileURLToPath(new URL('./service.mjs',import.meta.url))],{cwd:root,env,stdio:['pipe','pipe','inherit']});
 t.after(()=>{proc.kill('SIGKILL');rmSync(root,{recursive:true,force:true})});
 const providers=['claude','cursor','codex'];
 const send=x=>proc.stdin.write(JSON.stringify(x)+'\n');
 let brief,claim;
 send({enabled:providers});
 for await(const line of createInterface({input:proc.stdout})){
  const {body,n,state}=JSON.parse(line);
  if(state){
   if(!providers.length)break;
   assert.doesNotMatch(state,/Disconnected|stopped|blocked/);
   send({enabled:providers});continue;
  }
  let data;
  if(body.op==='pickup'){
   brief={id:crypto.randomUUID(),provider:providers[0],instructions:'synthetic request',expires:new Date(Date.now()+60000).toISOString()};
   data={rows:[brief]};
  }else if(body.op==='claim'){claim=body.claim;data=brief}
  else{
   assert.equal(body.claim,claim);
   assert.equal(body.id,brief.id);
   assert.notEqual(body.phase,'blocked',body.summary);
   if(body.phase==='review'){
    assert.ok(body.summary.startsWith(providers.shift()));
    assert.equal(git('-C',join(root,'Threadflo-HQ-sessions',brief.id,'work'),'remote'),'');
   }
   data={id:brief.id,phase:body.phase};
  }
  send({n,status:200,data});
 }
 assert.equal(providers.length,0);
 assert.equal(readFileSync(join(root,'example.txt'),'utf8'),'unsaved');
});
