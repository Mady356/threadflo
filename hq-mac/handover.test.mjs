// When an open model cannot finish a task: the backup the approved plan names takes over (cycle.mjs, batch.mjs).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {batch} from './batch.mjs';
import {parse} from './handoff.mjs';
import {pullRequestText} from './deliver.mjs';
import {startsFor} from './local.mjs';

const work=['HQ V4: batch','Goal: Double each input independently.','Files: math.mjs','Checks: static','---','Files: more.mjs','Checks: static'].join('\n');
const routed=[{builder:'cloud',backup:'claude',reviewer:'codex'},{builder:'claude',reviewer:'codex'}];
const code=n=>'export function twice(x){return x*'+n+'}\n';
function setup(t,{routing=routed,limit=2,seeds,text=work}={}){
 const root=mkdtempSync(join(tmpdir(),'hq handover ')),repo=join(root,'main');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(repo);
 const git=(...args)=>execFileSync('git',args,{cwd:repo,env:{PATH:process.env.PATH,HOME:root},encoding:'utf8'}).trim();
 git('init','-q','-b','main');writeFileSync(join(repo,'base.txt'),'base');
 git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','synthetic');
 const brief={id:randomUUID(),component:'technology:agents',provider:'claude',instructions:text,expires:new Date(Date.now()+3600000).toISOString()};
 const plan=parse(brief),base=git('rev-parse','HEAD'),names=['claude','codex','cloud'],agents=[];
 plan.routing=routing.slice(0,plan.tasks.length);
 const policy={v3:{token:randomUUID(),batch:true,tasks:plan.tasks.length,limit,cursor:false},enabled:names,receipts:Object.fromEntries(names.map(n=>[n,{status:'Passed'}]))};
 const options={root,repo,brief,plan,base,seeds,routed:!!seeds,stop:j=>{j.stopped=true},policy:()=>policy,revision:()=>base,preflight:()=>({base,cli:'fake'}),
  launch(b,v,step){const a={phase:'working',b,step};agents.push(a);return a}};
 return {root,dir:join(root,brief.id),policy,agents,options,make:()=>batch(options)};
}
const wrote=(a,text,report='CHANGED\nDone.')=>{if(text!==null)writeFileSync(join(a.step.dest,a.b.allowedFiles[0]),text);a.report=report;a.phase='review'};
const said=(a,verdict='pass',issue='wrong')=>{a.report=JSON.stringify({sha256:a.b.sha256,verdict,summary:'Reviewed',findings:verdict==='fix'?[{file:a.b.allowedFiles?.[0]||'math.mjs',line:1,issue,fix:'double it'}]:[]});a.phase='review'};
// Plays every start until the batch ends. play(agent, how many starts its task had, isReview) answers one.
function drive(j,f,play){
 const seen=new Set(),order=[];
 for(let i=0;i<80&&j.ready;i++){
  j.advance();
  for(const a of f.agents)if(!seen.has(a)){seen.add(a);order.push(a.b.provider+(a.step.review?' reviews':' builds'));play(a,order.length,a.step.review)}
 }
 return order;
}
const one=work.split('\n---\n')[0];

test('review keeps failing: after its one correction the backup starts from the original files, and the same reviewer reads it',t=>{
 const f=setup(t,{text:one}),j=f.make();
 let builds=0,fresh;
 const order=drive(j,f,(a,_,review)=>{
  if(review)return said(a,a.b.sha256&&builds<3?'fix':'pass','issue '+builds);
  builds++;
  if(a.b.provider==='claude')fresh={there:existsSync(join(a.step.dest,'math.mjs')),feedback:a.b.feedback};
  wrote(a,code(builds+2));
 });
 assert.deepEqual(order,['cloud builds','codex reviews','cloud builds','codex reviews','claude builds','codex reviews']);
 // The open model's draft and the findings about it are not handed on.
 assert.deepEqual(fresh,{there:false,feedback:undefined});
 assert.equal(j.phase,'review');
 const s=j.checkpoint.children[0].snapshot,last=s.rounds.at(-1);
 assert.deepEqual(s.handover,{round:2,why:'its work did not pass review'});
 // Whoever wrote the accepted patch is named in it: receipts, usage and the pull request read this.
 assert.deepEqual(s.rounds.map(r=>JSON.parse(readFileSync(join(f.dir,'task-1','round-'+r.number,'draft.json'),'utf8')).builder),['cloud','cloud','claude']);
 assert.equal(last.verdict,'pass');
 assert.match(j.summary,/Task 1 · cloud, then claude → codex · review/);assert.match(j.summary,/claude took over: its work did not pass review/);
});

test('the backup gets one correction of its own draft, then the task stops; nothing goes back or further',t=>{
 const f=setup(t,{text:one}),j=f.make();
 let n=0,feedback=0;
 const order=drive(j,f,(a,_,review)=>{if(review)return said(a,'fix','issue '+n);n++;if(a.b.feedback)feedback++;wrote(a,code(n+2))});
 assert.deepEqual(order.filter(x=>x.endsWith('builds')),['cloud builds','cloud builds','claude builds','claude builds']);
 assert.equal(feedback,2);assert.equal(j.phase,'blocked');
 assert.equal(order.length,startsFor(routed[0],2));assert.equal(j.checkpoint.max,8);
 assert.match(j.summary,/Correction limit reached/);
});

