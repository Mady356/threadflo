// Real git against a local bare repository standing in for GitHub, and a stand-in gh on PATH.
// Nothing here reaches the network: the push address is replaced, the origin address is still checked.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {branchFor,deliveryPlan,deliveryReady,openDraft,opensPullRequest,plannedReady,protectedBaseline,pullRequestText,quiet,undeliverable} from './deliver.mjs';
import {planDigest,sha256} from './digest.mjs';
import {packetPlan,receipt,screened,worker} from './worker.mjs';
import {privateText} from './sync.mjs';

const repository='https://github.com/Mady356/threadflo.git';
const unsafe=text=>privateText(text)||/\/tmp\/|\/home\//.test(text);
const fakeGh=`#!/usr/bin/env node
const fs=require('fs'),a=process.argv.slice(2),file=process.env.HOME+'/gh.json';
const s=JSON.parse(fs.readFileSync(file,'utf8')),save=()=>fs.writeFileSync(file,JSON.stringify(s));
s.calls.push(a);save();
if(a[0]==='--version'){console.log('gh 2.0.0');process.exit(0)}
if(a[0]==='auth')process.exit(s.signedOut?1:0);
if(a[0]!=='api')process.exit(9);
const method=a[a.indexOf('--method')+1],path=a.find(x=>x.startsWith('repos/'));
if(s.offline)process.exit(1);
if(method==='GET'){const head=decodeURIComponent(path.match(/head=([^&]+)/)[1]).split(':')[1];
 console.log(JSON.stringify(s.prs.filter(p=>p.head.ref===head)));process.exit(0)}
if(method==='POST'){const b=JSON.parse(fs.readFileSync(0,'utf8'));
 if(s.refuse){console.log(JSON.stringify({message:s.refuse}));console.error('gh: Validation Failed (HTTP 422)');process.exit(1)}
 const pr={number:s.next++,draft:b.draft,title:b.title,body:b.body,head:{ref:b.head,repo:{full_name:'Mady356/threadflo'}},base:{ref:b.base}};
 s.prs.push(pr);save();if(s.loseAnswer){s.loseAnswer=false;save();process.exit(1)}
 console.log(JSON.stringify(pr));process.exit(0)}
process.exit(9);`;

