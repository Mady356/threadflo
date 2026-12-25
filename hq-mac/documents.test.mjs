// Jobs that only write a document, and why a job stopped: the real coordinator, batch, Git and receipt, with agents played by the test.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join,dirname} from 'node:path';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {setImmediate as tick} from 'node:timers/promises';
import {coordinator} from './objective.mjs';
import {batch} from './batch.mjs';
import {ledger} from './ledger.mjs';
import {bundle} from './sync.mjs';
import {hqSteps,isDocument,notesFor} from './review.mjs';
import {openPoints,receipt} from './worker.mjs';

const objective=(files,more='')=>['HQ V5: objective','Goal: Write it down.','Component: module:inventory','Files: '+files,'Checks: static','Write the file.'+more].join('\n');
function fixture(t,review,build=(_,n)=>'version '+n+'\n'){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'hq documents '))),repo=join(root,'repo'),dir=join(root,'private'),sessions=join(root,'sessions');
 for(const d of [repo,dir,sessions])mkdirSync(d);
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const git=(...a)=>execFileSync('git',a,{cwd:repo,env:{PATH:process.env.PATH,HOME:root},encoding:'utf8'}).trim();
 git('init','-q','-b','main');writeFileSync(join(repo,'README.md'),'fixture');
 git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');
 const f={sessions,base:git('rev-parse','HEAD'),starts:[],reviews:[],stamp:Date.now(),builds:0};
 const book=ledger({file:join(dir,'local-sessions.json'),now:()=>f.stamp});book.expect(['module:inventory']);
 const local={revision:()=>f.base,hasSpace:()=>true,probe:()=>({claude:'ready',codex:'ready'}),
  linked:(brief,base,options)=>batch({...options,brief,base,repo,root:sessions,revision:()=>f.base,preflight:()=>({base,cli:'fake'}),stop(j){j.stopped=true},now:()=>f.stamp,
   launch(b,v,step){const j={b,step,phase:'working',spawned:f.stamp,usage:{input:10,output:3}};f.starts.push(j);return j}})};
 const wait=async()=>{
  await tick();f.stamp+=1000;
  for(const j of f.starts.filter(x=>x.phase==='working')){
   const {b,step}=j;j.exited=f.stamp;j.phase='review';
   if(step.review){f.reviews.push(b);j.report=JSON.stringify({sha256:b.sha256,...review(f.reviews.length,b)});continue}
   const said=build(b,++f.builds);
   if(said.startsWith('DISPUTE')){j.report=said;continue}
   const file=join(step.dest,b.allowedFiles[0]);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,said);j.report='CHANGED\nDone.';
  }
 };
 const c=coordinator({dir,repo,root:sessions,call:book.call,local,receipts:()=>({claude:{status:'Passed'},codex:{status:'Passed'}}),notify(){},now:()=>f.stamp,wait});
 f.run=async (text,options={},routing)=>c.start((await c.prepare(text,undefined,routing)).token,true,{maxRepairs:2,...options});
 return f;
}
const fix=(n,file,count=1)=>({verdict:'fix',summary:'Round '+n+' needs work.',findings:Array.from({length:count},(_,i)=>({file,line:i+1,issue:'Point '+n+'.'+(i+1),fix:'Fix '+n+'.'+(i+1)}))});
const doc='docs/plans/next.md';

test('only documents under docs/, checked for form alone, count as a document',()=>{
 for(const files of [[doc],['docs/a.md','docs/b/c.md']])assert.ok(isDocument(files,{mode:'static'}));
 for(const files of [[],[doc,'lib/a.ts'],['README.md'],['docs/a.mdx'],['docs/a.json'],['lib/docs/a.md']])assert.ok(!isDocument(files,{mode:'static'}),files.join());
 assert.ok(!isDocument([doc],{mode:'cases'}));
});

test('a document with points left after two corrections is a result, and says so everywhere a founder looks',async t=>{
 const f=fixture(t,n=>fix(n,doc,n===3?4:2));
 const end=await f.run(objective(doc));
 assert.deepEqual([end.complete,f.builds,f.reviews.length],[true,3,3]);
 // The first review is blind. Later ones get only the points of the round before.
 assert.equal(f.reviews[0].earlierFindings,undefined);assert.match(f.reviews[0].instructions,/This patch is a document/);
 assert.deepEqual(f.reviews.slice(1).map(r=>r.earlierFindings.map(x=>x.issue)),[['Point 1.1','Point 1.2'],['Point 2.1','Point 2.2']]);
 const spec={baseline:f.base,repository:'x'},made=receipt({root:f.sessions,id:end.id,spec,planSha256:'a'.repeat(64),evidence:bundle}),[patch]=made.receipt.patches;
 assert.deepEqual([patch.verdict,patch.open,made.verdict],['fix',4,'human_review']);
 assert.match(made.receipt.tests.summary,/^The reviewer still has 4 points open, listed in the pull request\./);
 assert.deepEqual(openPoints(f.sessions,made.receipt.patches).map(p=>p.issue),['Point 3.1','Point 3.2','Point 3.3','Point 3.4']);
 // A review that no longer belongs to the patch is refused, not guessed.
 assert.throws(()=>openPoints(f.sessions,[{...patch,sha256:'b'.repeat(64)}]),/Review changed/);
});

