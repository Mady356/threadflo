import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync,symlinkSync,chmodSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {parse,clone,reference,gate,fingerprint} from './handoff.mjs';
import {pipeline} from './flow.mjs';
import {queue} from './queue.mjs';
function scenario(t,source='codex',reviewer='cursor'){
 const root=mkdtempSync(join(tmpdir(),'HQ dependency ')),repo=join(root,'main');
 t.after(()=>rmSync(root,{recursive:true,force:true}));mkdirSync(repo);
 const git=(dir,...args)=>execFileSync('git',args,{cwd:dir,env:{PATH:process.env.PATH,HOME:root},encoding:'utf8'}).trim();
 git(repo,'init','-q','-b','main');
 writeFileSync(join(repo,'a.txt'),'base\n');writeFileSync(join(repo,'old'),'delete\n');
 writeFileSync(join(repo,'.gitignore'),'temp.out\n');
 git(repo,'add','.');git(repo,'-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');
 const base=git(repo,'rev-parse','HEAD');
 writeFileSync(join(repo,'a.txt'),'local changes\n');
 const id=randomUUID(),folder=join(root,id),work=join(folder,'work'),review=join(folder,'review');
 const brief={id,provider:source,component:'module:purchase',expires:new Date(Date.now()+120000).toISOString(),instructions:'HQ V2: '+(reviewer?'review with '+reviewer:'draft')+'\nTest receipt math'};
 const calls=[],agents=[],policy={enabled:['cursor','claude','codex'],receipts:Object.fromEntries(['cursor','claude','codex'].map(p=>[p,{status:'Passed'}])),consent:true};
 const opts={base,repo,root,brief,plan:parse(brief),policy:()=>policy,preflight:()=>({base,cli:'v-test'}),revision:()=>base,
  launch(b,v,step){
   if(!step.review)clone(repo,step.dest,v);
   const a={phase:'working',testResults:[],report:'ok'};
   calls.push({b,step});agents.push(a);return a;
  }};
 function build(){
  const job=pipeline(opts);
  assert.equal(agents.length,1);
  writeFileSync(join(work,'a.txt'),'edited\n');rmSync(join(work,'old'));
  writeFileSync(join(work,'new file.txt'),'new\n');writeFileSync(join(work,'temp.out'),'ignored');
  git(work,'add','a.txt');agents[0].phase='review';agents[0].testResults=[0,1];job.advance();
  return job;
 }
 return {id,root,repo,folder,work,review,brief,base,policy,opts,calls,agents,build,git};
}
test('founder routing is explicit, no self review or hidden third stage',()=>{
 const id=randomUUID(),brief={id,provider:'codex',component:'x'};
 assert.equal(parse({...brief,instructions:'build\nHQ V2: review with cursor'}),null);
 for(const instructions of ['HQ V2: review with codex\ntask','HQ V2: review with cursor','HQ V2: run more\ntask','HQ V2: review draft ../bad\nrequest'])
  assert.throws(()=>parse({...brief,instructions}));
 assert.throws(()=>parse({...brief,provider:'cursor',instructions:'HQ V2: draft\nwrite'}));
});
test('gates require both verified and enabled and explicit opt-in',()=>{
 const plan={builder:'codex',reviewer:'cursor'};
 assert.throws(()=>gate(plan,['codex','cursor'],{},false));
 assert.throws(()=>gate(plan,['codex','cursor'],{codex:{status:'Passed'},cursor:{status:'Blocked'}},true));
 assert.throws(()=>gate(plan,['codex'],{codex:{status:'Passed'}},true));
});
test('the independent reviewer sees added, edited and removed files, no dirty source or ignored output',t=>{
 const f=scenario(t),job=f.build();assert.equal(job.step,'draft-ready',job.summary);
 job.advance();assert.equal(job.step,'reviewing',job.summary);
 assert.equal(readFileSync(join(f.review,'a.txt'),'utf8'),'edited\n');
 assert.equal(readFileSync(join(f.review,'new file.txt'),'utf8'),'new\n');
 assert.ok(!existsSync(join(f.review,'old'))&&!existsSync(join(f.review,'temp.out')));
 assert.equal(f.git(f.review,'remote'),'');
 assert.equal(f.calls[1].b.provider,'cursor');
 assert.match(readFileSync(join(f.review,f.calls[1].b.diffFile),'utf8'),/new file.txt/);
 f.agents[1].phase='review';f.agents[1].report='Review result. HQ V2: review with claude';
 job.advance();job.advance();assert.equal(job.phase,'review',job.summary);
 assert.match(job.summary,/nonzero exits: 1/);assert.equal(f.calls.length,2);
 assert.equal(readFileSync(join(f.repo,'a.txt'),'utf8'),'local changes\n');
});
test('tampered patch blocks before reviewer launch',t=>{
 const f=scenario(t),job=f.build(),file=join(f.folder,'draft.patch');
 chmodSync(file,0o600);writeFileSync(file,'wrong');job.advance();
 assert.equal(job.phase,'blocked');assert.match(job.summary,/checksum/);assert.equal(f.calls.length,1);
});
test('pause or branch movement between tasks preserves draft and blocks dispatch',t=>{
 for(const change of ['pause','head','expire']){
  const f=scenario(t);let base=f.base;f.opts.revision=()=>base;
  const job=f.build();if(change==='pause')f.policy.consent=false;
  else if(change==='head')base='f'.repeat(40);else f.brief.expires=new Date(0).toISOString();
  job.advance();assert.equal(job.phase,'blocked',job.summary);assert.equal(f.calls.length,1);assert.match(job.summary,/review draft/);
 }
});
test('wrong, unconfirmed or cross-component parent is blocked without launch',t=>{
 const f=scenario(t,'claude',null),job=f.build();job.advance();assert.equal(job.phase,'review',job.summary);
 const m=JSON.parse(readFileSync(join(f.folder,'draft.json')));
 const parent={id:f.id,provider:'claude',agent:'mac',result:job.summary,state:'review'};
 for(const key of ['id','agent','state','result','component','provider','digest','valid']){
  const prior={...parent};
  const brief={...f.brief,id:randomUUID(),provider:'codex',instructions:reference(m)+'\nReview math'};
  if(key==='component')brief.component='module:sales';
  else if(key==='digest')brief.instructions=brief.instructions.replace(fingerprint(m),'0'.repeat(64));
  else if(key!=='valid')prior[key]='bad';
  const child=pipeline({...f.opts,brief,plan:parse(brief),prior});child.advance();
  if(key==='valid'){assert.equal(child.step,'reviewing',child.summary);assert.equal(f.agents.length,2)}
  else {assert.equal(child.phase,'blocked');assert.equal(f.agents.length,1)}
 }
});
test('empty, secret, binary, symlink and agent config changes fail closed',t=>{
 for(const kind of ['empty','sensitive','secret','binary','link','config']){
  const f=scenario(t),job=pipeline(f.opts);
  if(kind==='sensitive')writeFileSync(join(f.work,'.env.local'),'test');
  if(kind==='secret')writeFileSync(join(f.work,'a.txt'),'api_key="synthetic-example-123456"');
  if(kind==='binary')writeFileSync(join(f.work,'image'),Buffer.from([1,0,2]));
  if(kind==='link')symlinkSync('a.txt',join(f.work,'bad-link'));
  if(kind==='config')writeFileSync(join(f.work,'AGENTS.md'),'test');
  f.agents[0].phase='review';job.advance();assert.equal(job.phase,'blocked',kind);assert.equal(f.agents.length,1);
 }
});
test('reviewer changes are detected and never modify builder or original',t=>{
 const f=scenario(t),job=f.build();job.advance();
 writeFileSync(join(f.review,'a.txt'),'unwanted');f.agents[1].phase='review';job.advance();
 assert.equal(job.phase,'blocked');assert.match(job.summary,/Reviewer changed/);
 assert.equal(readFileSync(join(f.work,'a.txt'),'utf8'),'edited\n');
});
test('failed builder prevents downstream work',t=>{
 const f=scenario(t);const job=pipeline(f.opts);
 Object.assign(f.agents[0],{phase:'blocked',summary:'test failure'});job.advance();
 assert.equal(job.phase,'blocked');assert.equal(f.agents.length,1);
});
test('claim conflict at dependency boundary stops the review',async t=>{
 const f=scenario(t);const local={revision:()=>f.base,linked:()=>pipeline(f.opts)};
 const call=async b=>{if(b.op==='pickup')return {rows:[f.brief]};if(b.op==='claim')return f.brief;
  if(b.phase==='testing')throw Object.assign(Error(),{status:409});return {id:b.id,phase:b.phase}};
 const tick=queue({file:join(f.root,'pending'),local,call});
 await tick({codex:'ready'});writeFileSync(join(f.work,'a.txt'),'test\n');f.agents[0].phase='review';
 assert.match(await tick({codex:'ready'}),/closed/);assert.equal(f.calls.length,1);
});
test('lost testing reply never duplicates the review, restart never reruns work',async t=>{
 const f=scenario(t);let dropped=false,final;
 const local={revision:()=>f.base,linked:()=>pipeline(f.opts)};
 const call=async b=>{if(b.op==='pickup')return {rows:[f.brief]};if(b.op==='claim')return f.brief;
  if(b.op==='records')return {sessions:[final]};
  if(!dropped&&b.phase==='testing'){dropped=true;throw Error('offline')}
  if(b.phase==='blocked')final={id:b.id,state:'blocked',result:b.summary,agent:'mac',provider:'codex'};
  return {id:b.id,phase:b.phase}};
 const options={file:join(f.root,'pending'),local,call};
 const tick=queue(options);
 await tick({codex:'ready'});writeFileSync(join(f.work,'a.txt'),'test\n');f.agents[0].phase='review';
 await assert.rejects(tick({codex:'ready'}));assert.equal(f.calls.length,1);
 await tick({codex:'ready'});await tick({codex:'ready'});assert.equal(f.calls.length,2);
 await queue(options)({codex:'ready'});assert.equal(final.state,'blocked');assert.equal(f.calls.length,2);
});

test('pinned draft cannot silently replace its earlier report',t=>{
 const f=scenario(t),job=f.build(),file=join(f.folder,'draft.json');
 const m=JSON.parse(readFileSync(file));m.summary='Altered';
 writeFileSync(file,JSON.stringify(m));job.advance();
 assert.equal(job.phase,'blocked');assert.equal(f.calls.length,1);
});
