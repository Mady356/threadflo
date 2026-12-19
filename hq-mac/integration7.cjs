// Run with the matching Control Room checkout. Real D1 routes over disposable SQLite,
// synthetic committed files, mock agent outputs. No provider, merchant or hosted calls.
const fs=require('node:fs'),Module=require('node:module'),p=require('node:path');
const path=p,dir=p.resolve(process.argv[2]);process.chdir(dir);
const fixture=new Module(p.resolve('scripts/hq7-check.cjs'));
fixture.filename=fixture.id;fixture.paths=Module._nodeModulePaths(p.dirname(fixture.filename));
const src=fs.readFileSync('scripts/test-sessions.cjs','utf8').split(' const jobs={};')[0];
fixture._compile(src+'await ('+test.toString()+')({work,cloud,uuid,api,assert,db},'+JSON.stringify(__dirname)+')})().catch(e=>{console.error(e);process.exitCode=1})',fixture.filename);
async function test({work,cloud,uuid,api,assert,db},pkg){
 const fs=require('node:fs'),{join}=require('node:path'),{execFileSync}=require('node:child_process');
 const mod=f=>import(require('node:url').pathToFileURL(join(pkg,f+'.mjs')).href);
 const {desk}=await mod('operations'),{batch}=await mod('batch'),{coordinator}=await mod('objective'),{outbox}=await mod('sync');
 const tmp=fs.mkdtempSync(join(require('node:os').tmpdir(),'hqops-')),repo=join(tmp,'repo'),dir=join(tmp,'data'),root=join(tmp,'sessions');
 for(const p of [repo,root,dir,join(repo,'lib')])fs.mkdirSync(p);
 const git=(...a)=>execFileSync('git',a,{cwd:repo,encoding:'utf8'}).trim();
 const commit=()=>{git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','check')};
 git('init','-q','-b','main');
 const path='lib/orders.ts';
 const original='export function distinct(a:number[]){return a.filter((n,i)=>a.indexOf(n)===i)}\n';
 fs.writeFileSync(join(repo,path),original);commit();
 const base=git('rev-parse','HEAD');
 const receipts=()=>({claude:{status:'Passed'},codex:{status:'Passed'},cursor:{status:'Passed'}});
 let starts=0,bodies=[],events=[],ready=['codex','claude'],refs=[];
 const local={revision:()=>git('rev-parse','HEAD'),hasSpace:()=>true,probe:names=>Object.fromEntries(names.filter(x=>ready.includes(x)).map(n=>[n,'ready'])),
 linked(brief,base,options){return batch({...options,repo,root,brief,base,revision:local.revision,preflight:()=>({base,cli:'fake'}),stop(){},
 launch(b,v,step){starts++;bodies.push(b);
 if(!step.review)fs.writeFileSync(join(step.dest,path),'export function distinct(a:number[]){return Array.from(new Set(a))}\n');
 return {phase:'review',usage:{input:20,output:3},report:step.review?JSON.stringify({sha256:b.sha256,verdict:'pass',summary:'Mock review.',findings:[]}):'CHANGED\nReplaced repeated scans.'}
 }})}};
 const call=async b=>b.op==='macPRs'?{issues:refs}:work(b.op,b);
 const settings={repo,root,dir,local,call,receipts,notify:x=>events.push(x),wait:async()=>{}};
 const c=coordinator(settings),box=outbox(settings);
 const d=desk({...settings,objectives:c,remember:r=>box.add(r)});
 const home=()=>work('mac7Home',{}),row=async id=>(await work('mac7State',{id})).entry;
 try{
 await work('mac7Scan',{});await d.house();
 const board=await home();assert.equal(board.pending,null);assert.equal(board.scan.findings[0].check,'array-reads');
 assert.equal((await work('mac7Home',{},200,'two')).scan,null);
 assert.equal(starts,0);
 const job={kind:'engineering',keys:[board.scan.findings[0].key],base,delay:0,cursor:false,parent:null};
 const id=uuid();
 await work('mac7Add',{job,id});await work('mac7Add',{job,id});await work('mac7Add',{job,id:uuid()},409);
 await work('mac7State',{id},404,'two');
 const stale=await d.prepare();assert.equal(starts,0);
 const cancel=await work('mac7Cancel',{id,version:(await row(id)).updated});
 assert.match(await d.execute(stale.token,false),/connectivity|cancelled|changed/i);assert.equal(starts,0);assert.equal((await row(id)).phase,'cancelled');
 console.log('PASS · scan, generated negative control, deduplication, owner isolation, withdrawal');
 const laterID=uuid();
 await work('mac7Add',{job:{...job,delay:15},id:laterID});
 let wakeups=0;
 const delayed=desk({...settings,objectives:c,remember:r=>box.add(r),wait:async()=>{
  const scheduled=await row(laterID);assert.equal(scheduled.phase,'scheduled');
  await work('mac7Cancel',{id:laterID,version:scheduled.updated});
  wakeups++;
 }});
 const delayedOffer=await delayed.prepare();
 await delayed.execute(delayedOffer.token,false);
 assert.equal(wakeups,1);assert.equal((await row(laterID)).phase,'cancelled');assert.equal(starts,0);
 const orphan=uuid(),lease=uuid();
 await work('mac7Add',{id:orphan,job});
 const held=await work('mac7Step',{id:orphan,version:(await row(orphan)).updated,change:{lease,phase:'running',message:'reserved'}});
 await work('mac7Step',{id:orphan,version:held.entry.updated,change:{lease:uuid(),phase:'running',message:'new device'}},409);
 fs.writeFileSync(join(dir,'operations-pending.json'),JSON.stringify({id:orphan,lease}));
 await d.house();
 assert.equal((await row(orphan)).phase,'blocked');assert.equal(starts,0);
 const changed=uuid();await work('mac7Add',{id:changed,job});
 const approved=await d.prepare();refs=[{issue_number:111,title:'Overlapping change',body:path}];
 await d.execute(approved.token,false);assert.equal((await row(changed)).phase,'blocked');assert.equal(starts,0);
 refs=[];await d.house();
 console.log('PASS · delayed cancellation, interrupted recovery, competing device and new PR after approval');
 const id2=uuid();await work('mac7Add',{job,id:id2});
 ready=['codex'];await assert.rejects(d.prepare(),/independent reviewer/);assert.equal(starts,0);ready=['codex','claude'];
 const offer=await d.prepare();assert.equal(offer.count,1);assert.match(offer.preview,/array-reads/);
 const result=await d.execute(offer.token,false);console.log(result,events.slice(-3));
 assert.equal((await row(id2)).phase,'review');assert.equal(starts,2);
 assert.ok(bodies[0].provider!==bodies[1].provider&&bodies[1].runnerEvidence.matchedGate);
 await assert.rejects(d.execute(offer.token,false));assert.equal(starts,2);assert.equal((await box.flush()).sent,1);
 assert.equal((await home()).runs[0].cases,97);
 console.log('PASS · unavailable agent held, exact routing, Mac approval, reviewer receipt, 97 cases, no repeat dispatch');
 await d.house();const data=await home();
 assert.equal(data.scan.drafts.length,1);assert.match(data.scan.findings[0].blocked,/saved draft/);
 const id3=uuid(),key=data.scan.drafts[0].key;
 await work('mac7Add',{job:{...job,kind:'drafts',keys:[key],parent:id2},id:id3});
 const next=await d.prepare();assert.equal(next.release,true);await d.execute(next.token,false);
 const done=await row(id3);assert.equal(done.phase,'review');assert.equal(done.cases,97);
 assert.ok(fs.existsSync(join(root,'candidate-'+id3,'candidate.patch')));
 const review={id:id3,version:done.updated,artifact:done.artifact,decision:{status:'accepted',application:false,permissions:true,migrations:true,rollback:true,note:'Synthetic fixture'}};
 await work('mac7Decision',review,409);
 review.decision.application=true;
 await work('mac7Decision',{...review,artifact:'a'.repeat(64)},409);
 await work('mac7Decision',review);
 await work('mac7Decision',review,409);
 assert.equal((await row(id3)).decision.status,'accepted');
 console.log('PASS · candidate decision requires correct digest, checks and fresh version');
 assert.equal(git('status','--porcelain'),'');assert.equal(git('rev-parse','HEAD'),base);assert.equal(starts,2);
 console.log('PASS · actual draft candidate, replay, no merchant checkout edits, no additional launches');
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