function setup(t,{protect=true,change}={}){
 const top=mkdtempSync(join(tmpdir(),'hq deliver '));
 t.after(()=>rmSync(top,{recursive:true,force:true}));
 const home=join(top,'home'),bin=join(top,'bin'),mac=join(top,'mac'),hub=join(top,'hub.git'),parent=join(top,'sessions');
 for(const d of [home,bin,mac,parent])mkdirSync(d);
 writeFileSync(join(bin,'gh'),fakeGh,{mode:0o755});
 writeFileSync(join(home,'.gitconfig'),'[user]\n\tname = Mady Fixture\n\temail = mady@example.invalid\n');
 const env={PATH:bin+':'+process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'};
 const git=(dir,...args)=>execFileSync('git',['-C',dir,...args],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const gh=patch=>{const file=join(home,'gh.json'),s={...JSON.parse(readFileSync(file,'utf8')),...patch};writeFileSync(file,JSON.stringify(s));return s};
 writeFileSync(join(home,'gh.json'),JSON.stringify({calls:[],prs:[],next:41}));
 execFileSync('git',['init','-q','--bare','-b','main',hub],{env});
 git(mac,'init','-q','-b','main');
 const commit=(files,message='change')=>{for(const [f,text] of Object.entries(files)){mkdirSync(join(mac,f,'..'),{recursive:true});writeFileSync(join(mac,f),text)}git(mac,'add','-A');git(mac,'commit','-qm',message);return git(mac,'rev-parse','HEAD')};
 const base=commit({'vercel.json':JSON.stringify({git:{deploymentEnabled:protect?{'hq/**':false}:{}}}),'lib/words.ts':'export const a = 1;\n','lib/other.ts':'export const b = 1;\n'},'base');
 git(mac,'remote','add','origin',repository);
 const publish=()=>git(mac,'push','-q',hub,'main:main');
 publish();
 // One patch per task, made the way the app saves it.
 const goal=randomUUID(),session=randomUUID(),files=[],patches=[];
 for(const [k,[file,text]] of Object.entries(change||{'lib/words.ts':'export const a = 2;\n'}).entries()){
  mkdirSync(join(mac,file,'..'),{recursive:true});writeFileSync(join(mac,file),text);
  git(mac,'add','-A');
  const place=join(parent,session,'task-'+(k+1),'round-0');mkdirSync(place,{recursive:true});
  const patch=execFileSync('git',['-C',mac,'diff','--cached','--full-index','--no-renames','--no-color',base],{env});
  writeFileSync(join(place,'draft.patch'),patch);git(mac,'reset','-q','--hard',base);
  files.push(file);patches.push({file:join(place,'draft.patch'),sha256:sha256(patch)});
 }
 mkdirSync(join(parent,'objective-x'));
 const record=join(parent,'objective-x','delivery.json');
 const text={title:'HQ: Words',body:'Body.\nHQ job: '+goal+'\n',message:'Words\n\nHQ job '+goal+'\n'};
 const s={top,home,mac,hub,parent,env,git,gh,commit,publish,base,goal,session,files,patches,record,text,branch:branchFor(goal),
  request:{repo:mac,parent,record,goal,base,tree:'',files,patches,started:1766000000000,text,unsafe,env,ghEnv:env,remote:hub},
  heads:()=>git(hub,'for-each-ref','--format=%(refname:short) %(objectname)').split('\n').filter(Boolean),
  posts:()=>gh({}).calls.filter(c=>c.includes('POST')).length};
 s.go=(patch={})=>openDraft({...s.request,...patch});
 return s;
}
const kept=async(s,reason,patch)=>{
 const r=await s.go(patch);assert.deepEqual([r.state,r.reason],['kept',reason]);
 assert.deepEqual(s.heads().filter(h=>h.startsWith('hq/')),[],'nothing was pushed');assert.equal(s.posts(),0);return r;
};

test('a finished job becomes one commit on a new branch and one draft pull request',async t=>{
 const s=setup(t,{change:{'lib/words.ts':'export const a = 2;\n','docs/new.md':'New.\n'}}),head=s.git(s.mac,'rev-parse','HEAD');
 // A hook and a tag here must not take part.
 mkdirSync(join(s.mac,'.git/hooks'),{recursive:true});writeFileSync(join(s.mac,'.git/hooks/pre-push'),'#!/bin/sh\ntouch "'+join(s.top,'hook')+'"\n',{mode:0o755});
 s.git(s.mac,'tag','-a','v9','-m','tag');
 const r=await s.go();
 assert.deepEqual([r.state,r.url,r.branch],['opened','https://github.com/Mady356/threadflo/pull/41',s.branch]);
 assert.deepEqual(s.heads().sort(),[s.branch+' '+r.commit,'main '+s.base].sort());
 assert.equal(s.git(s.hub,'rev-parse',r.commit+'^'),s.base);
 assert.equal(s.git(s.hub,'log','-1','--format=%an <%ae>|%cn|%B',r.commit),'Mady Fixture <mady@example.invalid>|Mady Fixture|Words\n\nHQ job '+s.goal);
 assert.equal(s.git(s.hub,'diff','--name-only',s.base,r.commit),'docs/new.md\nlib/words.ts');
 const [pr]=s.gh({}).prs;
 assert.deepEqual([pr.draft,pr.head.ref,pr.base.ref,pr.title,pr.body],[true,s.branch,'main',s.text.title,s.text.body]);
 assert.equal(existsSync(join(s.top,'hook')),false);
 // The checkout is untouched, and the throwaway clone is gone.
 assert.equal(s.git(s.mac,'rev-parse','HEAD'),head);assert.equal(s.git(s.mac,'status','--porcelain'),'');
 assert.equal(readdirSync(s.parent).some(f=>f.startsWith('deliver-')),false);
 // gh was only asked to read and to open: never to merge, edit, comment or show a token.
 for(const c of s.gh({}).calls)assert.ok(c[0]==='api'&&/^repos\/Mady356\/threadflo\/pulls(\?|$)/.test(c.find(x=>x.startsWith('repos/')))&&['GET','POST'].includes(c[c.indexOf('--method')+1]),c.join(' '));
});
test('trying again never opens a second pull request or a second branch',async t=>{
 const s=setup(t),first=await s.go();
 assert.deepEqual([(await s.go()).url,s.posts(),s.heads().length],[first.url,1,2]);
 // Without the note this Mac keeps, the same.
 rmSync(s.record,{force:true});assert.equal((await s.go()).url,first.url);
 // A founder pushed a fix on top, or closed it, or merged it and the branch is gone.
 s.commit({'lib/words.ts':'export const a = 3;\n'});s.git(s.mac,'push','-qf',s.hub,'HEAD:'+s.branch);
 rmSync(s.record,{force:true});assert.equal((await s.go()).url,first.url);
 s.git(s.hub,'update-ref','-d','refs/heads/'+s.branch);
 rmSync(s.record,{force:true});assert.equal((await s.go()).url,first.url);
 assert.equal(s.posts(),1);assert.equal(s.heads().length,1);
});
test('a crash after the push, or a lost answer from GitHub, is picked up where it was',async t=>{
 const s=setup(t);
 s.gh({refuse:'Server Error'});
 assert.equal((await s.go()).reason,'pull_request_failed');
 assert.equal(s.heads().length,2);
 s.gh({refuse:''});
 const r=await s.go();
 assert.deepEqual([r.state,r.branch,s.heads().length],['opened',s.branch,2]);
 const o=setup(t);o.gh({loseAnswer:true});
 assert.equal((await o.go()).state,'opened');assert.equal(o.posts(),1);
 // The commit is the same on every try, so even the note is not needed to recognise the branch.
 const n=setup(t);n.gh({refuse:'x'});await n.go();n.gh({refuse:''});rmSync(n.record);
 assert.deepEqual([(await n.go()).branch,n.heads().length],[n.branch,2]);
 // Someone worked on the pushed branch before the pull request existed: leave it.
 const w=setup(t);w.gh({refuse:'x'});await w.go();w.gh({refuse:''});
 w.commit({'lib/other.ts':'theirs\n'});w.git(w.mac,'push','-qf',w.hub,'HEAD:'+w.branch);
 assert.equal((await w.go()).reason,'branch_changed');assert.equal(w.gh({}).prs.length,0);
});
test('a branch name in use is never touched: the next number is taken',async t=>{
 const s=setup(t);s.git(s.mac,'push','-q',s.hub,'HEAD:'+s.branch);
 const r=await s.go();
 assert.equal(r.branch,s.branch+'-2');assert.ok(s.heads().includes(s.branch+' '+s.base));
});
test('changed or missing patches, and patches that do not add up, are refused',async t=>{
 const s=setup(t);
 await kept(s,'patch_changed',{patches:[{...s.patches[0],sha256:'0'.repeat(64)}]});
 await kept(s,'patch_changed',{patches:[{...s.patches[0],file:join(s.top,'none')}]});
 await kept(s,'patch_changed',{tree:'a'.repeat(40)});
 await kept(s,'files_differ',{files:['lib/other.ts']});
 await kept(s,'patch_does_not_apply',{patches:[s.patches[0],s.patches[0]]});
 writeFileSync(s.patches[0].file,'diff --git a/x b/x\n');await kept(s,'patch_changed');
 assert.equal(existsSync(s.record),false);
});
test('sensitive files are refused, whether the plan names them or only the patch does',async t=>{
 const all=['.github/workflows/x.yml','vercel.json','scripts/vercel-ignore-build.mjs','package.json','bridge-desktop/package-lock.json','middleware.ts',
  'supabase/hq/011.sql','.env.local','apps/.env','hq-mac/worker.mjs','lib/server/a.ts','lib/billing.ts','.GitHub/workflows/x.yml'];
 assert.deepEqual(undeliverable([...all,'docs/a.md','lib/words.ts']),all);
 for(const file of ['.github/workflows/x.yml','package.json','supabase/hq/011.sql']){
  const s=setup(t,{change:{[file]:'x\n'}});
  assert.equal((await kept(s,'sensitive_files')).detail,file);
  await kept(s,'sensitive_files',{files:['docs/a.md']});
 }
});
test('a key, an email address or a private path in the added lines or the words is refused',async t=>{
 for(const line of ['const k = "sk-'+'a'.repeat(30)+'"','// ask someone@example.com','// see /Users/mady/notes']){
  await kept(setup(t,{change:{'lib/words.ts':line+'\n'}}),'private_text');
 }
 const s=setup(t);await kept(s,'private_text',{text:{...s.text,body:'by someone@example.com'}});
});
test('a commit Vercel would build, or one not on main, is never pushed',async t=>{
 await kept(setup(t,{protect:false}),'baseline_unprotected');
 const s=setup(t),here=s.commit({'lib/other.ts':'only here\n'});
 await kept(s,'baseline_not_on_main',{base:here});
 assert.ok(protectedBaseline('{"git":{"deploymentEnabled":{"hq/**":false}}}'));
 for(const no of ['','{}','{"git":{"deploymentEnabled":{"hq/**":true}}}','{"git":{"deploymentEnabled":false}}'])assert.equal(protectedBaseline(no),false);
});
test('when main moved, the branch still starts at the job\'s own commit',async t=>{
 const s=setup(t);s.commit({'lib/words.ts':'export const a = 9;\n'});s.publish();
 const r=await s.go();
 assert.equal(r.state,'opened');assert.equal(s.git(s.hub,'rev-parse',r.commit+'^'),s.base);
});
test('GitHub trouble keeps the patches, and a ready pull request is never opened instead of a draft',async t=>{
 const s=setup(t);
 await kept(s,'github_unreachable',{remote:join(s.top,'gone.git')});
 s.gh({offline:true});await kept(s,'github_unreachable');s.gh({offline:false});
 // A push this Mac's sign-in may not make.
 writeFileSync(join(s.hub,'hooks/pre-receive'),'#!/bin/sh\nexit 1\n',{mode:0o755});await kept(s,'push_failed');rmSync(join(s.hub,'hooks/pre-receive'));
 s.gh({refuse:'Draft pull requests are not supported in this repository.'});
 assert.equal((await s.go()).reason,'drafts_not_supported');assert.equal(s.gh({}).prs.length,0);
 // Stopped by a person before anything was pushed.
 const o=setup(t);assert.equal((await o.go({signal:AbortSignal.abort()})).state,'kept');assert.equal(o.heads().length,1);
});
test('only this repository: another origin or push address is refused',async t=>{
 const s=setup(t);
 s.git(s.mac,'config','remote.origin.pushurl','https://github.com/other/threadflo.git');await kept(s,'origin_mismatch');
 s.git(s.mac,'config','--unset','remote.origin.pushurl');s.git(s.mac,'remote','set-url','origin',s.hub);await kept(s,'origin_mismatch');
});
test('whether this Mac can deliver is asked of gh and git without reading a token',t=>{
 const s=setup(t),ready=(patch={})=>deliveryReady({repo:s.mac,base:s.base,env:s.env,ghEnv:s.env,...patch});
 assert.equal(ready(),'');
 assert.deepEqual(s.gh({}).calls,[['--version'],['auth','status','--hostname','github.com']]);
 s.gh({signedOut:true});assert.equal(ready(),'gh_not_signed_in');s.gh({signedOut:false});
 const git=join(s.top,'only-git');mkdirSync(git);writeFileSync(join(git,'git'),'#!/bin/sh\nexit 1\n',{mode:0o755});
 assert.equal(ready({ghEnv:{PATH:git,HOME:s.home}}),'gh_missing');
 writeFileSync(join(s.home,'.gitconfig'),'');assert.equal(ready(),'git_identity_missing');
 const o=setup(t,{protect:false});assert.equal(deliveryReady({repo:o.mac,base:o.base,env:o.env,ghEnv:o.env}),'baseline_unprotected');
});

// ---- The plan, the words and the worker.
const drill=readFileSync(new URL('./drill.txt',import.meta.url),'utf8').split('\n---\n')[0];
const packetFor=(baseline,objective=drill)=>({goal:randomUUID(),spec:{objective,priority:'normal',baseline,repository,ref:baseline,policy:'offline-internal-v1'},
 knowledge:{session:randomUUID(),pinned:{components:['module:inventory','module:sales']}}});
test('the plan says how a job ends, inside the digest both approvals cover; an older plan is unchanged',()=>{
 const base='1'.repeat(40),packet=packetFor(base),env={base,repository},plan=delivery=>packetPlan(packet,{...env,delivery});
 const old=packetPlan(packet,env),opens=plan(''),keeps=plan('gh_missing');
 assert.equal('delivery' in old,false);assert.match(old.boundary,/No push/);
 assert.deepEqual([opens.delivery.mode,opens.delivery.base,opens.delivery.branch],['draft_pull_request','main','hq/job-'+packet.goal.slice(0,8)]);
 assert.match(opens.delivery.text,/DRAFT pull request/);assert.doesNotMatch(opens.boundary,/Patches stay/);
 assert.deepEqual([keeps.delivery.mode,keeps.delivery.reason],['keep','gh_missing']);assert.match(keeps.delivery.text,/Patches stay on this Mac/);
 const digests=[old,opens,keeps].map(p=>planDigest(packet.spec,p));assert.equal(new Set(digests).size,3);
 // An approved plan derives to itself again, whatever gh says by then.
 for(const p of [old,opens,keeps])assert.deepEqual(plan(plannedReady(p)),p);
 const hard=deliveryPlan({goal:packet.goal,files:['package.json'],ready:''});
 assert.deepEqual([hard.mode,hard.reason,plannedReady({delivery:hard})],['keep','sensitive_files','']);
 assert.ok(opensPullRequest(opens)&&!opensPullRequest(keeps)&&!opensPullRequest(old));
});
test('words from a goal cannot mention, link, close or format anything on GitHub',()=>{
 const goal=randomUUID(),plan={goal:'Fixes #12 for @mady <b>now</b> [skip ci]',prose:'See https://github.com/a/b/issues/3 and GH-4',tasks:[{component:'module:inventory',files:['docs/a.md'],
  builder:'claude',reviewer:'codex',checks:'static',instructions:'Closes other/repo#9'}]};
 const text=pullRequestText({goal,title:plan.goal,plan,patches:[{files:['docs/a.md'],builder:'claude',reviewer:'codex',round:1}],tests:{cases:2,staticOnly:1},screen:screened});
 for(const part of Object.values(text)){assert.doesNotMatch(part,/@|#\d|\[skip|issues\/3|GH-4|<b>/);assert.ok(part.includes(goal)||part===text.title)}
 for(const need of ['Built by Claude Code, reviewed by Codex after 1 correction','Application integration untested','?area=work&job='+goal,'made by an HQ job','🤖 Generated by Threadflo HQ','2 example checks passed'])assert.ok(text.body.includes(need),need);
 assert.equal(quiet('a `b` | c'),'a b c');
 // Points a reviewer left open on a document are listed, in the same safe words. Without any, there is no such part.
 assert.doesNotMatch(text.body,/Still open/);
 const open=pullRequestText({goal,title:plan.goal,plan,patches:[],tests:{},open:[{file:'docs/a.md',line:7,issue:'Misses @mady #4',fix:'Add <b>it</b>'}],screen:screened}).body;
 assert.match(open,/## Still open from the review[\s\S]*docs\/a\.md, line 7: Misses mady 4 Suggested: Add b it/);assert.doesNotMatch(open,/@|#\d|<b>/);
 // A private goal is left out, not sent.
 assert.match(pullRequestText({goal,title:'x /Users/me',plan:{...plan,prose:'/Users/me/a',goal:'/Users/me/a'},patches:[],tests:{},screen:screened}).body,/could not be shown/);
});

// A finished job on disk, handed back by HQ, through the real worker, real git and the stand-in gh.
function finished(t,{delivery='',by}={}){
 const s=setup(t,{change:{'hq-checks/available-v5.mjs':'export const available = (a, b) => a - b;\n'}});
 const packet=packetFor(s.base);packet.goal=s.goal;
 const plan=packetPlan(packet,{base:s.base,repository,delivery}),planSha256=planDigest(packet.spec,plan),id=randomUUID();
 mkdirSync(join(s.parent,'objective-'+id));
 writeFileSync(join(s.parent,'objective-'+id,'objective.json'),JSON.stringify({id,status:'Founder review',started:1766000000000,plan:{base:s.base},combined:{}}));
 const evidence=()=>[{session:s.session,component:'module:inventory',state:'review',cases:3,staticOnly:0,rounds:[{task:1,round:0,files:s.files,builder:'claude',reviewer:'codex',verdict:'pass',tests:'passed',sha256:s.patches[0].sha256}]}];
 const candidate={...receipt({root:s.parent,id,spec:packet.spec,planSha256,evidence}),delivery:{state:'opening',attempt:1,...(by?{by}:{})}};
 const j={goal:s.goal,fence:4,state:'candidate_ready',packet,control:null,plan,planSha256,approvedPlanSha256:planSha256,candidate};
 const m={s,j,id,results:[],claims:[],reports:[],alerts:[],queue:[j],lose:0,opens:0};
 const dir=join(s.top,'private');mkdirSync(dir);
 m.make=()=>worker({dir,root:s.parent,repository,evidence,objectives:{stop(){},prepare(){assert.fail('no agent work')}},confirm:()=>assert.fail('no dialog'),
  local:{revision:()=>s.base,hasSpace:()=>true},receipts:()=>({claude:{status:'Passed'},codex:{status:'Passed'}}),pause:async()=>{},alert:n=>m.alerts.push(n.title),
  delivery:{ready:base=>deliveryReady({repo:s.mac,base,env:s.env,ghEnv:s.env}),open:(request,signal)=>{m.opens++;return m.open?m.open(request,signal):openDraft({...request,repo:s.mac,parent:s.parent,env:s.env,ghEnv:s.env,remote:s.hub,signal})},...(m.ship?{ship:(request,signal)=>m.ship(request,signal)}:{})},
  call:async(route,body)=>{
   if(route==='claim'){m.claims.push(body);return {job:JSON.parse(JSON.stringify(m.queue.shift()??null))}}
   if(route==='heartbeat')return {state:'candidate_ready',control:null};
   if(route==='report'){m.reports.push(body);return {}}
   m.results.push(JSON.parse(JSON.stringify(body)));
   if(m.lose-->0)throw Error('lost');
   return {state:'awaiting_delivery',...(body.delivery?{delivery:body.delivery.state}:{ship:body.ship.state})};
  }});
 m.w=m.make();
 return m;
}
test('the worker opens the pull request of a job HQ hands back, with no agent and no dialog',async t=>{
 const m=finished(t);
 assert.match(await m.w.tick(),/draft pull request 41 opened/);
 assert.deepEqual(m.claims[0],{repository,deliver:true,pictures:true});
 const [r]=m.results;assert.deepEqual([r.goal,r.fence,r.delivery.state,r.delivery.url],[m.s.goal,4,'opened','https://github.com/Mady356/threadflo/pull/41']);
 assert.deepEqual([m.reports,m.alerts,m.w.phase],[[],['Draft pull request ready'],'idle']);
 const [pr]=m.s.gh({}).prs;assert.match(pr.title,/^HQ: Verify independent cap inventory/);assert.match(pr.body,/hq-checks\/available-v5\.mjs/);
 // HQ asks again after a lost lease: the same pull request.
 m.queue.push({...m.j,fence:5});await m.w.tick();assert.equal(m.results.at(-1).delivery.url,r.delivery.url);assert.equal(m.s.posts(),1);
});
test('a founder can ask for a plan that kept its patches; HQ alone cannot',async t=>{
 const m=finished(t,{delivery:'gh_missing',by:randomUUID()});await m.w.tick();assert.equal(m.results[0].delivery.state,'opened');
 const o=finished(t,{delivery:'gh_missing'});await o.w.tick();assert.deepEqual(o.results[0].delivery,{state:'kept',reason:'not_requested'});assert.equal(o.opens,0);
});
test('the receipt, the plan and the patches must still be the ones HQ recorded',async t=>{
 const refused=async(change,reason)=>{const m=finished(t);change(m);await m.w.tick();assert.deepEqual(m.results[0].delivery,{state:'kept',reason},reason);assert.equal(m.opens,0);assert.deepEqual(m.reports,[]);assert.deepEqual(m.alerts,['Pull request not opened'])};
 await refused(m=>writeFileSync(m.s.patches[0].file,'changed'),'patch_changed');
 await refused(m=>{m.j.candidate.artifactSha256='0'.repeat(64)},'patch_changed');
 await refused(m=>{m.j.candidate.receipt.objective=randomUUID()},'patch_changed');
 await refused(m=>{m.j.plan={...m.j.plan,delivery:{...m.j.plan.delivery,base:'production'}}},'digest_mismatch');
 await refused(m=>{m.j.approvedPlanSha256=null},'digest_mismatch');
 await refused(m=>{m.j.packet={...m.j.packet,kind:'assess'}},'delivery_failed');
 await refused(m=>{m.j.packet={...m.j.packet,kind:'steward'}},'delivery_failed');
 await refused(m=>m.s.gh({signedOut:true}),'gh_not_signed_in');
});
test('a lost answer, a stop, a lost claim and a restart never fail the job or open a second pull request',async t=>{
 const m=finished(t);m.lose=1;await m.w.tick();assert.equal(m.results.length,2);assert.equal(m.w.phase,'idle');
 // Stopped by a person here while it works.
 const s=finished(t);s.open=(request,signal)=>new Promise(done=>{signal.addEventListener('abort',()=>done({state:'kept',reason:'github_unreachable'}));s.w.stop()});
 await s.w.tick();assert.deepEqual(s.results[0].delivery,{state:'kept',reason:'stopped_on_mac'});assert.deepEqual(s.reports,[]);assert.deepEqual(s.alerts,[]);
 const c=finished(t);c.open=async()=>{c.w.observe({error:'stale_claim'});return {state:'opened',url:'x'}};await c.w.tick();assert.deepEqual([c.results,c.reports,c.w.phase],[[],[],'idle']);
 // The process dies in the middle: nothing is reported as failed when it is back, and HQ hands the job out again.
 const d=finished(t);let during;d.open=()=>{during=JSON.parse(readFileSync(join(d.s.top,'private','worker-job.json'),'utf8')).phase;return new Promise(()=>{})};void d.w.tick();
 while(!during)await new Promise(r=>setTimeout(r,10));assert.equal(during,'delivering');
 d.open=null;d.queue.push({...d.j,fence:5});d.w=d.make();await d.w.tick();
 assert.deepEqual(d.reports,[]);assert.deepEqual([d.results[0].fence,d.results[0].delivery.state],[5,'opened']);
});
test('the worker takes a step of the open pull request only with its own unchanged result, and never answers what it does not know',async t=>{
 const step=(state,change=()=>{},answer={state:'blocked',reason:'conflicts'})=>{
  const m=finished(t);m.asked=[];m.ship=async request=>{m.asked.push(request);return typeof answer==='function'?answer(m):answer};
  m.j.candidate={...m.j.candidate,delivery:{state:'opened',number:41,branch:m.s.branch,commit:'c'.repeat(40),attempt:1},ship:{state,attempt:1,head:'c'.repeat(40),fresh:true,merge:'d'.repeat(40),next:52}};
  change(m);m.w=m.make();return m;
 };
 const m=step('checking');await m.w.tick();
 assert.deepEqual(m.claims[0],{repository,deliver:true,ship:true,pictures:true});assert.equal(m.opens,0);
 const [{ask,own}]=m.asked;assert.deepEqual(ask,{step:'check',number:41,branch:m.s.branch,head:'c'.repeat(40),fresh:true,next:52,merge:'d'.repeat(40)});
 assert.deepEqual([own.goal,own.base,own.files,own.patches[0].sha256],[m.s.goal,m.s.base,m.s.files,m.s.patches[0].sha256]);
 assert.deepEqual(m.results,[{goal:m.s.goal,fence:4,ship:{state:'blocked',reason:'conflicts'}}]);assert.deepEqual([m.alerts,m.reports,m.w.phase],[[],[],'idle']);
 for(const [state,name] of [['merging','merge'],['closing','close'],['merged','watch']]){const x=step(state);await x.w.tick();assert.equal(x.asked[0].ask.step,name)}
 // Anything that is not exactly what was approved and recorded: no step is taken.
 for(const [change,reason] of [[x=>writeFileSync(x.s.patches[0].file,'changed'),'patch_changed'],[x=>{x.j.approvedPlanSha256=null},'digest_mismatch'],[x=>{x.j.candidate.artifactSha256='0'.repeat(64)},'patch_changed'],[x=>x.s.gh({signedOut:true}),'gh_not_signed_in']]){
  const x=step('merging',change);await x.w.tick();assert.deepEqual([x.asked.length,x.results[0].ship],[0,{state:'blocked',reason}])}
 // Not known, a crash or a lost claim: silence, and HQ asks again.
 for(const answer of [null,()=>{throw Error('x')},x=>{x.w.observe({error:'stale_claim'});return {state:'merged'}}]){const x=step('merging',undefined,answer);await x.w.tick();assert.deepEqual([x.results,x.reports,x.w.phase],[[],[],'idle'])}
 // A lost answer is sent again. Merged is told on this Mac once.
 const l=step('merging',undefined,{state:'merged',head:'c'.repeat(40),merge:'d'.repeat(40),by_hand:false,exact:true});l.lose=1;await l.w.tick();assert.equal(l.results.length,2);assert.deepEqual(l.alerts,['Merged into main']);
 // After opening, HQ is told that this app can check.
 const o=finished(t);o.ship=async()=>null;o.w=o.make();await o.w.tick();assert.equal(o.results[0].ship,true);assert.equal(o.results[0].delivery.state,'opened');
});
test('every module the installed app imports is in the installer\'s copy list',()=>{
 const parts=readFileSync(new URL('install.sh',import.meta.url),'utf8').match(/for part in ([^;]+);/)[1].split(' ');
 for(const part of parts)for(const [,name] of readFileSync(new URL(part+'.mjs',import.meta.url),'utf8').matchAll(/(?:from\s*|import\s*\(?\s*)['"]\.\/([\w-]+)\.mjs['"]/g))assert.ok(parts.includes(name),part+' imports '+name);
 assert.ok(parts.includes('deliver'));
});