test('no answer, a refused answer, a dispute or a repeated mistake also hand over, once',t=>{
 for(const [name,fail,why] of [
  ['failed process',a=>{a.phase='blocked';a.summary='Free-tier limit'},'it returned no result'],
  ['empty',a=>wrote(a,null),'its answer was refused'],
  ['prose',a=>wrote(a,code(3),'I would suggest changing it.'),'its answer was refused'],
  ['out of scope',a=>{writeFileSync(join(a.step.dest,'other.mjs'),'1');wrote(a,code(3))},'its answer was refused'],
  ['dispute',a=>wrote(a,null,'DISPUTE cannot do it'),'it disputed the task']]){
  const f=setup(t,{text:one}),j=f.make();
  const order=drive(j,f,(a,_,review)=>review?said(a):a.b.provider==='cloud'?fail(a):wrote(a,code(2)));
  assert.deepEqual(order,['cloud builds','claude builds','codex reviews'],name);
  assert.equal(j.phase,'review',name+' '+j.summary);assert.equal(j.checkpoint.children[0].snapshot.handover.why,why,name);
  // What it left is set aside without its clone. The accepted patch is the round every reader looks for.
  const files=readdirSync(join(f.dir,'task-1'));
  assert.ok(files.includes('round-0')&&files.includes('round-0-cloud'),name);assert.ok(!existsSync(join(f.dir,'task-1','round-0-cloud','work')),name);
 }
 const f=setup(t,{text:one}),j=f.make();let n=0;
 drive(j,f,(a,_,review)=>review?said(a,a.b.sha256&&n<3?'fix':'pass','same'):wrote(a,code(++n+2)));
 assert.equal(j.phase,'review');
 // The backup failing the same way ends the task: it has no backup of its own.
 const g=setup(t,{text:one}),k=g.make();
 assert.deepEqual(drive(k,g,(a,_,review)=>review?said(a):wrote(a,null,'DISPUTE no')),['cloud builds','claude builds']);
 assert.equal(k.phase,'blocked');
});

test('a reviewer asking for a founder, a stop, no backup, or no corrections allowed never hands over',t=>{
 const f=setup(t,{text:one}),j=f.make();
 assert.deepEqual(drive(j,f,(a,_,review)=>review?said(a,'escalate'):wrote(a,code(3))),['cloud builds','codex reviews']);
 assert.equal(j.phase,'blocked');assert.match(j.summary,/requested a decision/);
 // Stopped while the open model works: its process ends as failed, and nobody else starts.
 const g=setup(t,{text:one}),k=g.make();
 k.advance();g.policy.v3=null;g.agents[0].phase='blocked';k.advance();
 assert.equal(g.agents.length,1);assert.equal(k.phase,'blocked');
 for(const o of [{routing:[{builder:'cloud',reviewer:'codex'}]},{limit:0}]){
  const h=setup(t,{text:one,...o}),l=h.make();
  assert.ok(drive(l,h,(a,_,review)=>review?said(a,'fix','x'+h.agents.length):wrote(a,code(h.agents.length+2))).every(x=>!x.startsWith('claude')));
  assert.equal(l.phase,'blocked');
 }
 // The reviewer can never be the backup, and a backup must be verified on this Mac.
 assert.throws(()=>setup(t,{text:one,routing:[{builder:'cloud',backup:'codex',reviewer:'codex'}]}).make(),/backup/);
 assert.throws(()=>setup(t,{text:one,routing:[{builder:'cloud',backup:'gemini',reviewer:'codex'}]}).make(),/backup/);
});

test('beside another task: the backup waits for its own account, and the other task is untouched',t=>{
 const f=setup(t),j=f.make(),busy=[];
 const order=drive(j,f,(a,_,review)=>{busy.push(f.agents.filter(x=>x.phase==='working').map(x=>x.b.provider));review?said(a):a.b.provider==='cloud'?a.phase='blocked':wrote(a,code(2))});
 assert.equal(j.phase,'review',j.summary);
 assert.ok(busy.every(list=>new Set(list).size===list.length));
 assert.equal(order.filter(x=>x==='claude builds').length,2);
 assert.deepEqual(j.checkpoint.children.map(c=>!!c.snapshot.handover),[true,false]);
});

test('a later round of a loop keeps the agent that took over',t=>{
 const f=setup(t,{text:one}),j=f.make();
 drive(j,f,(a,_,review)=>review?said(a):a.b.provider==='cloud'?a.phase='blocked':wrote(a,code(3)));
 const source=join(f.dir,'task-1','round-0'),m=JSON.parse(readFileSync(join(source,'draft.json'),'utf8'));
 const answer={sha256:m.sha256,verdict:'fix',summary:'A test failed.',findings:[{file:'math.mjs',line:1,issue:'fails',fix:'fix it'}]};
 f.options.brief={...f.options.brief,id:randomUUID()};f.options.seeds=[{m,source,answer}];f.options.routed=true;f.agents.length=0;
 const k=f.make();
 assert.deepEqual(drive(k,f,(a,_,review)=>{if(!review)assert.ok(a.b.feedback);review?said(a):wrote(a,code(2))}),['claude builds','codex reviews']);
 assert.equal(k.phase,'review',k.summary);
});

test('the pull request says who tried first',()=>{
 const plan={tasks:[{component:'module:map',files:['a.ts'],checks:'static',builder:'cloud',backup:'claude',reviewer:'codex',instructions:'Reword.'}],goal:'Reword'};
 const body=builder=>pullRequestText({goal:randomUUID(),title:'x',plan,patches:[{files:['a.ts'],builder,reviewer:'codex',round:0}],tests:{cases:0,staticOnly:1},screen:x=>x}).body;
 assert.match(body('claude'),/Built by Claude Code, reviewed by Codex\. An open model in the cloud tried first and could not finish it/);
 assert.match(body('cloud'),/Built by an open model in the cloud, reviewed by Codex\n/);
});
