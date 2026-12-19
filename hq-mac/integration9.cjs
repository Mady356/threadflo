// Usage: node integration9.cjs /path/to/Control-Room
// Actual route handlers, SQLite, Git, runner, checks, receipts and replay. The
// CLI providers and PR feed are simulated. No device or external calls.
const fs=require('node:fs'),Module=require('node:module'),path=require('node:path');
process.chdir(path.resolve(process.argv[2]));
const fixture=new Module(path.resolve('scripts/hq9-check.cjs'));
fixture.filename=fixture.id;
fixture.paths=Module._nodeModulePaths(path.dirname(fixture.filename));
const preamble=fs.readFileSync('scripts/test-sessions.cjs','utf8').split(' const jobs={};')[0];
fixture._compile(preamble+'await ('+test.toString()+')({work,uuid,assert},'+JSON.stringify(__dirname)+')})().catch(e=>{console.error(e);process.exitCode=1})',fixture.filename);

async function test({work,uuid,assert},pkg){
 const fs=require('node:fs'),{join}=require('node:path'),{execFileSync}=require('node:child_process');
 const mod=f=>import(require('node:url').pathToFileURL(join(pkg,f+'.mjs')).href);
 const {desk}=await mod('operations'),{batch}=await mod('batch'),{coordinator}=await mod('objective');
 const {autopilot}=await mod('loops'),{outbox}=await mod('sync');
 const tmp=fs.mkdtempSync(join(require('node:os').tmpdir(),'hq-goals-')),repo=join(tmp,'repo');
 const git=(...a)=>execFileSync('git',['-c','core.hooksPath=/dev/null',...a],{cwd:repo,encoding:'utf8'}).trim();
 const first='lib/sales-search.ts',second='lib/sales-variants.ts',other='lib/sales-badges.ts';
 const prompt='Reduce repeated reads when finding available variants.\nPreserve the order of the results.';
 const reason='Search uses fewer reads and the same duplicate scan remains in variant selection.';
 const opportunity='Measure the time needed to load photos separately.';
 const decision='Should a photo stay on this device between sessions?';
 const followUp='Verify the results with a larger catalogue on a test phone.';
 const component='module:sales',goalId='step:sales.select-pieces';
 const original='export function distinct(a:number[]){return a.filter((n,i)=>a.indexOf(n)===i)}\n';
 const patch='export function distinct(a:number[]){return Array.from(new Set(a))}\n';
 const receipts=()=>({claude:{status:'Passed'},codex:{status:'Passed'},cursor:{status:'Passed'}});
 async function scenario(name,{execute=false,starts=6,expected='completed',tasks=execute?1:2}={}){
  // Each scenario has its own owner and disk, as a prior approved draft must
  // prevent a second action on the same revision.
  const owner=uuid(),root=join(tmp,'sessions-'+name),dir=join(tmp,'data-'+name);
  fs.mkdirSync(root);fs.mkdirSync(dir);
  const send=(op,data={},code=200)=>work(op,data,code,owner);
  const grants=[],launches=[],notes=[];
  let refs=[],firstKey,secondKey,otherKey,stopped=false;
  const call=async b=>{
   if(b.op==='macPRs')return {issues:refs};
   const ack=await send(b.op,b);
   if(name==='stop'&&!stopped&&b.op==='mac7LoopStep'&&b.change.insight?.kind==='verified'){
    stopped=true;
    await send('mac7LoopStop',{id:b.id});
   }
   return ack;
  };
  function review(b){
   const pass={sha256:b.sha256,verdict:'pass',summary:'The ordered results match the fixture.',findings:[]};
   const complete={outcome:'completed',reason:'All requested checks now pass.',next:followUp};
   if(name==='repair'&&launches.length===2)return {...pass,verdict:'fix',summary:'The first value is spurious.',
    findings:[{file:first,line:1,issue:'Empty input returns one value.',fix:'Remove the extra element.'}]};
   let next=complete;
   if(b.allowedFiles[0]===first){
    if(['extend','budget','stop','overlap'].includes(name))next={outcome:'extend',target:secondKey,reason,opportunity,decision,next:followUp};
    if(name==='outside')next={outcome:'extend',target:otherKey,reason};
    if(name==='decision')next={outcome:'decision',reason:decision,decision,next:followUp};
    if(name==='diminishing')next={outcome:'diminishing',reason:'Other changes would add cost without a demonstrated gain.'};
    if(name==='overlap')refs=[{number:42,title:'Already under review',body:second}];
   }
   return {...pass,recommendation:next};
  }
  const local={
   revision:()=>git('rev-parse','HEAD'),hasSpace:()=>true,
   probe:names=>Object.fromEntries(names.map(n=>[n,'ready'])),
   linked(brief,base,options){
    return batch({...options,repo,root,brief,base,revision:local.revision,preflight:()=>({base,cli:'mock'}),stop(){},
     launch(b,v,step){
      launches.push({b,review:step.review});
      if(!step.review){
       const source=name==='repair'&&launches.length===1?patch.replace('Array.from(new Set(a))','[0,...new Set(a)]'):patch;
       fs.writeFileSync(join(step.dest,b.allowedFiles[0]),source);
      }
      return {phase:'review',usage:{input:30,output:10},report:step.review?JSON.stringify(review(b)):'CHANGED\nRemoved repeated scans.'};
     }
    });
   }
  };
  const settings={repo,root,dir,local,call,receipts,notify:m=>notes.push(m),wait:async()=>{}};
  const objectives=coordinator(settings),box=outbox(settings);
  const ctl={...settings,objectives,remember:r=>box.add(r)};
  const d=desk(ctl),loop=autopilot({...ctl,desk:d,authorize:a=>grants.push(a),notice:m=>notes.push(m)});
  await send('mac7Scan');await d.house();
  const {loopGoals,scan}=await send('mac7Home');
  assert.equal(scan.version,'9.0.0');
  const goal=loopGoals.find(g=>g.component===component&&g.id===goalId)?.goal;
  assert.ok(goal);
  const key=p=>scan.findings.find(x=>x.path===p&&!x.blocked).key;
  firstKey=key(first);secondKey=key(second);otherKey=key(other);
  assert.equal(scan.findings[0].path,other,'Test requires a tempting unrelated task ranked first');
  const intent={goalId,goal,prompt,autonomy:execute?'execute':'extend',first:firstKey,scope:execute?[firstKey]:[firstKey,secondKey]};
  const policy={base:scan.base,components:[component],tasks,starts,minutes:20,repairs:true,mode:'draft',intent};
  const {loop:pending}=await send('mac7LoopPropose',{id:uuid(),policy});
  assert.equal((await send('mac7LoopRead')).loop,null,'Older runners must not see the goal-linked proposal.');
  assert.equal((await work('mac7LoopRead',{protocol:9},200,'different-owner')).loop,null);
  const change={phase:'watching',message:'Old runner',lease:uuid(),used:0,done:0,unknown:0,known:0,cases:0};
  await send('mac7LoopStep',{id:pending.id,version:pending.updated,change},409);
  const offer=await loop.prepare();
  assert.equal(launches.length,0);
  assert.equal(offer.paths.length,intent.scope.length);
  assert.ok(offer.preview.includes(goal)&&offer.preview.includes(prompt.split('\n')[0]));
  assert.ok(!offer.preview.includes(other));
  const msg=await loop.start(offer.token);
  await assert.rejects(loop.start(offer.token));
  const result=(await send('mac7Home')).loops[0],history=result.insights||[];
  const debug=()=>JSON.stringify({name,msg,phase:result.phase,history,notes:notes.slice(-3)});
  assert.equal(result.id,pending.id);
  assert.deepEqual(result.policy.intent,intent);
  const paths=name==='extend'?[first,second]:[first];
  assert.deepEqual(grants.map(g=>g.path),paths,debug());
  assert.equal(launches.length,name==='repair'?4:2*paths.length,debug());
  assert.ok(launches.length<=starts);
  for(let i=0;i<launches.length;i++){
   const {b,review}=launches[i];
   assert.deepEqual(b.allowedFiles,[paths[name==='repair'?0:Math.floor(i/2)]]);
   assert.deepEqual(b.loop.intent,intent,'Every launch must retain the original prompt and product goal.');
   assert.equal(b.loop.current,b.allowedFiles[0]===first?firstKey:secondKey);
   if(b.allowedFiles[0]===second)assert.ok(b.loop.prior,'Continuation did not receive prior evidence.');
   if(review){
    assert.notEqual(b.provider,launches[i-1].b.provider);
    assert.equal(b.runnerEvidence.sha256,b.sha256);
    assert.equal(b.runnerEvidence.matchedGate,!(name==='repair'&&i===1));
    assert.ok(!b.loop.choices.some(c=>c.key===otherKey));
    if(execute)assert.equal(b.loop.choices.length,0);
   }
  }
  assert.equal(local.revision(),scan.base);
  assert.equal(git('status','--porcelain'),'');
  assert.equal(git('for-each-ref','--format=%(refname:short)','refs/heads'),'main');
  if(name==='stop'){
   assert.ok(stopped);assert.equal(result.phase,'stopped',debug());
  }else{
   assert.equal(result.used,launches.length,debug());
   assert.equal(history.at(-1)?.outcome,expected,debug());
   assert.equal(result.phase,expected==='blocked'?'blocked':'ready',debug());
   if(result.phase==='ready'){
    assert.equal(result.done,paths.length);
    assert.ok(result.cases>=97*result.done);
    assert.equal(history.filter(h=>h.kind==='verified').length,paths.length);
   }
  }
  assert.equal(history.filter(h=>h.kind==='extension').length,Number(name==='extend'),debug());
  if(name==='extend'){
   const ext=history.find(h=>h.kind==='extension');
   assert.equal(ext.target,secondKey);
   assert.equal(ext.reason,reason);
   assert.ok(history.some(h=>h.kind==='opportunity'&&JSON.stringify(h).includes(opportunity)));
   assert.ok(history.some(h=>h.kind==='decision'&&JSON.stringify(h).includes(decision)));
   assert.ok(history.some(h=>h.next===followUp));
  }
  if(name==='repair')assert.ok(history.some(h=>h.kind==='correction'));
  if(name==='budget')assert.ok(history.some(h=>h.kind==='opportunity'));
  console.log('PASS',name,'·',result.phase,'·',launches.length,'simulated starts ·',result.done,'verified tasks');
 }
 try{
  fs.mkdirSync(join(repo,'lib'),{recursive:true});
  git('init','-q','-b','main');
  for(const file of [other,first,second])fs.writeFileSync(join(repo,file),original);
  git('add','lib');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Local scan');
  await scenario('extend');
  await scenario('execute',{execute:true});
  await scenario('complete');
  await scenario('repair',{execute:true});
  await scenario('decision',{expected:'decision'});
  await scenario('diminishing',{expected:'diminishing'});
  await scenario('budget',{starts:2,expected:'budget'});
  await scenario('outside',{expected:'blocked'});
  await scenario('stop');
  await scenario('overlap',{expected:'blocked'});
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
