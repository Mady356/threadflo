// Real git against a local bare repository standing in for GitHub, a stand-in gh that keeps pull requests in a file and
// really merges in that repository, and stand-in tsc and ESLint programs. Nothing here reaches the network. The sandbox
// itself exists only on macOS: here its command is replaced, so these tests say nothing about its walls.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {branchFor} from './deliver.mjs';
import {sha256} from './digest.mjs';
import {leftOut,releaseGuard,shipStep,testsFor} from './ship.mjs';

const here=dirname(dirname(fileURLToPath(import.meta.url)));
const fakeGh=`#!/usr/bin/env node
const fs=require('fs'),cp=require('child_process'),a=process.argv.slice(2),file=process.env.HOME+'/gh.json';
const s=JSON.parse(fs.readFileSync(file,'utf8')),save=()=>fs.writeFileSync(file,JSON.stringify(s)),out=v=>{console.log(JSON.stringify(v));process.exit(0)};
const git=(...x)=>cp.execFileSync('git',['-C',s.hub,...x],{encoding:'utf8',env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_AUTHOR_NAME:'G',GIT_AUTHOR_EMAIL:'g@x',GIT_COMMITTER_NAME:'G',GIT_COMMITTER_EMAIL:'g@x'}}).trim();
s.calls.push(a.join(' '));save();
if(s.offline)process.exit(1);
const pr=s.pr;
const move=()=>{const tree=git('rev-parse','main^{tree}'),c=git('commit-tree',tree,'-p','main','-m','moved');git('update-ref','refs/heads/main',c)};
if(a[0]==='pr'&&a[1]==='ready'){if(s.refuseReady)process.exit(1);pr.draft=a.includes('--undo');if(!pr.draft&&s.pushAfterReady){pr.head.sha=s.pushAfterReady}save();process.exit(0)}
if(a[0]!=='api')process.exit(9);
const method=a[a.indexOf('--method')+1],path=a.find(x=>x.startsWith('repos/')).replace('repos/Mady356/threadflo/','');
const body=a.includes('--input')?JSON.parse(fs.readFileSync(0,'utf8')):null;
if(path==='pulls/41'&&method==='GET')out({...pr,mergeable:true,mergeable_state:pr.draft?'draft':s.mergeable||'clean'});
if(path==='pulls/41'&&method==='PATCH'){pr.state=body.state;save();out(pr)}
if(path==='pulls/41/merge'&&method==='PUT'){
 if(s.refuseMerge||pr.merged||pr.draft||body.sha!==pr.head.sha)process.exit(1);
 if(s.moveAtMerge)move();
 const tree=git('merge-tree','--write-tree','main',pr.head.sha),c=git('commit-tree',tree,'-p','main','-p',pr.head.sha,'-m','Merge');
 git('update-ref','refs/heads/main',c);s.merges=(s.merges||0)+1;pr.merged=true;pr.state='closed';pr.merge_commit_sha=c;
 if(s.loseMerge){s.loseMerge=false;s.offline=s.thenOffline||false;save();process.exit(1)}save();out({merged:true,sha:c})}
if(path.startsWith('issues/41/comments')){if(method==='POST'){s.comments.push(body);save();out(body)}out(s.comments)}
if(/check-runs/.test(path))out({check_runs:s.runs||[]});
if(/^commits\\/[0-9a-f]+\\/status$/.test(path))out({statuses:s.statuses||[]});
if(/^commits\\/[0-9a-f]+$/.test(path)){const c=path.split('/')[1];out({parents:git('log','-1','--format=%P',c).split(' ').map(sha=>({sha})),commit:{tree:{sha:git('rev-parse',c+'^{tree}')}}})}
process.exit(9);`;
// Fails when any app file says BAD_TYPE, or imports a file that is not there, as the import that once broke every deployment.
const tsc=`const fs=require('fs'),p=require('path');let bad=0;const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){if(['node_modules','.git'].includes(e.name))continue;const f=p.join(d,e.name);
 if(e.isDirectory())walk(f);else if(/\\.tsx?$/.test(f)){const t=fs.readFileSync(f,'utf8');for(const m of t.matchAll(/from "(\\.[^"]+)"/g))if(!fs.existsSync(p.join(p.dirname(f),m[1]))){console.log(p.relative('.',f)+"(1,1): error TS2307: Cannot find module '"+m[1]+"'");bad=2}
 if(t.includes('BAD_TYPE')){console.log(p.relative('.',f)+"(1,1): error TS2322: Not assignable");bad=2}}}};if(!process.argv.includes('--noEmit'))process.exit(9);walk('.');process.exit(bad)`;