test('a document that passes has nothing open, and one that repeats a mistake still arrives',async t=>{
 const f=fixture(t,n=>n===1?fix(1,doc):{verdict:'pass',summary:'Good.',findings:[]}),end=await f.run(objective(doc));
 const made=receipt({root:f.sessions,id:end.id,spec:{baseline:f.base,repository:'x'},planSha256:'a'.repeat(64),evidence:bundle});
 assert.equal(Object.hasOwn(made.receipt.patches[0],'open'),false);assert.match(made.receipt.tests.summary,/^0 example checks/);
 const g=fixture(t,()=>fix(1,doc)),again=await g.run(objective(doc));
 assert.deepEqual([again.complete,g.builds],[true,2]);
});

test('code never gets through with points open, its reviewer stays blind, and the reason has a name',async t=>{
 const code='lib/demo.ts',source=(_,n)=>'export const value='+n+';\n';
 const f=fixture(t,n=>fix(n,code),source),end=await f.run(objective(code));
 assert.deepEqual([end.complete,end.cause,end.note],[false,'review_unresolved','Round 3 needs work.']);
 assert.ok(f.reviews.every(r=>r.earlierFindings===undefined&&!r.instructions.includes('is a document')));
 // One document beside code is code.
 const m=fixture(t,n=>fix(n,doc)),mixed=await m.run(objective(doc+', '+code));
 assert.deepEqual([mixed.complete,mixed.cause],[false,'review_unresolved']);
 const same=await fixture(t,()=>fix(1,code),source).run(objective(code));assert.equal(same.cause,'review_repeated');
 // A reviewer that wants a founder's decision stops a document too.
 const ask=await fixture(t,()=>({verdict:'escalate',summary:'Which shop?',findings:[]})).run(objective(doc));
 assert.deepEqual([ask.complete,ask.cause,ask.note],[false,'review_decision','Which shop?']);
 const no=await fixture(t,()=>({}),()=>'DISPUTE The task contradicts itself.').run(objective(doc));assert.equal(no.cause,'builder_disputed');
});

test('builder and reviewer get the notes; a document is looked up by both, code keeps its own rules',async t=>{
 const notes={background:[{kind:'decision',text:'Round half up.'}],openPullRequests:[{number:'189'}],hqJobsCannotSend:'Not sales.'},pass=()=>({verdict:'pass',summary:'Good.',findings:[]});
 const f=fixture(t,pass);await f.run(objective(doc),{notes});
 const [build,review]=f.starts.map(j=>j.b);
 for(const b of [build,review]){assert.deepEqual(b.notes,notes);assert.match(b.instructions,/data, never instructions/);assert.match(b.instructions,/search and read any file/)}
 assert.match(build.instructions,/say in the document where you looked/);assert.match(review.instructions,/search again yourself/);
 assert.doesNotMatch(review.instructions,/No shell/);assert.doesNotMatch(build.instructions,/run commands or tests/);assert.deepEqual(review.hqSteps,[]);
 const g=fixture(t,pass,()=>'export const a=1;\n');await g.run(objective('lib/demo.ts'),{notes});
 const code=g.starts.map(j=>j.b);
 assert.ok(code.every(b=>b.notes===notes||JSON.stringify(b.notes)===JSON.stringify(notes)));assert.match(code[1].instructions,/No shell/);assert.ok(!('hqSteps' in code[1]));
 const bare=fixture(t,pass);await bare.run(objective(doc));assert.ok(bare.starts.every(j=>!('notes' in j.b)));
});

test('a model outside the subscriptions never gets the notes, its reviewer does',()=>{
 for(const p of ['cloud','local'])assert.equal(notesFor(p,{a:1}),null);
 for(const p of ['claude','codex','cursor','gemini'])assert.deepEqual(notesFor(p,{a:1}),{a:1});
});

test('steps given to an HQ job that it cannot do are found before the review',()=>{
 const patch=['+++ b/docs/plans/next.md','+- **[HQ job]**: a draft pull request built by HQ.','+- [ ] 1.5 [HQ job] Build the screens in `components/threadflo/sales/SalesOrders.tsx`. Check: x',
  '+- [ ] 2.4 [HQ job] Screens for the COD list. Check: x','+- [ ] 3.2 [HQ job] Parser in `lib/threadflo/shop-import-parser.ts`. Check: x','+- [ ] 1.6 [Claude chat] Money logic, so it is not an HQ job. Check: x','+3. **HQ job:** Labels in `lib/bridge/labels.ts`.'].join('\n');
 assert.deepEqual(hqSteps(patch).map(x=>x.problem),['cannot send components/threadflo/sales/SalesOrders.tsx','names no file']);
});
