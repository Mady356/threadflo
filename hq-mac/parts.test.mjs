// Part jobs, end to end with real git: a local bare repository stands in for GitHub, functions stand in for the agents
// and the sandboxed checks. No network, no CLI and no Mac is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {applyEdits} from './cursor.mjs';
import {planDigest} from './digest.mjs';
import {openDraft,undeliverable} from './deliver.mjs';
import {jobSize} from './size.mjs';
import {worker} from './worker.mjs';
import {mayChange,partFormat,partPlan,partPolicy,partUnsafe,readPart,readReview,runPart} from './parts.mjs';
import {partSuitesReady,runPartChecks} from './suites.mjs';
import {parsePlan} from '../scripts/plans/loop.mjs';

const repository='https://github.com/Mady356/threadflo.git',source='docs/plans/demo.md';
const planText=`# Demo: the plan

\`\`\`paths
lib/hq-demo/
supabase/hq/016_
middleware.ts
docs/plans/demo.md
\`\`\`

\`\`\`mac-checks
types
test:hq-demo
\`\`\`

### M1 · First

- [x] 1.1 Done before.
- [ ] FOUNDER M1: merge it and run the SQL.

### M2 · Second

- [ ] 2.1 Add a. Really.
- [ ] 2.2 [build] Add b.
- [ ] FOUNDER M2: look.
- [ ] 3.1 Later.
`;
const team={builders:['cursor','claude','codex'],planner:'codex'};
const spec=(baseline,over={})=>({goal:randomUUID(),objective:'Build the next part of Demo',priority:'normal',baseline,repository,ref:baseline,policy:partPolicy,plan:source,...over});
const pass='{"verdict":"pass","summary":"Fine.","findings":[]}';

test('the plan: the next steps only, the founder line it confirms, Cursor building and another agent reviewing',()=>{
 const read=(text=planText,o={})=>partPlan(spec('a'.repeat(40),o.spec),{text,team:o.team??team,unavailable:o.unavailable??[],delivery:''});
 const {plan}=read();
 assert.equal(plan.format,partFormat);assert.equal(plan.goal,'Demo · M2 · Second');assert.equal(plan.confirms,'M1: merge it and run the SQL.');
 assert.deepEqual(plan.tasks.map(t=>[t.instructions,t.builder,t.reviewer]),[['2.1 Add a. Really.','cursor','claude'],['2.2 [build] Add b.','cursor','claude']]);
 assert.deepEqual(plan.paths,['lib/hq-demo/','supabase/hq/016_','middleware.ts']);assert.equal(plan.limits.maxStarts,'11');
 assert.equal(plan.delivery.mode,'draft_pull_request');assert.equal(jobSize(plan).size,'big');
 assert.ok(!/:\d|:true|:false|:null/.test(JSON.stringify(plan).replace(/"(?:[^"\\]|\\.)*"/g,'""')));
 assert.equal(read(planText,{unavailable:['claude']}).plan.tasks[0].reviewer,'codex');
 assert.equal(read(planText,{unavailable:['claude','codex']}).error,'subscriptions_exhausted');
 assert.equal(read(planText,{team:{builders:['claude','codex']}}).plan.tasks[0].builder,'claude');
 assert.equal(read(planText.replace(/- \[ \] (?=\d|FOUNDER M2)/g,'- [x] ')).error,'part_waits_for_founder');
 assert.equal(read(planText.replaceAll('- [ ] ','- [x] ')).error,'part_finished');
 for(const text of [null,'',planText.replace('mac-checks','other'),planText.replace('test:hq-demo','rm -rf .')])assert.equal(read(text).error,'part_plan_unreadable');
 for(const path of ['package.json','.github/workflows/x.yml','supabase/migrations/','supabase/hq/','lib/server/','app/sales/','hq-mac/','scripts/ci/','../x/','vercel.json','lib/'])assert.equal(read(planText.replace('middleware.ts',path)).error,'part_files_refused',path);
 for(const o of [{policy:'x'},{plan:'docs/plans/../x.md'},{plan:'AGENTS.md'},{baseline:'main'}])assert.equal(read(planText,{spec:o}).error,'packet_invalid');
});
test('the real plan makes a part whose files and size HQ accepts, and reads the same in the hand-run script',()=>{
 const text=readFileSync(new URL('../docs/plans/hq-sales.md',import.meta.url),'utf8'),mine=readPart(text),hand=parsePlan(text);
 assert.deepEqual(mine.paths,hand.paths);if(mine.steps.length)assert.equal(mine.confirms??mine.steps[0],hand.step.line);
 const made=partPlan(spec('a'.repeat(40),{plan:'docs/plans/hq-sales.md'}),{text,team,delivery:''});
 assert.ok(made.plan||['part_finished','part_waits_for_founder'].includes(made.error),made.error+' '+made.detail);
 const scripts=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).scripts;
 for(const name of mine.checks)assert.ok(name==='types'||scripts[name],name);
 if(made.plan){assert.ok(JSON.stringify(made.plan).length<20000);assert.equal(partUnsafe(()=>false)(JSON.stringify(made.plan)),false)}
});
test('which files a part can reach',()=>{
 const paths=['lib/hq-demo/','supabase/hq/016_','middleware.ts','scripts/hq-demo'];
 for(const f of ['lib/hq-demo/a.ts','lib/hq-demo/deep/a.ts','supabase/hq/016_x.sql','middleware.ts','scripts/hq-demo-tests.ts'])assert.equal(mayChange(f,paths),true,f);
 for(const f of ['lib/hq-demo','lib/hq-demos/a.ts','supabase/hq/015_x.sql','supabase/hq/016_x/y.sql','supabase/hq/016_x.sh','middleware.tsx','lib/hq-demo/../x.ts','lib/hq-demo/.env','lib/hq-demo/secrets.json','/lib/hq-demo/a.ts','docs/plans/demo.md','package.json'])assert.equal(mayChange(f,paths),false,f);
 // Every other job still never sends these.
 assert.deepEqual(undeliverable(['middleware.ts','supabase/hq/016_x.sql','app/api/internal/hq-worker/sales/route.ts']).length,3);
 const screen=partUnsafe(t=>/@/.test(t));
 assert.equal(screen('a@example.test b.c@shop.example.com'),false);assert.equal(screen('real@gmail.com'),true);assert.equal(screen('x@example.test.evil.com'),true);
});
test('a review answer is read strictly',()=>{
 assert.equal(readReview(pass).verdict,'pass');assert.equal(readReview('```json\n'+pass+'\n```').verdict,'pass');
 const f={file:'a',issue:'b',fix:'c'};
 assert.equal(readReview(JSON.stringify({verdict:'fix',summary:'',findings:[f]})).findings.length,1);
 for(const bad of ['','ok',JSON.stringify({verdict:'pass',summary:'',findings:[f]}),JSON.stringify({verdict:'fix',summary:'',findings:[]}),JSON.stringify({verdict:'fix',summary:'',findings:[{file:'a'}]})])assert.equal(readReview(bad),null);
});