const eslint=`const fs=require('fs');let bad=0;for(const f of process.argv.slice(process.argv.indexOf('--')+1))if(fs.readFileSync(f,'utf8').includes('BAD_LINT')){console.log(f+'\\n  1:1  error  No  rule');bad=1}process.exit(bad)`;

function setup(t,{change={'lib/words.ts':'export const a = 2;\n'},mainFiles={}}={}){
 const top=mkdtempSync(join(tmpdir(),'hq ship '));t.after(()=>rmSync(top,{recursive:true,force:true}));
 const home=join(top,'home'),bin=join(top,'bin'),mac=join(top,'mac'),hub=join(top,'hub.git'),parent=join(top,'sessions');
 for(const d of [home,bin,mac,parent])mkdirSync(d);
 writeFileSync(join(bin,'gh'),fakeGh,{mode:0o755});writeFileSync(join(home,'.gitconfig'),'[user]\n\tname = M\n\temail = m@x\n');
 const env={PATH:bin+':'+process.env.PATH,HOME:home,GIT_CONFIG_NOSYSTEM:'1'};
 const git=(dir,...args)=>execFileSync('git',['-C',dir,...args],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 execFileSync('git',['init','-q','--bare','-b','main',hub],{env});git(mac,'init','-q','-b','main');
 const put=files=>{for(const [f,text] of Object.entries(files)){mkdirSync(dirname(join(mac,f)),{recursive:true});writeFileSync(join(mac,f),text)}git(mac,'add','-A')};
 const commit=(files,message='change')=>{put(files);git(mac,'commit','-qm',message);return git(mac,'rev-parse','HEAD')};
 const lock=JSON.stringify({packages:{'node_modules/x':{version:'1.0.0'}}});
 const base=commit({'.gitignore':'node_modules\nnext-env.d.ts\n','.vercelignore':'node_modules/\nhq-mac/\n*.log\n','package-lock.json':lock,
  'vercel.json':JSON.stringify({ignoreCommand:releaseGuard.command,git:{deploymentEnabled:{'hq/**':false}}}),[releaseGuard.script]:readFileSync(join(here,releaseGuard.script),'utf8'),
  '.github/workflows/ci.yml':'on: push\njobs: {}\n','hq-mac/app.mjs':'export const mac = 1;\n','lib/words.ts':'export const a = 1;\n','lib/other.ts':'export const b = 1;\n',
  'package.json':JSON.stringify({scripts:{'test:living-map':'node scripts/words-tests.mjs','test:surface':'node scripts/other-tests.mjs'}}),
  'scripts/words-tests.mjs':'import {readFileSync} from "node:fs";\nif(readFileSync("lib/words.ts","utf8").includes("BAD_TEST")){console.log("not ok 1 - words are wrong");process.exit(1)}\n',
  'scripts/other-tests.mjs':'throw Error("this test is not about the change");\n',...mainFiles},'base');
 git(mac,'remote','add','origin','https://github.com/Mady356/threadflo.git');git(mac,'push','-q',hub,'main:main');
 mkdirSync(join(mac,'node_modules/typescript/bin'),{recursive:true});mkdirSync(join(mac,'node_modules/eslint/bin'),{recursive:true});
 writeFileSync(join(mac,'node_modules/.package-lock.json'),lock);writeFileSync(join(mac,'node_modules/typescript/bin/tsc'),tsc);writeFileSync(join(mac,'node_modules/eslint/bin/eslint.js'),eslint);
 const goal=randomUUID(),branch=branchFor(goal);
 put(change);const patch=execFileSync('git',['-C',mac,'diff','--cached','--full-index','--no-renames','--no-color',base],{env});
 writeFileSync(join(parent,'draft.patch'),patch);
 const tree=git(mac,'write-tree'),head=git(mac,'commit-tree',tree,'-p',base,'-m','HQ job');
 git(mac,'reset','-q','--hard',base);git(mac,'push','-q',hub,head+':refs/heads/'+branch);
 const file=join(home,'gh.json'),gh=(patch={})=>{const s={...JSON.parse(readFileSync(file,'utf8')),...patch};writeFileSync(file,JSON.stringify(s));return s};
 writeFileSync(file,JSON.stringify({hub,calls:[],comments:[],pr:{number:41,draft:true,state:'open',merged:false,commits:1,head:{ref:branch,sha:head,repo:{full_name:'Mady356/threadflo'}},base:{ref:'main'}}}));
 const own={goal,base,tree,files:Object.keys(change),record:join(parent,'ship.json'),patches:[{file:join(parent,'draft.patch'),sha256:sha256(patch)}]};
 const s={top,mac,hub,parent,git,gh,commit,base,head,branch,goal,own,sealed:0,ran:[],main:()=>git(hub,'rev-parse','main'),
  moveMain(files){git(mac,'checkout','-q','main');commit(files,'moved');git(mac,'push','-q',hub,'main:main');return s.main()},
  go:(step,{ask={},...rest}={})=>shipStep({repo:mac,parent,own,env,ghEnv:env,unsafe:x=>/\/tmp\//.test(x),remote:hub,wait:async()=>{},check:()=>{s.sealed++;return true},
   command:(places,args)=>{s.ran.push(args.join(' '));return {bin:places.node,args,env:{PATH:dirname(places.node),HOME:places.home}}},
   ask:{step,number:41,branch,head,fresh:true,...ask},...rest})};
 return s;
}
const reason=async(s,step,want,options)=>{const before=s.main(),r=await s.go(step,options);assert.deepEqual([r.state,r.reason],['blocked',want],JSON.stringify(r));assert.equal(s.main(),before,'main was not touched');assert.equal(s.gh().merges||0,0);return r};
const clean=s=>assert.deepEqual(readdirSync(s.parent).filter(f=>/^(?:ship|home)-/.test(f)),[]);

test('this app knows the release rule that is in the repository, and the real vercel.json calls it',()=>{
 assert.equal(sha256(readFileSync(join(here,releaseGuard.script))),releaseGuard.sha256);
 assert.equal(JSON.parse(readFileSync(join(here,'vercel.json'),'utf8')).ignoreCommand,releaseGuard.command);
 const out=leftOut(readFileSync(join(here,'.vercelignore'),'utf8'));
 assert.ok(out.includes('hq-mac')&&out.includes('bridge-agent')&&!out.includes('node_modules')&&!out.some(x=>/^(?:app|lib|scripts|components)$/.test(x)));
 // None of the repository's own workflows releases on a push. Read exactly as the Mac reads them.
 for(const f of readdirSync(join(here,'.github/workflows')))assert.doesNotMatch(readFileSync(join(here,'.github/workflows',f),'utf8'),/\bVERCEL_TOKEN\b|\bvercel(?:@[\w.]+)?\s+(?:deploy|--prod|promote)|api\.vercel\.com/i,f);
});
test('a check runs types, lint and the tests that use the change, on top of main as it is now, and changes nothing',async t=>{
 const s=setup(t),main=s.moveMain({'lib/third.ts':'export const c = 1;\n'});
 s.gh({runs:[{status:'completed',conclusion:'failure'},{status:'completed',conclusion:'success'},{status:'in_progress',conclusion:null}]});
 const r=await s.go('check');
 assert.deepEqual(r,{state:'checked',head:s.head,main,files:1,added:1,removed:1,linted:1,suites:['test:living-map'],github:{passed:1,failed:1,running:1}});
 assert.match(s.ran[0],/typescript\/bin\/tsc --noEmit/);assert.match(s.ran[1],/eslint\.js .*-- lib\/words\.ts$/);assert.match(s.ran[2],/scripts\/words-tests\.mjs$/);assert.equal(s.ran.length,3);
 assert.equal(s.main(),main);assert.ok(s.gh().calls.every(c=>/--method GET/.test(c)),'only read');
 assert.equal(s.git(s.mac,'status','--porcelain'),'');clean(s);
});
test('the import that broke every deployment is caught: a file only the Mac has is missing in the type check',async t=>{
 const s=setup(t,{change:{'scripts/new-tests.ts':'import { mac } from "../hq-mac/app.mjs";\n'}});
 const r=await reason(s,'check','types_failed');
 assert.match(r.detail,/scripts\/new-tests\.ts.*TS2307/);clean(s);
});
test('failed types, lint, tests, a missing sandbox, other packages and a crash each mean no Merge, with the reason',async t=>{
 await reason(setup(t,{change:{'lib/words.ts':'BAD_TYPE\n'}}),'check','types_failed');
 await reason(setup(t,{change:{'lib/words.ts':'BAD_LINT\n'}}),'check','lint_failed');
 const tests=await reason(setup(t,{change:{'lib/words.ts':'BAD_TEST\n'}}),'check','tests_failed');
 assert.match(tests.detail,/^test:living-map: .*words are wrong/);
 const s=setup(t);await reason(s,'check','sandbox_unavailable',{check:()=>false});assert.equal(s.ran.length,0,'nothing ran outside the sandbox');
 const d=setup(t);writeFileSync(join(d.mac,'node_modules/.package-lock.json'),JSON.stringify({packages:{'node_modules/x':{version:'2.0.0'}}}));await reason(d,'check','dependencies_differ');
 const c=setup(t);writeFileSync(join(c.mac,'node_modules/typescript/bin/tsc'),'process.exit(134)');await reason(c,'check','check_failed');
 // Main itself is broken by something else: still no Merge.
 const m=setup(t);m.moveMain({'lib/other.ts':'BAD_TYPE\n'});assert.match((await reason(m,'check','types_failed')).detail,/other\.ts/);
});
test('a conflict, a changed release rule, or a workflow that releases stops it before anything runs',async t=>{
 const s=setup(t);s.moveMain({'lib/words.ts':'export const a = 9;\n'});await reason(s,'check','conflicts');assert.equal(s.ran.length,0);
 const g=setup(t);g.moveMain({[releaseGuard.script]:'process.exit(1)\n'});await reason(g,'check','release_guard_changed');
 const v=setup(t);v.moveMain({'vercel.json':'{}'});await reason(v,'check','release_guard_changed');
 const w=setup(t);w.moveMain({'.github/workflows/go.yml':'run: npx vercel deploy --prod\n'});await reason(w,'check','release_guard_changed');
});
test('merge: verified again, made ready, merged once with the exact commit, and reported with its real parents',async t=>{
 const s=setup(t),{main}=await s.go('check');s.ran.length=0;
 const r=await s.go('merge'),g=s.gh();
 assert.deepEqual(r,{state:'merged',head:s.head,merge:s.main(),by_hand:false,exact:true});
 assert.equal(s.git(s.hub,'log','-1','--format=%P','main'),main+' '+s.head);
 assert.equal(s.ran.length,0,'main did not move, so this Mac\'s own check still counts');
 assert.equal(g.calls.filter(c=>/\/merge\b/.test(c)).length,1);assert.equal(g.calls.some(c=>/DELETE|--admin|force/.test(c)),false);
 assert.ok(s.git(s.hub,'rev-parse',s.branch),'the branch is kept');
 // Asked again, for whatever reason: it says what happened and merges nothing.
 assert.deepEqual(await s.go('merge'),r);assert.equal(s.gh().merges,1);clean(s);
});
test('main moved after the check: checked again first, and not merged when that fails',async t=>{
 const s=setup(t);await s.go('check');s.ran.length=0;const main=s.moveMain({'lib/third.ts':'export const c = 1;\n'});
 assert.equal((await s.go('merge')).state,'merged');assert.equal(s.ran.length,3);
 assert.equal(s.git(s.hub,'log','-1','--format=%P','main'),main+' '+s.head);
 const b=setup(t);await b.go('check');b.moveMain({'lib/other.ts':'BAD_TYPE\n'});await reason(b,'merge','types_failed');
 assert.equal(b.gh().pr.draft,true,'still a draft');
 // HQ claims it was checked, but this Mac has no record of it: its own check decides.
 const n=setup(t,{change:{'lib/words.ts':'BAD_TYPE\n'}});await reason(n,'merge','types_failed');
 // Moved while GitHub merged: said, not hidden.
 const x=setup(t);await x.go('check');x.gh({moveAtMerge:true});const r=await x.go('merge');assert.deepEqual([r.state,r.exact],['merged',false]);
});
test('another head, extra commits, another base or other patches are never merged',async t=>{
 const push=s=>{s.git(s.mac,'checkout','-q','--detach',s.head);const c=s.commit({'lib/other.ts':'theirs\n'});s.git(s.mac,'push','-q',s.hub,'HEAD:'+s.branch);s.git(s.mac,'checkout','-q','main');return c};
 const s=setup(t);await s.go('check');const c=push(s),pr=s.gh().pr;
 s.gh({pr:{...pr,commits:2,head:{...pr.head,sha:c}}});await reason(s,'merge','extra_commits');await reason(s,'check','extra_commits');
 // GitHub's answer still says one commit, but the branch says otherwise.
 s.gh({pr});await reason(s,'merge','head_changed');
 const f=setup(t);await f.go('check');f.gh({pr:{...f.gh().pr,head:{...f.gh().pr.head,sha:'a'.repeat(40)}}});await reason(f,'merge','head_changed');
 const b=setup(t);b.gh({pr:{...b.gh().pr,base:{ref:'release'}}});await reason(b,'merge','base_changed');
 const p=setup(t);writeFileSync(join(p.parent,'draft.patch'),'other');await reason(p,'merge','patch_changed');
 // Pushed in the moment between ready and merge: GitHub is asked for the exact commit, and it goes back to a draft.
 const l=setup(t);await l.go('check');l.gh({pushAfterReady:'b'.repeat(40)});await reason(l,'merge','head_changed');assert.equal(l.gh().pr.draft,true);
 // Another job's branch name.
 await reason(setup(t),'merge','ship_failed',{ask:{branch:'hq/job-00000000'}});
});
test('a branch rule, a refusal and an old press merge nothing and leave a draft',async t=>{
 for(const state of ['blocked','behind']){const s=setup(t);await s.go('check');s.gh({mergeable:state});await reason(s,'merge','not_mergeable');assert.equal(s.gh().pr.draft,true)}
 const r=setup(t);await r.go('check');r.gh({refuseMerge:true});await reason(r,'merge','merge_refused');assert.equal(r.gh().pr.draft,true);
 const o=setup(t);await o.go('check');await reason(o,'merge','merge_expired',{ask:{fresh:false}});assert.equal(o.gh().calls.some(c=>/pr ready/.test(c)),false);
 const f=setup(t);f.gh({offline:true});await reason(f,'merge','github_unreachable');
});
test('a lost answer never merges twice and never says no to a merge that happened',async t=>{
 const s=setup(t);await s.go('check');s.gh({loseMerge:true});
 assert.deepEqual([(await s.go('merge')).state,s.gh().merges],['merged',1]);
 // The network went away with the answer: this Mac says nothing, and the next try finds it.
 const n=setup(t);await n.go('check');n.gh({loseMerge:true,thenOffline:true});
 assert.equal(await n.go('merge'),null);n.gh({offline:false});
 const r=await n.go('merge',{ask:{fresh:false}});assert.deepEqual([r.state,r.by_hand,r.exact,n.gh().merges],['merged',false,true,1]);
});
test('merged or closed by hand is reported as that, whatever was asked',async t=>{
 const s=setup(t),merge=s.git(s.hub,'commit-tree','main^{tree}','-p','main','-m','x');s.gh({pr:{...s.gh().pr,merged:true,state:'closed',merge_commit_sha:merge}});
 for(const step of ['check','merge','close'])assert.deepEqual(await s.go(step),{state:'merged',head:s.head,merge,by_hand:true,exact:true});
 const c=setup(t);c.gh({pr:{...c.gh().pr,state:'closed'}});
 for(const step of ['check','merge','close'])assert.deepEqual(await c.go(step),{state:'closed',by_hand:true});
 assert.equal(c.gh().comments.length,0);
});
test('a replaced draft is closed once with one note, and left alone when someone worked on it',async t=>{
 const s=setup(t);assert.deepEqual(await s.go('close',{ask:{next:52}}),{state:'closed',by_hand:false});
 const g=s.gh();assert.equal(g.comments.length,1);assert.match(g.comments[0].body,/pull request 52[\s\S]*Generated by Threadflo HQ/);assert.equal(g.merges||0,0);assert.ok(s.git(s.hub,'rev-parse',s.branch));
 // The close was lost after the note: no second note.
 s.gh({pr:{...g.pr,state:'open'}});await s.go('close',{ask:{next:52}});assert.equal(s.gh().comments.length,1);
 const o=setup(t);o.gh({pr:{...o.gh().pr,commits:2}});assert.deepEqual(await o.go('close'),{state:'open',reason:'extra_commits'});assert.equal(o.gh().pr.state,'open');assert.equal(o.gh().comments.length,0);
 const f=setup(t);f.gh({offline:true});assert.equal(await f.go('close'),null);
});
test('the deployment: only GitHub\'s own words count, and a cancelled build is not live',async t=>{
 const s=setup(t),at=(state,description,context='Vercel – threadflo-hq')=>s.gh({statuses:[{context:'Vercel – satvaseekr-os',state:'success',description:'Canceled by Ignored Build Step'},{context,state,description}]});
 const live=async()=>(await s.go('watch',{ask:{merge:s.base}})).live;
 assert.equal(await live(),'waiting');at('success','Deployment has completed');assert.equal(await live(),'live');at('pending','Building');assert.equal(await live(),'waiting');
 at('failure','Deployment has failed');assert.equal(await live(),'failed');at('success','Canceled by Ignored Build Step');assert.equal(await live(),'unknown');
 at('success','Deployment has completed','Vercel – satvaseekr-os');assert.equal(await live(),'waiting');s.gh({offline:true});assert.equal(await live(),'waiting');
});
test('stopping on the Mac before the merge merges nothing',async t=>{
 const s=setup(t),stop=new AbortController();stop.abort();await reason(s,'merge','stopped_on_mac',{signal:stop.signal});clean(s);
});
test('tests are chosen by what they import or name, and only from the list',t=>{
 const dir=mkdtempSync(join(tmpdir(),'hq uses '));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 for(const [f,x] of Object.entries({'lib/a.ts':'','lib/b.ts':'import { a } from "./a";','lib/c/index.ts':'export * from "@/lib/b";','scripts/one.ts':'import x from "@/lib/c";','scripts/two.ts':'readFileSync("lib/a.ts")','scripts/three.ts':'import "./gone";'})){mkdirSync(dirname(join(dir,f)),{recursive:true});writeFileSync(join(dir,f),x)}
 const scripts={'test:canonical':'node --import tsx scripts/one.ts','test:surface':'node scripts/two.ts','test:zoho':'node scripts/three.ts','test:mine':'node scripts/one.ts','test:smart-capture':'bash x'};
 assert.deepEqual(testsFor(dir,scripts,['lib/a.ts']),['test:canonical','test:surface']);
 assert.deepEqual(testsFor(dir,scripts,['scripts/three.ts']),['test:zoho']);assert.deepEqual(testsFor(dir,scripts,['docs/x.md']),[]);
});
