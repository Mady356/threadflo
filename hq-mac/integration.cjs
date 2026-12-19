// Usage: node integration.cjs /path/to/a/trusted/HQ-v8-checkout
// Reuse the checkout's own in-memory route harness, with no server or credentials.
const fs=require('fs'),path=require('path'),Module=require('module');
if(!process.argv[2])throw Error('Supply a trusted HQ v8 source checkout');
process.chdir(process.argv[2]);
const src=fs.readFileSync('scripts/test-sessions.cjs','utf8');
if(!src.includes(' const jobs={};'))throw Error('Expected HQ v8 session harness');
const fixture=new Module(path.resolve('scripts/check-v1.cjs'));
fixture.filename=fixture.id;fixture.paths=Module._nodeModulePaths(path.dirname(fixture.filename));
fixture._compile(src.split(' const jobs={};')[0]+'await ('+exercise.toString()+')('+JSON.stringify(__dirname)+',api,work)})().catch(e=>{console.error(e);process.exitCode=1})',fixture.filename);
async function exercise(dir,api,work){
 const {spawn,execFileSync}=require('node:child_process');
 const {createInterface}=require('node:readline');
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'agent verification '));
 const repo=path.join(root,'repo'),bin=path.join(root,'bin');
 fs.mkdirSync(repo);fs.mkdirSync(bin);
 const config=path.join(root,'Library/Application Support/Threadflo HQ');fs.mkdirSync(config,{recursive:true});
 fs.mkdirSync(path.join(root,'.claude-threadflo-hq'),{mode:0o700});
 const env={CLAUDE_CODE_USE_BEDROCK:'1',ANTHROPIC_API_KEY:'fake',CLAUDE_CONFIG_DIR:'/wrong',HOME:root,HQ_BRANCH:'demo',PATH:bin+':/usr/bin:/bin',TMPDIR:root};
 const git=(...args)=>execFileSync('git',args,{cwd:repo,env,encoding:'utf8'}).trim();
 git('init','-q','-b','demo');git('remote','add','origin','https://github.com/Mady356/threadflo.git');
 fs.writeFileSync(path.join(repo,'private.txt'),'fixture owner data');git('add','private.txt');
 git('-c','user.name=Fixture','-c','user.email=local@example.invalid','commit','-qm','fixture');
 const hash=git('rev-parse','HEAD');
 for(const cli of ['codex','cursor-agent','claude']){
  const file=path.join(bin,cli);
  fs.writeFileSync(file,'#!'+process.execPath+'\n'+
  '('+fake.toString()+')('+JSON.stringify(cli)+')',{mode:0o700});
 }
 function fake(cli){
  const fs=require('fs'),a=process.argv.slice(2),home=process.env.HOME;
  if(process.env.CLAUDE_CODE_USE_BEDROCK||process.env.ANTHROPIC_API_KEY||process.env.CLAUDE_CONFIG_DIR!==(cli==='claude'?home+'/.claude-threadflo-hq':undefined))process.exit(25);
  if(a.includes('--help'))return console.log('Cursor --list-models --workspace --trust --ignore-user-config --ephemeral --sandbox --disable --print --mode --setting-sources --strict-mcp-config --tools --permission-mode --no-session-persistence --output-format --disallowedTools');
  if(a.includes('--list-models'))return console.log('Available models: demo');
  if(a.includes('--version'))return console.log('1.2.3');
  if(a.includes('status')){
   if(cli==='claude'){
    console.error('simulated CLI warning');
    return console.log(JSON.stringify({configDirectory:process.env.CLAUDE_CONFIG_DIR,loggedIn:true,apiProvider:fs.existsSync(home+'/bedrock')?'bedrock':'firstParty',authMethod:fs.existsSync(home+'/bedrock')?'third_party':fs.existsSync(home+'/api')?'api_key':'claude.ai'}));
   }
   return console.log('Logged in using ChatGPT');
  }
  if(fs.existsSync('.git')){
   const {execFileSync}=require('child_process');
   const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
   if(git('remote')||a.includes('--force')||a.includes('--trust'))process.exit(8);
   const prompt=cli==='cursor-agent'?fs.readFileSync(a.at(-1).split(' ')[1],'utf8'):fs.readFileSync(0,'utf8');
   if(prompt.includes('-v4.mjs')||prompt.includes('-v5.mjs')){
    const b=JSON.parse(prompt.slice(prompt.indexOf('\n')+1));
    const file=b.allowedFiles[0],left=file.includes('available');
    const builder=left||file.includes('pending-v5')?'claude':'codex';
    let result;
    if(b.sha256){
     if(b.patchText!==fs.readFileSync(b.diffFile,'utf8')||cli===builder||!fs.existsSync(b.diffFile)||git('diff','--cached','--name-only')!==file)process.exit(46);
     result=JSON.stringify({sha256:b.sha256,verdict:'pass',summary:'Read independently.',findings:[]});
    }else{
     if(cli!==builder||b.assignedSources.length!==1||b.assignedSources[0].path!==file||b.assignedSources[0].exists!==false)process.exit(47);
     fs.mkdirSync('hq-checks',{recursive:true});
     fs.writeFileSync(file,'export function '+(left?'available':file.includes('reserved-v5')?'sellable':'pending')+'(a,b){return a-b}\n');
     result='CHANGED\nBuilt the requested helper.';
    }
    fs.appendFileSync(home+'/v4log',cli+' '+(b.sha256?'review':'build')+'\n');
    if(cli==='codex'){
     console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:12,output_tokens:4}}));
     fs.writeFileSync(a[a.indexOf('-o')+1],result);
    }else console.log(JSON.stringify({result,subtype:'success',total_cost_usd:0.02,usage:{input_tokens:10,output_tokens:2}}));
    return;
   }
   if(prompt.includes('receipt-v3.mjs')){
    const b=JSON.parse(prompt.slice(prompt.indexOf('\n')+1));
    const file='hq-checks/receipt-v3.mjs',src=fs.readFileSync(file,'utf8'),bad=src.includes('received >= ordered');
    if(cli==='codex'){
     if(!a.includes('read-only')||!b.diffFile||b.feedback||!fs.existsSync(b.diffFile)||git('diff','--cached','--name-only')!==file)process.exit(21);
     const finding={file,line:7,issue:'rejects full receipts',fix:'allow equality'};
     fs.writeFileSync(a[a.indexOf('-o')+1],JSON.stringify({sha256:b.sha256,summary:'Checked full receipt',verdict:bad?'fix':'pass',findings:bad?[finding]:[]}));
    }else{
     if(b.assignedSources[0].content!==src||cli!=='claude'||!bad||!a.includes('acceptEdits')||b.feedback.findings[0].line!==7||!b.feedback.failedChecks)process.exit(22);
     fs.writeFileSync(file,src.replace('received >= ordered','received > ordered'));
     console.log(JSON.stringify({result:'CHANGED\nHandled full receipt.',subtype:'success'}));
    }
    fs.appendFileSync(home+'/stages',cli+' '+(cli==='claude'?'fix':'review')+'\n');
    return;
   }
   const review=prompt.includes('Read-only independent review.');
   if(!prompt.includes('synthetic partial receipt'))process.exit(9);
   const result=review?'Independent synthetic review complete.':'Built synthetic fixture.';
   if(review){
    const patch=fs.readdirSync('.').find(name=>name.startsWith('HQ-review-')&&name.endsWith('.patch'));
    if(!patch||!prompt.includes(patch)||!fs.readFileSync(patch,'utf8').includes('+export const pending=2;'))process.exit(14);
    if(cli==='codex'&&!a.includes('read-only')||cli==='claude'&&(!a.includes('Read,Glob,Grep')||a.includes('acceptEdits'))||
       cli==='cursor-agent'&&(!a.includes('ask')||!a.includes('enabled')))process.exit(10);
    if(!prompt.includes('Built synthetic fixture.')||!prompt.includes(git('write-tree')))process.exit(11);
    if(fs.readFileSync('inventory.js','utf8')!=='export const pending=2;\n'||git('diff','--cached','--name-only')!=='inventory.js')process.exit(12);
   }else{
    if(cli==='cursor-agent'||fs.existsSync('inventory.js'))process.exit(13);
    fs.writeFileSync('inventory.js','export const pending=2;\n');
    if(cli==='codex')console.log(JSON.stringify({type:'item.completed',item:{type:'command_execution',command:'node --test',exit_code:0}}));
   }
   fs.appendFileSync(home+'/stages',cli+' '+(review?'review':'build')+'\n');
   if(cli==='codex')fs.writeFileSync(a[a.indexOf('-o')+1],result);
   else console.log(JSON.stringify({result,subtype:'success'}));
   return;
  }
  if(cli==='cursor-agent'){
   if(!a.includes('--trust')||fs.realpathSync(a[a.indexOf('--workspace')+1])!==fs.realpathSync(process.cwd())||!a.includes('enabled')||a.includes('--force')||a.includes('--approve-mcps'))process.exit(9);
   console.log('Tip: start your Cursor CLI with agent');
  }
  const prompt=cli==='cursor-agent'?a.at(-1):fs.readFileSync(0,'utf8');
  if(!prompt.startsWith('Synthetic arithmetic check.')||fs.readdirSync('.').length||prompt.includes('fixture owner data'))process.exit(5);
  if(cli==='codex'&&!a.includes('read-only')||cli==='cursor-agent'&&!a.includes('ask')||cli==='claude'&&!a.includes('--max-turns'))process.exit(6);
  fs.appendFileSync(home+'/calls',cli+'\n');
  const [o,r,b]=prompt.match(/ordered (\d+) caps, received (\d+) and returned (\d+)/).slice(1).map(Number);
  const result=prompt.match(/line (\w+)/)[1]+' AVAILABLE='+(r-b)+' PENDING='+(o-r);
  if(cli==='codex')fs.writeFileSync(a[a.indexOf('-o')+1],result);
  else console.log(JSON.stringify({result,subtype:'success'}));
 }
 const swift=fs.readFileSync(path.join(dir,'main.swift'),'utf8');
 const script=swift.split('web.callAsyncJavaScript("""')[1].split('"""')[0];
 const run=new (async()=>{}).constructor('payload','location','fetch',script);
 const origin='https://threadflo-hq.advikharlalka.chatgpt.site';
 const post=(url,opt)=>api.POST(new Request(origin+url,{...opt,headers:{...opt.headers,origin,'oai-authenticated-user-id':'one'}}));
 assert.equal((await run({op:'pickup'},{origin:'https://invalid.example'},()=>assert.fail())).status,401);
 const proc=spawn(process.execPath,[path.join(dir,'service.mjs')],{env,cwd:repo,stdio:['pipe','pipe','inherit']});
 const send=obj=>proc.stdin.write(JSON.stringify(obj)+'\n');
 const timer=setTimeout(()=>proc.kill('SIGKILL'),300000);
 const quick=process.argv.includes('--objective-only');
 const sequence=['bedrock','api','codex','cursor','claude','repeat'];
 let started='',id='',phase=[],passes=0;
 const jobs=[['codex','cursor'],['claude','codex'],['codex','claude'],['claude','cursor'],['cursor','saved'],['claude','drill'],['claude','batch']];
 let rowId,expected=[],lastDraft,done=0,firstId,claims=new Map();
 async function next(){
  if(!jobs.length)return false;
  const [provider,reviewer]=jobs.shift();
  const request=reviewer==='batch'?swift.split('case "Two-task drill":')[1].split('"""')[1].trim().replace(/^ +/gm,''):reviewer==='drill'?'HQ V3: receipt drill with codex':(reviewer==='saved'?lastDraft:'HQ V2: review with '+reviewer)+'\nReview synthetic partial receipt.';
  rowId=crypto.randomUUID();firstId??=rowId;
  const name=p=>p==='cursor'?'cursor-agent':p;
  if(reviewer==='drill')expected.push('codex review','claude fix','codex review');
  else if(reviewer!=='saved')expected.push(name(provider)+' build',name(reviewer)+' review');
  else expected.push('cursor-agent review');
  await work('brief',{id:rowId,component:'module:purchase',provider,request});
  return true;
 }
 const arm={token:crypto.randomUUID(),limit:1};
 const v4={token:crypto.randomUUID(),batch:true,tasks:2,limit:1,cursor:false};
 let paused=false,disarmed=false;
 function tick(){send({enabled:['codex','claude','cursor'],handoffs:true,...(done===5?{v3:arm}:done===6?{v3:v4}:{})})}

 fs.writeFileSync(path.join(root,'bedrock'),'');
 try{
  send({enabled:[]});
  for await(const line of createInterface({input:proc.stdout})){
   const {n,body,state,outcome,checks}=JSON.parse(line);
   if(JSON.parse(line).disarmed)disarmed=true;
   if(JSON.parse(line).paused)paused=true;
   if(body){
    if(rowId&&body.op==='claim')claims.set(body.id,body.claim);
    if(rowId&&body.op==='progress')assert.equal(claims.get(body.id),body.claim);
    if(rowId&&body.op==='brief'&&done<7)assert.fail('No child assignments allowed');
    if(body.op==='progress')phase.push(body.phase);
    if(body.op==='brief'&&done<7)assert.equal(body.id,id);
    const r=await run(body,{origin},post);assert.equal(r.status,200,JSON.stringify(r));
    if(body.op==='records'&&!body.objectiveCheck)assert.equal(r.data.sessions.length,1);
    send({n,...r});continue;
   }
   if(outcome){
    if(started==='bedrock'){
     assert.match(outcome,/Bedrock/);assert.equal((await work('queue')).rows.length,0);fs.unlinkSync(path.join(root,'bedrock'));
     fs.writeFileSync(path.join(root,'api'),'');
     console.log('PASS · Bedrock blocked before creating a task');
    }else if(started==='api'){
     assert.match(outcome,/API key/);assert.equal((await work('queue')).rows.length,0);fs.unlinkSync(path.join(root,'api'));
     console.log('PASS · API key blocked before creating a task');
    }else if(started==='repeat'){
     assert.match(outcome,/24 hours/);console.log('PASS · repeated CLI request rejected');
     if(quick){
      rowId=crypto.randomUUID();done=7;send({objectivePreview:fs.readFileSync(path.join(dir,'drill.txt'),'utf8')});continue;
     }
     await next();tick();continue;
    }else{
     assert.equal(outcome,'Passed',started+': '+outcome);
     assert.equal(checks[started].base,hash);
     const row=(await work('records',{component:'technology:agents'})).sessions.find(x=>x.id===id);
     assert.equal(row.state,'review');assert.equal(row.provider,started);assert.equal(row.agent,'mac');
     assert.match(row.result,/Exact comparison passed/);assert.deepEqual(phase,['testing','review']);
     console.log('PASS · '+started+' · v8 API → claim → testing → simulated CLI → review → exact readback');
     passes++;
    }
    started='';
   }
   if(done===7){
    const msg=JSON.parse(line);
    if(msg.objectiveOffer){
     const {jobs,token,count}=msg.objectiveOffer;
     assert.equal(jobs.length,2);assert.equal(count,3);
     assert.equal((await work('queue')).rows.length,quick?3:10);
     send({objectiveStart:token,repairs:false});
    }
    if(msg.objectiveEnd){
     assert.equal(msg.objectiveEnd,'Founder review',JSON.stringify(msg));
     const folder=path.join(root,'Threadflo-HQ-sessions','objective-'+msg.reportId);
     const summary=JSON.parse(fs.readFileSync(path.join(folder,'objective.json')));
     assert.equal(summary.runs.length,2);
     assert.equal(summary.combined.cases,9);
     assert.equal(summary.cap,6);
     assert.deepEqual(summary.runs.map(x=>x.ledger.length),[4,2]);
     assert.ok(summary.runs.every(x=>x.confirmed&&x.phase==='review'));
     for(const r of summary.runs){
      const item=(await work('records',{component:r.component})).sessions.find(s=>s.id===r.id);
      assert.equal(item.result,r.summary);assert.equal(item.state,'review');
     }
     assert.equal(fs.existsSync(path.join(config,'objective-pending.json')),false);
     assert.ok(fs.existsSync(path.join(folder,'Report.txt')));
     assert.ok(fs.existsSync(path.join(folder,'Follow-up.txt')));
     assert.ok(summary.runs.flatMap(x=>x.ledger).every(x=>x.spawned&&x.exited>=x.spawned));
     console.log('PASS · V5 preview → 2 HQ components → 3 exact patches → 6 CLI starts → 9 combined cases → 2 matching readbacks');
     const {outbox}=await import(require('node:url').pathToFileURL(path.join(dir,'sync.mjs')));
     const archive=path.join(root,'Threadflo-HQ-sessions');
     const box=outbox({dir:config,root:archive,call:async body=>{
      const result=await run(body,{origin},post);
      assert.equal(result.status,200,JSON.stringify(result));return result.data
     }});
     box.discover();assert.deepEqual(await box.flush(),{sent:2,failed:0});
     box.discover();assert.deepEqual(await box.flush(),{sent:0,failed:0});
     for(const r of summary.runs){
      const k={component:r.component,id:summary.id};
      const feed=(await work('records',k)).companion;
      assert.equal(feed.length,1);assert.equal(feed[0].state,'review');
      assert.ok(feed[0].rounds.every(t=>!t.patch));
      const raw=(await work('macRead',k)).run;
      assert.ok(raw.rounds.every(t=>t.patch.startsWith('diff --git ')));
      assert.equal((await work('macRead',k,200,'two')).run,null);
     }
     console.log('PASS · Mac outbox → owner private review → exact patch readback → no duplicate delivery');
     done++;break;
    }
    continue;
   }
   if(rowId&&state){
    if(done===5&&state.startsWith('V3'))console.log('HQ',state);
    assert.doesNotMatch(state,/Disconnected|mismatch|closed/);
    if(/ · (blocked|review)$/.test(state)){
     const list=(await work('records',{component:'module:purchase'})).sessions;
     const row=list.find(x=>x.id===rowId);
     assert.equal(row.state,'review',JSON.stringify(row));
     if(done===5){
      assert.equal(disarmed,true);
      assert.match(row.result,/630 failed \/ 42917/);
      assert.match(row.result,/0 failed \/ 42917/);
      assert.match(row.result,/3 CLI starts/);
      assert.equal(fs.readFileSync(path.join(root,'stages'),'utf8').trim(),expected.join('\n'));
      console.log('PASS · V3 drill · real JavaScriptCore, 630 failures → correction → fresh review → 0 failures, confirmed HQ readback and disarm');
      done++;await next();tick();continue;
     }
     if(done===6){
      assert.equal(paused,true);
      assert.match(row.result,/4\/8 CLI starts/);
      assert.match(row.result,/Estimated compute value .*0.04/);
      assert.match(row.result,/44 in \/ 12 out/);
      const folder=path.join(root,'Threadflo-HQ-sessions',rowId);
      const s=JSON.parse(fs.readFileSync(path.join(folder,'v4.json')));
      assert.equal(s.ledger.length,4);
      assert.equal(s.children.length,2);
      for(const t of s.children)assert.equal(t.snapshot.rounds[0].tests.count,3);
      assert.deepEqual(fs.readFileSync(path.join(root,'v4log'),'utf8').trim().split('\n').sort(),['claude build','claude review','codex build','codex review']);
      console.log('PASS · V4 Mac menu template → one HQ claim, two independent drafts, six checks, cross-review, usage receipt, confirmed readback and pause');
      done++;
      send({enabled:[]});
      send({objectivePreview:fs.readFileSync(path.join(dir,'drill.txt'),'utf8')});continue;
     }
     assert.match(row.result,/Independent synthetic review complete/);
     assert.ok(row.result.includes(hash));
     if(firstId===rowId){lastDraft=row.result.split('\n').at(-1);assert.match(row.result,/nonzero exits: 0/)}
     const saved=path.join(root,'Threadflo-HQ-sessions',rowId);
     assert.ok(fs.existsSync(path.join(saved,'review.json')));
     assert.equal(fs.readFileSync(path.join(root,'stages'),'utf8').trim(),expected.join('\n'));
     done++;
     console.log('PASS · V2 '+(done===5?'saved Codex draft':row.provider)+' / '+row.result.match(/Independent review · (\w+)/)[1]+' · exact staged snapshot, readback #'+done);
     if(!(await next()))break;
    }
    setTimeout(tick,100);continue;
   }
   if(state==='Connected · pickup paused'&&!started){
    started=sequence.shift();phase=[];id=crypto.randomUUID();
    send({verify:['bedrock','api','repeat'].includes(started)?'claude':started,id});
   }
  }
  assert.equal(passes,3);assert.equal(sequence.length,0);
  assert.equal(done,8);assert.equal(claims.size,quick?2:9);assert.equal((await work('queue')).rows.length,quick?5:12);
  assert.equal(fs.readFileSync(path.join(root,'calls'),'utf8'),'codex\ncursor-agent\nclaude\n');
  assert.equal(git('status','--porcelain'),'');
  assert.equal(fs.existsSync(path.join(config,'verification-pending.json')),false);
 }finally{clearTimeout(timer);proc.kill('SIGKILL');fs.rmSync(root,{recursive:true,force:true})}
}
