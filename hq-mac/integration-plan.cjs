// Drive a real Mac service process against the HQ API + MCP, in a disposable home.
const fs=require('fs'),path=require('path'),Module=require('module');
const dir=path.resolve(process.argv[2]);process.chdir(process.argv[3]);
const fixture=new Module(path.resolve('scripts/hq-check.cjs'));
fixture.filename=fixture.id;fixture.paths=Module._nodeModulePaths(path.dirname(fixture.filename));
const src=fs.readFileSync('scripts/test-sessions.cjs','utf8').split(' const jobs={};')[0];
fixture._compile(src+'await ('+test.toString()+')({work,cloud,uuid,api,assert},'+JSON.stringify(dir)+')})().catch(e=>{console.error(e);process.exitCode=1})',fixture.filename);
async function test({work,cloud,uuid,api,assert},pkg){
 const fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process');
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hq-plan-')),repo=path.join(root,'repo'),config=path.join(root,'Library/Application Support/Threadflo HQ');
 fs.mkdirSync(config,{recursive:true});fs.mkdirSync(path.join(repo,'lib/server'),{recursive:true});
 const git=(...args)=>execFileSync('git',args,{cwd:repo});
 git('init','-q','-b','test');git('remote','add','origin','git@github.com:Mady356/threadflo.git');
 fs.writeFileSync(path.join(repo,'lib/server/product-media.ts'),'export async function legacyMediaForAuthorizedProducts(){return new Map([["x",[]]])}');
 git('add','lib');git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','fixture');
 fs.writeFileSync(path.join(config,'verification.json'),JSON.stringify(['claude','codex'].map(provider=>({provider,status:'Passed'}))));
 const component='module:inventory',id=uuid();
 await cloud('prepare_mac_plan',{component,id,goal:'Speed up inventory photo lookups'});
 const swift=fs.readFileSync(path.join(pkg,'main.swift'),'utf8');
 const script=swift.split('web.callAsyncJavaScript("""')[1].split('"""')[0];
 const run=new (async()=>{}).constructor('payload','location','fetch',script);
 const origin='https://threadflo-hq.advikharlalka.chatgpt.site';
 const post=(url,opt)=>api.POST(new Request(origin+url,{...opt,headers:{...opt.headers,origin,'oai-authenticated-user-id':'one'}}));
 const child=spawn(process.execPath,[path.join(pkg,'service.mjs')],{cwd:repo,env:{HOME:root,HQ_BRANCH:'test',PATH:'/usr/bin:/bin'},stdio:['pipe','pipe','inherit']});
 const send=msg=>child.stdin.write(JSON.stringify(msg)+'\n');
 const timer=setTimeout(()=>child.kill(),20000);let done=false,selected=false;
 try{
  send({enabled:[],privateSync:true});
  for await(const line of require('readline').createInterface({input:child.stdout})){
   const m=JSON.parse(line);
   if(m.body){
    assert.ok(['macNext','pickup','macPRs','macPlan','macSelected','ratings','records'].includes(m.body.op));
    const r=m.body.op==='macPRs'?{status:200,data:{result:{structuredContent:{issues:[]}}}}:await run(m.body,{origin},post);
    assert.equal(r.status,200,JSON.stringify(r));send({n:m.n,...r});
   }
   if(m.syncState?.includes('Plan ready')&&!selected){
    const row=(await cloud('read_component',{component})).companion[0];
    assert.equal(row.starts,2);assert.equal(row.maximum,6);assert.match(row.text,/lib\/server\/product-media.ts/);
    await work('macPick',{id,component});selected=true;send({planPreview:true});
   }
   if(m.objectiveOffer){
    assert.equal(m.objectiveOffer.count,1);
    await work('macCancel',{component,id});send({objectiveStart:m.objectiveOffer.token,repairs:false})
   }
   if(m.objectiveEnd){
    assert.match(m.objectiveEnd,/Select a fresh plan/);
    assert.equal((await work('queue')).rows.length,0);done=true;
    console.log('PASS · goal via HQ → signed-in API → service scan → plan readback → Mac preview → withdrawal blocked execution with zero assignments.');break;
   }
  }
  assert.ok(done)
 }finally{clearTimeout(timer);child.kill();fs.rmSync(root,{force:true,recursive:true})}
}
