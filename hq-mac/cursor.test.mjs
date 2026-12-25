// Cursor as a builder: it answers with edits, HQ applies them. No Cursor CLI, network or Mac is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readEdits,applyEdits,editFormat} from './cursor.mjs';

const answer=(edits,summary='CHANGED\nDone.')=>JSON.stringify({summary,edits});
function folder(t){
 const dir=mkdtempSync(join(tmpdir(),'hq-cursor-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 mkdirSync(join(dir,'lib'));writeFileSync(join(dir,'lib/a.ts'),'one\ntwo\nthree\n');return dir;
}
test('the answer: one JSON object, CHANGED with edits or DISPUTE without',()=>{
 const edit={path:'lib/a.ts',find:'one',replace:'1'};
 assert.deepEqual(readEdits(answer([edit])),{summary:'CHANGED\nDone.',edits:[edit]});
 assert.deepEqual(readEdits('```json\n'+answer([edit])+'\n```').edits,[edit]);
 assert.equal(readEdits(answer([],'DISPUTE The task is unclear')).summary,'DISPUTE The task is unclear');
 for(const x of ['','Sure! '+answer([edit]),answer([]),answer([edit],'Done'),answer([edit],'DISPUTE no'),answer([{...edit,find:''}]),answer([{path:'a'}]),answer([{...edit,mode:'x'}]),
  answer([{path:'a',content:5}]),answer([null]),'[]','null',JSON.stringify({summary:'CHANGED',edits:[edit],run:'ls'})])assert.throws(()=>readEdits(x),undefined,x);
});
test('edits apply in order, only to allowed files, and all or nothing',t=>{
 const dir=folder(t),read=()=>readFileSync(join(dir,'lib/a.ts'),'utf8'),allowed=['lib/a.ts','lib/new/b.ts','lib/link.ts','lib/hard.ts','out/x.ts','.git/config'];
 applyEdits(dir,[{path:'lib/a.ts',find:'one',replace:'$& 1'},{path:'lib/a.ts',find:'$& 1\ntwo',replace:'2'},{path:'lib/new/b.ts',content:'new'}],allowed);
 assert.equal(read(),'2\nthree\n');assert.equal(readFileSync(join(dir,'lib/new/b.ts'),'utf8'),'new');
 const outside=mkdtempSync(join(tmpdir(),'hq-out-'));t.after(()=>rmSync(outside,{recursive:true,force:true}));
 writeFileSync(join(outside,'x.ts'),'safe');symlinkSync(join(outside,'x.ts'),join(dir,'lib/link.ts'));symlinkSync(outside,join(dir,'out'));linkSync(join(outside,'x.ts'),join(dir,'lib/hard.ts'));
 const good={path:'lib/a.ts',find:'three',replace:'3'};
 for(const wrong of [{path:'lib/other.ts',content:'x'},{path:'../x.ts',content:'x'},{path:'/etc/x',content:'x'},{path:'.git/config',content:'x'},{path:'lib/link.ts',content:'x'},{path:'lib/hard.ts',content:'x'},
  {path:'out/x.ts',content:'x'},{path:'lib/a.ts',find:'missing',replace:'x'},{path:'lib/a.ts',find:'e',replace:'x'},{path:'lib/new/b.ts',content:'x'.repeat(400001)}]){
  assert.throws(()=>applyEdits(dir,[good,wrong],allowed),undefined,wrong.path);assert.equal(read(),'2\nthree\n');
 }
 assert.equal(readFileSync(join(outside,'x.ts'),'utf8'),'safe');
 assert.throws(()=>applyEdits(dir,[good],undefined));
});
test('a build start: ask mode, sandbox, no force; the edits land in the clone; Cursor writing by itself is refused',t=>{
 const home=mkdtempSync(join(tmpdir(),'hq cursor-'));t.after(()=>rmSync(home,{recursive:true,force:true}));
 const env={HOME:home,PATH:home+':'+process.env.PATH,HQ_BRANCH:'fixture'},git=(...a)=>execFileSync('git',a,{cwd:home,env,encoding:'utf8'}).trim();
 git('init','-q','-b','fixture');git('remote','add','origin','https://github.com/Mady356/threadflo.git');
 mkdirSync(join(home,'lib'));writeFileSync(join(home,'lib/a.ts'),'one\n');git('add','lib');
 git('-c','user.name=F','-c','user.email=f@example.invalid','commit','-qm','fixture');
 writeFileSync(join(home,'cursor-agent'),`#!/usr/bin/env node
const a=process.argv.slice(2),fs=require('fs'),H=process.env.HOME;
if(a.includes('--help'))console.log('--print --mode --sandbox --output-format');
else if(a.includes('status'))console.log('Logged in');
else{const name=a.at(-1).match(/HQ-request-\\w+\\.txt/)[0];
 fs.writeFileSync(H+'/SEEN',JSON.stringify({args:a,request:fs.readFileSync(name,'utf8')}));
 if(fs.existsSync(H+'/WRITE'))fs.writeFileSync('lib/a.ts','by hand');
 console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:fs.readFileSync(H+'/ANSWER','utf8')}))}`,{mode:0o700});
 const run=(result,over={})=>{
  writeFileSync(join(home,'ANSWER'),result);
  const id=randomUUID(),brief={provider:'cursor',id,component:'module:inventory',task:'Change one',allowedFiles:['lib/a.ts'],...over};
  const r=spawnSync(process.execPath,['--input-type=module','-e',`const agents=await import(${JSON.stringify(new URL('./agents.mjs',import.meta.url).href)});agents.probe(['cursor']);
const j=agents.work(${JSON.stringify(brief)},agents.revision(),{v4:true,v3:true,timeout:60000});for(let i=0;i<400&&!['review','blocked'].includes(j.phase);i++)await new Promise(r=>setTimeout(r,25));console.log(JSON.stringify([j.phase,j.report??null,j.summary]));`],{cwd:home,env,encoding:'utf8',timeout:60000});
  assert.equal(r.status,0,r.stderr);
  const file=join(home,'Threadflo-HQ-sessions',id,'work/lib/a.ts');
  return {out:JSON.parse(r.stdout.trim().split('\n').at(-1)),text:existsSync(file)?readFileSync(file,'utf8'):null};
 };
 const good=answer([{path:'lib/a.ts',find:'one',replace:'two'}]);
 const built=run(good);
 assert.deepEqual(built.out.slice(0,2),['review','CHANGED\nDone.']);assert.equal(built.text,'two\n');
 const seen=JSON.parse(readFileSync(join(home,'SEEN'),'utf8'));
 assert.deepEqual(seen.args.slice(0,8),['--print','--mode','ask','--sandbox','enabled','--output-format','json','--']);
 assert.ok(!seen.args.some(x=>/force|yolo|approve|trust/i.test(x)));
 assert.ok(seen.request.endsWith(editFormat));
 const outside=run(answer([{path:'lib/b.ts',content:'x'}]));
 assert.equal(outside.out[0],'blocked');assert.match(outside.out[2],/edits were not applied: an edit is outside the allowed files/);assert.equal(outside.text,'one\n');
 assert.equal(run(good,{allowedFiles:undefined}).out[0],'blocked');
 writeFileSync(join(home,'WRITE'),'');
 const wrote=run(good);assert.equal(wrote.out[0],'blocked');assert.match(wrote.out[2],/Cursor changed files itself/);
});