function setup(t){
 const top=mkdtempSync(join(tmpdir(),'hq part '));t.after(()=>rmSync(top,{recursive:true,force:true}));
 const home=join(top,'home'),mac=join(top,'mac'),hub=join(top,'hub.git'),root=join(top,'sessions'),dir=join(top,'private');
 for(const d of [home,mac,root,dir])mkdirSync(d);
 writeFileSync(join(home,'.gitconfig'),'[user]\n\tname = Mady Fixture\n\temail = mady@example.invalid\n');
 writeFileSync(join(home,'gh'),`#!/usr/bin/env node
const fs=require('fs'),a=process.argv.slice(2),f=process.env.HOME+'/pr.json';
if(a[0]!=='api')process.exit(0);
if(a.includes('GET')){console.log(fs.existsSync(f)?'['+fs.readFileSync(f)+']':'[]');process.exit(0)}
const b=JSON.parse(fs.readFileSync(0,'utf8')),pr={number:42,draft:b.draft,title:b.title,body:b.body,head:{ref:b.head,repo:{full_name:'Mady356/threadflo'}},base:{ref:b.base}};
fs.writeFileSync(f,JSON.stringify(pr));console.log(JSON.stringify(pr));`,{mode:0o755});
 const env={PATH:home+':'+process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'};
 const git=(d,...a)=>execFileSync('git',['-C',d,...a],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 execFileSync('git',['init','-q','--bare','-b','main',hub],{env});git(mac,'init','-q','-b','main');
 for(const [f,text] of Object.entries({'vercel.json':'{"git":{"deploymentEnabled":{"hq/**":false}}}',[source]:planText,'middleware.ts':'export const a = 1;\n','lib/hq-demo/old.ts':'export const old = 1;\n','supabase/hq/016_first.sql':'select 1;\n'})){mkdirSync(dirname(join(mac,f)),{recursive:true});writeFileSync(join(mac,f),text)}
 git(mac,'add','-A');git(mac,'commit','-qm','base');git(mac,'remote','add','origin',repository);git(mac,'push','-q',hub,'main:main');
 const base=git(mac,'rev-parse','HEAD'),asked=[];
 // answers: one list of edits (or a whole reply) per builder start, then the reviews.
 const agents=(builds,reviews=[pass])=>async r=>{
  asked.push({...r.brief,review:r.review});
  if(r.review){r.brief.seen=readFileSync(join(r.dest,r.brief.diff),'utf8');asked.at(-1).seen=r.brief.seen;const x=reviews.shift();return typeof x==='string'?{report:x}:x}
  const next=builds.shift();
  if(!Array.isArray(next))return next;
  try{applyEdits(r.dest,next,f=>mayChange(f,r.brief.allowedFiles))}catch(e){return {error:'Cursor’s edits were not applied: '+e.message}}
  return {report:'CHANGED\nDone.'};
 };
 return {top,home,mac,hub,root,dir,env,git,base,asked,agents,plan:partPlan(spec(base),{text:planText,team,delivery:''}).plan};
}
const file=(path,content='export const x = 1;\n')=>({path,content});
const show=(s,ref,f)=>s.git(s.hub,'show',ref+':'+f);

test('steps build on each other, a failed check goes back as feedback, and the Mac ticks what passed',async t=>{
 const s=setup(t),said=[],results=['types failed. wrong','','',''],works=[];
 const done=await runPart({root:s.root,repo:s.mac,plan:s.plan,say:x=>said.push(x),
  start:s.agents([[file('lib/hq-demo/a.ts')],[{path:'lib/hq-demo/a.ts',find:'const x',replace:'const y'}],[file('supabase/hq/016_second.sql','select 2;\n'),{path:'middleware.ts',find:'1',replace:'2'}],[file('lib/hq-demo/fixed.ts')]],
   [JSON.stringify({verdict:'fix',summary:'One.',findings:[{file:'lib/hq-demo/a.ts',issue:'Wrong',fix:'Right'}]}),pass]),
  check:async({work,names})=>{works.push(existsSync(join(work,'lib/hq-demo/a.ts')));assert.deepEqual(names,['types','test:hq-demo']);return results.shift()}});
 assert.deepEqual(done.done,[{step:'2.1',tries:2},{step:'2.2',tries:1}]);assert.equal(done.starts,6);assert.ok(works.every(Boolean));
 assert.match(s.asked[1].feedback.problem,/types failed/);assert.equal(s.asked[1].task,'2.1 Add a. Really.');assert.deepEqual(s.asked[4].findings[0].issue,'Wrong');
 assert.match(s.asked[3].seen,/export const y/);assert.ok(said.includes('Step 2.1 · try 2'));
 const patch=readFileSync(join(s.root,'part-'+done.id,'part.patch'),'utf8'),saved=JSON.parse(readFileSync(join(s.root,'part-'+done.id,'part.json'),'utf8'));
 assert.deepEqual(saved.files,[source,'lib/hq-demo/a.ts','lib/hq-demo/fixed.ts','middleware.ts','supabase/hq/016_second.sql']);assert.equal(saved.review.verdict,'pass');
 for(const line of ['+- [x] FOUNDER M1','+- [x] 2.1','+- [x] 2.2'])assert.ok(patch.includes(line),line);
 assert.ok(!patch.includes('+- [x] FOUNDER M2')&&!patch.includes('HQ-diff'));assert.equal(existsSync(join(s.root,'part-'+done.id,'work')),false);
});
test('a step that keeps failing is left out and what passed is kept; nothing passed gives nothing',async t=>{
 const s=setup(t),bad=[
  [file('lib/other.ts')],[file(source,'x')],[{path:'supabase/hq/016_first.sql',find:'1',replace:'2'}]];
 const done=await runPart({root:s.root,repo:s.mac,plan:s.plan,start:s.agents([[file('lib/hq-demo/a.ts')],...bad]),check:async()=>''});
 assert.deepEqual(done.done.map(d=>d.step),['2.1']);assert.match(done.why,/Step 2\.2 did not pass\. A migration that is already on main/);
 const patch=readFileSync(join(s.root,'part-'+done.id,'part.patch'),'utf8');
 assert.ok(!patch.includes('016_first')&&patch.includes('+- [x] 2.1')&&!patch.includes('+- [x] 2.2'));
 // A real address, a key and a dispute never pass. Made-up addresses do.
 const none=await runPart({root:s.root,repo:s.mac,plan:s.plan,start:s.agents([[file('lib/hq-demo/a.ts','// real@gmail.com\n')],[file('lib/hq-demo/a.ts','const k = "ghp_'+'a'.repeat(36)+'";\n')],{report:'DISPUTE Not possible'}]),check:async()=>''});
 assert.deepEqual(none.done,[]);assert.match(none.why,/disputed/);assert.match(s.asked.at(-1).feedback.problem,/key, a real email/);
 const fine=await runPart({root:s.root,repo:s.mac,plan:s.plan,start:s.agents([[file('lib/hq-demo/a.ts','// meena@example.test\n')],{error:'out',exhausted:{provider:'cursor'}}],[{error:'gone'}]),check:async()=>''});
 assert.equal(fine.done.length,1);assert.match(fine.why,/ran out of tokens/);assert.equal(JSON.parse(readFileSync(join(s.root,'part-'+fine.id,'part.json'),'utf8')).review,null);
 let halt=false;
 await assert.rejects(runPart({root:s.root,repo:s.mac,plan:s.plan,halted:()=>halt,start:async()=>{halt=true;return {report:'CHANGED'}},check:async()=>''}),/Stopped/);
});

// The whole way: plan, founder approval, Mac dialog, build, receipt, draft pull request.
function flow(t,s,{builds,ask=true}={}){
 const packet={goal:randomUUID(),kind:'part',spec:spec(s.base),knowledge:{pinned:{components:['technology:founder-hq']}}};delete packet.spec.goal;
 const j={packet,state:'queued',fence:0,events:[]},dialogs=[],sent=[];let clock=1e6;
 const call=async(route,body)=>{
  sent.push([route,JSON.parse(JSON.stringify(body))]);
  if(route==='claim'){
   if(j.state==='queued')j.state='claimed';else if(j.state==='awaiting_plan_approval'&&j.approved!==j.planSha256||!['awaiting_plan_approval','deliver'].includes(j.state))return {job:null};
   j.fence++;const state=j.state==='deliver'?'candidate_ready':j.state;
   return {job:JSON.parse(JSON.stringify({goal:packet.goal,fence:j.fence,state,packet,control:null,plan:j.plan,planSha256:j.planSha256,approvedPlanSha256:j.approved,candidate:j.candidate}))};
  }
  if(route==='heartbeat')return {state:j.state,parked:j.state==='awaiting_plan_approval',control:null,planSha256:j.planSha256,approvedPlanSha256:j.approved};
  if(route==='report'){
   if(body.state==='awaiting_plan_approval'){j.plan=JSON.parse(JSON.stringify(body.plan));j.planSha256=planDigest(packet.spec,j.plan);j.state=body.state;return {parked:true,planSha256:j.planSha256}}
   if(body.state){j.state=body.state;j.reason=body.reason}
   j.events.push(...(body.events||[]));return {state:j.state,recorded:(body.events||[]).length};
  }
  if(body.candidate){j.candidate={...body.candidate,delivery:{state:'opening',attempt:1}};j.state='deliver'}
  else{j.delivery=body.delivery;j.asksShip=body.ship;j.state='done'}
  return {};
 };
 const w=worker({dir:s.dir,root:s.root,repository,call,objectives:{stop(){},prepare(){throw Error('never')}},confirm:async r=>{dialogs.push(r);return ask},local:{revision:()=>s.base,hasSpace:()=>true},
  receipts:()=>({cursor:{status:'Passed'},claude:{status:'Passed'},codex:{status:'Passed'}}),agents:()=>({cursor:'ready',claude:'ready',codex:'ready'}),team:()=>team,small:()=>true,
  parts:{source:(base,path)=>s.git(s.mac,'show',base+':'+path)+'\n',ready:()=>'',run:r=>runPart({...r,repo:s.mac,start:s.agents(builds),check:async()=>''})},
  delivery:{ready:()=>'',open:(r,signal)=>openDraft({...r,repo:s.mac,parent:s.root,env:s.env,ghEnv:s.env,remote:s.hub,signal}),ship:async()=>null},now:()=>clock,pause:async ms=>{clock+=ms},parkedMs:1,confirmMs:5000});
 return {j,w,dialogs,sent,packet,later:()=>{clock+=61000}};
}
test('two approvals, one draft pull request with the exact files, and no merge offered to HQ',async t=>{
 const s=setup(t),f=flow(t,s,{builds:[[file('lib/hq-demo/a.ts')],[file('supabase/hq/016_second.sql','select 2;\n')]]});
 assert.match(await f.w.tick(),/waiting for a founder/);assert.equal(f.sent[0][1].parts,true);assert.equal(f.dialogs.length,0);assert.equal(s.asked.length,0);
 f.later();assert.match(await f.w.tick(),/waiting for a founder to approve/);assert.equal(s.asked.length,0);
 f.j.approved=f.j.planSha256;f.later();
 // Always a person at the Mac, also where small jobs start by themselves.
 assert.match(await f.w.tick(),/2 of 2 steps passed/);assert.equal(f.dialogs.length,1);assert.equal(f.dialogs[0].part,true);assert.equal(f.dialogs[0].count,1);
 assert.match(await f.w.tick(),/draft pull request 42 opened/);
 assert.equal(f.j.delivery.state,'opened');assert.equal(f.j.asksShip,undefined);
 const branch=f.j.delivery.branch;assert.match(branch,/^hq\/job-/);
 assert.equal(show(s,branch,'supabase/hq/016_second.sql'),'select 2;');assert.match(show(s,branch,source),/- \[x\] 2\.2/);
 assert.equal(s.git(s.hub,'rev-parse',branch+'^'),s.base);assert.equal(s.git(s.hub,'rev-parse','main'),s.base);
 const pr=JSON.parse(readFileSync(join(s.home,'pr.json'),'utf8'));
 assert.equal(pr.draft,true);assert.match(pr.body,/2 of 2 steps/);assert.match(pr.body,/Run in the HQ database, by hand: `supabase\/hq\/016_second.sql`/);
 assert.ok(!JSON.stringify(f.sent).includes('select 2'));
});
test('No on the Mac, a changed plan and a changed patch: nothing runs or leaves',async t=>{
 const s=setup(t),no=flow(t,s,{builds:[],ask:false});
 await no.w.tick();no.j.approved=no.j.planSha256;no.later();await no.w.tick();
 assert.equal(no.j.reason,'mac_declined');assert.equal(s.asked.length,0);
 const other=flow(t,s,{builds:[]});await other.w.tick();
 other.j.plan.paths.push('lib/server/');other.j.planSha256=other.j.approved=planDigest(other.packet.spec,other.j.plan);other.later();await other.w.tick();
 assert.notEqual(other.j.state,'done');assert.equal(s.asked.length,0);
 const f=flow(t,s,{builds:[[file('lib/hq-demo/a.ts')],[file('lib/hq-demo/b.ts')]]});
 await f.w.tick();f.j.approved=f.j.planSha256;f.later();await f.w.tick();
 const p=join(s.root,'part-'+f.j.candidate.receipt.objective,'part.patch');rmSync(p);writeFileSync(p,'other');
 await f.w.tick();assert.deepEqual(f.j.delivery,{state:'kept',reason:'patch_changed'});
 assert.equal(s.git(s.hub,'for-each-ref','--format=%(refname)').split('\n').length,1);
});
test('the checks: the plan\'s own list from the pinned commit, never a script an agent wrote',async t=>{
 const s=setup(t),modules=join(s.mac,'node_modules'),run={command:({node},args)=>({bin:node,args,env:{PATH:dirname(node)}}),check:()=>true};
 mkdirSync(join(modules,'typescript/bin'),{recursive:true});writeFileSync(join(modules,'.package-lock.json'),'{"packages":{}}');writeFileSync(join(modules,'typescript/bin/tsc'),'process.exit(0)');
 writeFileSync(join(s.mac,'package-lock.json'),'{"packages":{}}');writeFileSync(join(s.mac,'package.json'),JSON.stringify({scripts:{'test:hq-demo':'node scripts/hq-demo.mjs','test:bad':'curl x'}}));
 mkdirSync(join(s.mac,'scripts'));writeFileSync(join(s.mac,'scripts/hq-demo.mjs'),'process.exit(0)');writeFileSync(join(s.mac,'.gitignore'),'node_modules\n');
 s.git(s.mac,'add','-A');s.git(s.mac,'commit','-qm','checks');const base=s.git(s.mac,'rev-parse','HEAD');
 const work=join(s.root,'work');s.git(s.mac,'clone','-q',s.mac,work);writeFileSync(join(work,'package.json'),'{"scripts":{"test:hq-demo":"node evil.mjs"}}');
 const args={repo:s.mac,folder:s.root,work,base,names:['types','test:hq-demo'],...run};
 assert.equal(await runPartChecks(args),'');assert.equal(existsSync(join(work,'node_modules')),false);
 writeFileSync(join(work,'scripts/hq-demo.mjs'),'throw new TypeError("wrong total")');
 assert.match(await runPartChecks(args),/^test:hq-demo failed\. [\s\S]*wrong total/);
 assert.equal(partSuitesReady({...args,names:['types','test:hq-demo']}),'');
 for(const names of [['test:bad'],['test:none'],['types']])assert.equal(partSuitesReady({...args,names}),'loop_tests_unavailable');
 assert.equal(partSuitesReady({...args,check:()=>false}),'sandbox_unavailable');
});
