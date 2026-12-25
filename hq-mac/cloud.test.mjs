// Offline. The open model in the cloud: argv and settings per service, the key's
// one path, routing for the open-model setting, the sensitive-path guard, the
// free-tier limit, and the per-job usage summary. Pure functions: no CLI, no network.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {backends,backendNames,usableBackends,cloudArgs,cloudEnv,cloudFlags,cloudSafe,sentTo,validAccount,validCloudModel,validKey} from './cloud.mjs';
import {localArgs,localLimits,repairsFor,startMinutes} from './local.mjs';
import {exhaustion,usageBook,exhaustedEvent,unknownMs} from './exhaustion.mjs';
import {safeReason} from './diagnostics.mjs';
import {plannerArgs,plannerProviders} from './planning.mjs';
import {coordinator} from './objective.mjs';
import {usageSummary,usageFormat,tierOf} from './usage.mjs';
import {packetPlan,plannedPlan,assign,team,defaultTeam,participants,openModels,jobUsage,Refuse} from './worker.mjs';

const base='1'.repeat(40);
const repository='https://github.com/Mady356/threadflo.git';
const drill=readFileSync(new URL('./drill.txt',import.meta.url),'utf8').trim();
const simpleDrill=drill.replace(/^(Checks: .*)$/gm,'$1\nDifficulty: simple');
const mixed=simpleDrill.replace('Difficulty: simple\n','');// the first task is hard again
const packetFor=(objective,pinned=['module:inventory','module:purchase'])=>({goal:randomUUID(),
 spec:{objective,priority:'normal',baseline:base,repository,ref:base,policy:'offline-internal-v1'},
 knowledge:{session:randomUUID(),pinned:{components:pinned}}});
const hostile='--yolo -c sandbox_mode="danger-full-access" $(touch PWNED)';
const key='sk-or-v1-TESTKEY'+'0123456789abcdef'.repeat(3);
const cloud={builders:['claude','codex'],planner:'codex',openModel:'openrouter',localModel:'qwen2.5-coder:32b',openrouterModel:'qwen/qwen3-coder:free'};
const env={base,repository};

test('the cloud model runs through the Codex sandbox on a fixed service address, and only builds',()=>{
 const result='/tmp/x/result.txt',model='qwen/qwen3-coder:free';
 const provider=['-c','model_provider="hqopenrouter"','-c','model_providers.hqopenrouter.name="OpenRouter"',
  '-c','model_providers.hqopenrouter.base_url="https://openrouter.ai/api/v1"','-c','model_providers.hqopenrouter.env_key="OPENROUTER_API_KEY"',
  '-c','model_providers.hqopenrouter.wire_api="responses"','-c','shell_environment_policy.inherit="core"','-c','shell_environment_policy.ignore_default_excludes=false','-m',model];
 const build=cloudArgs('build',{backend:'openrouter',model,result});
 assert.deepEqual(build,['exec','--ignore-user-config','--disable','hooks','--ephemeral',...provider,
  '--sandbox','workspace-write','-c','sandbox_workspace_write.network_access=false','--json','-o',result,'-']);
 assert.deepEqual(cloudArgs('check',{backend:'openrouter',model,result}),['exec','--skip-git-repo-check','--ignore-user-config','--disable','hooks','--ephemeral',...provider,
  '--sandbox','read-only','-o',result,'-']);
 // The sandbox flags are the local builder's: the same list once the provider flags are taken out of both.
 const sandbox=args=>args.slice(args.indexOf('--sandbox'));
 assert.deepEqual(sandbox(build),sandbox(localArgs('build',{model:'qwen2.5-coder:32b',result})));
 assert.deepEqual(build.slice(0,5),localArgs('build',{model:'qwen2.5-coder:32b',result}).slice(0,5));
 // No review or planning role. The planner list never includes it.
 for(const role of ['read','review','plan'])assert.throws(()=>cloudArgs(role,{backend:'openrouter',model,result}),/only builds/);
 assert.throws(()=>plannerArgs('cloud',{result}));
 assert.ok(!plannerProviders.includes('cloud')&&!plannerProviders.includes('local'));
 // Every flag passed is one the CLI must list.
 for(const flag of build.filter(a=>a.startsWith('-')&&a!=='-'&&a!=='-o'))assert.ok(flag==='-c'||cloudFlags.includes(flag),flag);
 // The address is fixed per service in code. Only OpenRouter can be used through Codex today.
 assert.deepEqual(backendNames,['openrouter','cloudflare']);assert.deepEqual(usableBackends,['openrouter']);
 assert.equal(new URL(backends.openrouter.base()).host,'openrouter.ai');assert.equal(backends.openrouter.base('evil.example'),'https://openrouter.ai/api/v1');
 // Cloudflare: refused with the reason, whatever the model or account.
 const account='0123456789abcdef0123456789abcdef';
 assert.throws(()=>cloudArgs('build',{backend:'cloudflare',model:'@cf/qwen/qwen2.5-coder-32b-instruct',account,result}),/Cloudflare Workers AI cannot be used yet/);
 assert.equal(new URL(backends.cloudflare.base(account)).host,'api.cloudflare.com');
 assert.equal(backends.cloudflare.base(account),'https://api.cloudflare.com/client/v4/accounts/'+account+'/ai/v1');
 // An account id is 32 hex characters. Anything else never reaches a URL.
 for(const bad of ['','x'.repeat(32),account.toUpperCase(),account+'0',account.slice(1),'../'+account.slice(3),account+'/../x','evil.example/'+account,undefined,null,32])
  {assert.equal(validAccount(bad),false,String(bad));assert.throws(()=>backends.cloudflare.base(bad))}
 assert.throws(()=>cloudArgs('build',{backend:'elsewhere',model,result}),/Unknown cloud service/);
 assert.throws(()=>cloudArgs('build',{backend:'openrouter',model,result:'relative.txt'}));
});

test('a cloud model is a plain model id of its service: flags, paths, URLs and server text are refused',()=>{
 const result='/tmp/x/result.txt';
 for(const good of ['qwen/qwen3-coder:free','deepseek/deepseek-chat-v3.1:free','meta-llama/llama-3.3-70b-instruct:free','openai/gpt-oss-20b'])assert.equal(validCloudModel('openrouter',good),true,good);
 for(const bad of [hostile,'-m','--oss','-c model_provider="openai"','qwen3-coder','Qwen/qwen3-coder','/etc/passwd','../x/y','a/../b','a/b/..','a//b','qwen/ qwen','qwen/qwen3 coder',
  'https://evil.example/v1','qwen/qwen3-coder"','qwen/qwen3\ncoder','@cf/qwen/x','a/'+'b'.repeat(96),'',undefined,null,7,['qwen/qwen3-coder:free']])
  {assert.equal(validCloudModel('openrouter',bad),false,String(bad));assert.throws(()=>cloudArgs('build',{backend:'openrouter',model:bad,result}))}
 assert.equal(validCloudModel('openrouter','a/'+'b'.repeat(94)),true);
 for(const good of ['@cf/qwen/qwen2.5-coder-32b-instruct','@cf/openai/gpt-oss-120b'])assert.equal(validCloudModel('cloudflare',good),true,good);
 for(const bad of [hostile,'qwen/qwen3-coder:free','@cf/qwen','@cf/../x','@cf/qwen/x/y','@cf/Qwen/x','@hf/qwen/x','@cf/qwen/x:free',' @cf/qwen/x','@cf/qwen/--oss '])assert.equal(validCloudModel('cloudflare',bad),false,String(bad));
 assert.equal(validCloudModel('elsewhere','qwen/qwen3-coder:free'),false);assert.equal(validCloudModel('__proto__','a/b'),false);
});

test('the key reaches one child as the environment variable env_key names, and nothing else',()=>{
 const clean={PATH:'/bin',HOME:'/h'};
 assert.deepEqual(cloudEnv(clean,'openrouter',key),{PATH:'/bin',HOME:'/h',OPENROUTER_API_KEY:key});
 assert.deepEqual(clean,{PATH:'/bin',HOME:'/h'});
 // The argv names the variable and never holds its value.
 const args=cloudArgs('build',{backend:'openrouter',model:'qwen/qwen3-coder:free',result:'/tmp/x/r.txt'});
 assert.ok(args.includes('model_providers.hqopenrouter.env_key="OPENROUTER_API_KEY"')&&!JSON.stringify(args).includes(key));
 // What counts as a key: printable, no spaces, a sensible length. Anything else is "no key".
 for(const bad of ['','short','has space in the key value','x'.repeat(513),'line\nbreak-in-the-key-value',undefined,null,42,{key}])
  {assert.equal(validKey(bad),false,String(bad));assert.throws(()=>cloudEnv(clean,'openrouter',bad),/No cloud model key/)}
 assert.throws(()=>cloudEnv(clean,'cloudflare',key));assert.throws(()=>cloudEnv(clean,'elsewhere',key));
 // HQ refuses any plan, event or receipt that holds something shaped like this key (profiles.mjs containsPrivateMaterial).
 assert.match(key,/sk-[A-Za-z0-9_-]{24,}/);
});

test('the open-model setting: off, local or a cloud service; simple tasks only, a subscription reviews, hard tasks never leave the subscriptions',()=>{
 assert.deepEqual(openModels,['off','local','openrouter']);
 assert.deepEqual(defaultTeam,{builders:['claude','codex'],planner:'codex',openModel:'off',localModel:'qwen2.5-coder:32b',openrouterModel:'qwen/qwen3-coder:free'});
 assert.deepEqual(team(cloud),cloud);
 assert.deepEqual(team({...cloud,openrouterModel:hostile}),{...cloud,openrouterModel:'qwen/qwen3-coder:free'});
 assert.equal(team({...cloud,openModel:'cloudflare'}).openModel,'off');
 assert.deepEqual(participants(team(cloud)),['claude','codex','cloud']);
 assert.deepEqual(participants(team({...cloud,openModel:'local'})),['claude','codex','local']);
 assert.deepEqual(participants(team({...cloud,openModel:'off'})),['claude','codex']);
 const plan=packetPlan(packetFor(mixed),{...env,team:cloud});
 assert.deepEqual(plan.tasks.map(t=>[t.difficulty,t.builder,t.reviewer]),[['hard','claude','codex'],['simple','cloud','codex'],['simple','cloud','claude']]);
 // Each names who takes over: a subscription that does not review the task. A hard task has no backup.
 assert.deepEqual(plan.tasks.map(t=>t.backup),[undefined,'claude','codex']);
 // The cloud model never reviews, and every task it builds has a subscription reviewer.
 assert.ok(plan.tasks.every(t=>!['cloud','local'].includes(t.reviewer)&&['claude','codex','gemini'].includes(t.reviewer)&&t.reviewer!==t.builder));
 // The plan says which service gets code, and the smaller limits.
 assert.deepEqual(plan.openModel,{backend:'openrouter',model:'qwen/qwen3-coder:free'});
 assert.deepEqual(plan.limits,{sessions:'2',tasks:'3',starts:'6',maxStarts:'22',corrections:'2',minutes:'45',cloudCorrections:'1',cloudMinutes:'10',backupCorrections:'1'});
 assert.equal(plan.localModel,undefined);assert.equal(plan.unavailable,undefined);
 assert.deepEqual(Object.keys(plan),['format','base','key','goal','objective','tasks','limits','boundary','openModel']);
 assert.equal(sentTo(plan.openModel),'Simple tasks are sent to OpenRouter (qwen/qwen3-coder:free). Free tiers may log prompts.');
 assert.deepEqual([repairsFor('cloud',2),repairsFor('cloud',0),startMinutes('cloud'),localLimits.corrections],[1,0,10,1]);
 // The same objective per setting: off and local name no cloud service at all.
 const off=packetPlan(packetFor(mixed),{...env,team:{...cloud,openModel:'off'}});
 assert.deepEqual(off.tasks.map(t=>t.builder),['claude','codex','claude']);assert.equal(off.openModel,undefined);assert.equal(off.limits.cloudCorrections,undefined);
 const local=packetPlan(packetFor(mixed),{...env,team:{...cloud,openModel:'local'}});
 assert.deepEqual(local.tasks.map(t=>t.builder),['claude','local','local']);assert.equal(local.openModel,undefined);assert.equal(local.localModel,'qwen2.5-coder:32b');
 // A planned prose goal carries the same fields.
 const p=plannedPlan(packetFor('Fix the copy on the inventory checks.'),{...env,team:cloud},{text:mixed,provider:'claude'});
 assert.deepEqual(p.openModel,plan.openModel);assert.equal(p.tasks[1].builder,'cloud');assert.equal(p.limits.planningStarts,'1');
 // A hard task needs two subscriptions. The cloud model never stands in for one.
 const refused=(objective,t,unavailable)=>{try{packetPlan(packetFor(objective),{...env,team:t,unavailable})}catch(e){assert.ok(e instanceof Refuse);return e.reason}return 'planned'};
 assert.equal(refused(mixed,cloud,['codex']),'subscriptions_exhausted');
 // All simple, one subscription left: the cloud model builds, the subscription reviews everything.
 assert.deepEqual(packetPlan(packetFor(simpleDrill),{...env,team:cloud,unavailable:['codex']}).tasks.map(t=>[t.builder,t.reviewer]),[['cloud','claude'],['cloud','claude'],['cloud','claude']]);
 // Nobody is left to take over from it, so the plan names nobody.
 const alone=packetPlan(packetFor(simpleDrill),{...env,team:cloud,unavailable:['codex']});
 assert.ok(alone.tasks.every(t=>!Object.hasOwn(t,'backup')));assert.deepEqual([alone.limits.maxStarts,alone.limits.backupCorrections],['12',undefined]);
 // With Cursor on this Mac, Cursor takes over: it builds and does not review here.
 assert.deepEqual(packetPlan(packetFor(simpleDrill),{...env,team:{...cloud,builders:['claude','cursor']}}).tasks.map(t=>[t.builder,t.backup,t.reviewer]),Array(3).fill(['cloud','cursor','claude']));
 assert.equal(refused(simpleDrill,cloud,['claude','codex']),'subscriptions_exhausted');
});

test('the cloud free tier at its limit: simple tasks fall back to the subscriptions, and the plan says so; never the reverse',()=>{
 const plan=packetPlan(packetFor(mixed),{...env,team:cloud,unavailable:['cloud']});
 assert.deepEqual(plan.tasks.map(t=>[t.difficulty,t.builder,t.reviewer]),[['hard','claude','codex'],['simple','codex','claude'],['simple','claude','codex']]);
 assert.deepEqual(plan.unavailable,['cloud']);assert.equal(plan.openModel,undefined);assert.equal(plan.limits.cloudCorrections,undefined);assert.equal(plan.limits.maxStarts,'18');
 // Re-derived from the plan's own record after the limit resets: the same plan.
 assert.deepEqual(packetPlan(packetFor(mixed),{...env,team:cloud,unavailable:plan.unavailable}).tasks,plan.tasks);
 // With a subscription out as well, both are named.
 const three={...cloud,builders:['claude','codex','gemini']};
 const both=packetPlan(packetFor(mixed),{...env,team:three,unavailable:['codex','cloud']});
 assert.deepEqual(both.unavailable,['cloud','codex']);assert.ok(both.tasks.every(t=>!['cloud','codex'].includes(t.builder)&&t.reviewer!=='codex'));
 // No simple task in the plan: the limit changed nothing, so the plan does not mention it.
 assert.equal(packetPlan(packetFor(drill),{...env,team:cloud,unavailable:['cloud']}).unavailable,undefined);
 // The cloud is not this Mac's open model: its limit is not this plan's business.
 assert.equal(packetPlan(packetFor(mixed),{...env,team:{...cloud,openModel:'local'},unavailable:['cloud']}).unavailable,undefined);
 // Never the reverse: with every subscription out, nothing is planned, cloud or not.
 assert.throws(()=>packetPlan(packetFor(mixed),{...env,team:cloud,unavailable:['claude','codex']}),e=>e instanceof Refuse&&e.reason==='subscriptions_exhausted');
});

test('nothing on the sensitive list goes to a cloud service, even if a task were somehow marked simple',async t=>{
 const paths=['lib/financial-records.ts','lib/inventory/stock.ts','lib/auth-access.ts','supabase/hq/003_worker.sql','lib/server/x.ts','app/api/sales/route.ts','package.json','app/login/page.tsx'];
 for(const path of paths){
  assert.equal(cloudSafe('simple',[path]),false,path);
  // compile() would already have made this hard. Here it arrives marked simple anyway.
  const tasks=[{difficulty:'simple',files:[path]},{difficulty:'simple',files:['components/Hero.tsx']}];
  const routed=assign(tasks,cloud);
  assert.deepEqual(tasks.map(x=>[x.difficulty,x.builder,x.reviewer]),[['hard','claude','codex'],['simple','cloud','codex']],path);
  assert.deepEqual(routed.used,{local:false,cloud:true});
 }
 assert.equal(cloudSafe('simple',['components/Hero.tsx','components/Hero.test.tsx']),true);
 for(const [level,files] of [['hard',['a.mjs']],['simple',['a.mjs','b.mjs','c.mjs']],['simple',[]],['simple',null],[undefined,['a.mjs']]])assert.equal(cloudSafe(level,files),false);
 // With every subscription but one out, a sensitive "simple" task is refused rather than sent to the cloud.
 assert.throws(()=>assign([{difficulty:'simple',files:['lib/auth-access.ts']}],cloud,['codex']),e=>e instanceof Refuse&&e.reason==='subscriptions_exhausted');
 // The runner checks again: a routing that gives the cloud a hard task is refused before any start.
 const top=mkdtempSync(join(tmpdir(),'hq cloud '));t.after(()=>rmSync(top,{recursive:true,force:true}));
 const dir=join(top,'private'),root=join(top,'sessions');mkdirSync(dir);mkdirSync(root);
 const ready={claude:{status:'Passed'},codex:{status:'Passed'},cloud:{status:'Passed'}};
 const c=coordinator({dir,root,repo:top,local:{revision:()=>base,hasSpace:()=>true},receipts:()=>ready,notify(){},
  call:async q=>q.op==='ratings'?[{component:'module:inventory',name:'Inventory'},{component:'module:purchase',name:'Purchase'}]:{sessions:[]}});
 const route=builders=>builders.map((builder,k)=>({builder,reviewer:k%2?'claude':'codex'}));
 await assert.rejects(c.prepare(mixed,undefined,route(['cloud','cloud','cloud'])),/The cloud model builds simple tasks only\./);
 await assert.rejects(c.prepare(mixed,undefined,[{builder:'claude',reviewer:'codex'},{builder:'cloud',reviewer:'cloud'},{builder:'cloud',reviewer:'codex'}]),/Incomplete workforce plan\./);
 // A backup is a subscription that does not review the task, and only an open model has one.
 for(const [k,backup] of [[1,'claude'],[1,'cloud'],[1,'someone'],[0,'gemini']])
  await assert.rejects(c.prepare(mixed,undefined,route(['claude','cloud','cloud']).map((r,i)=>i===k?{...r,backup}:r)),/Incomplete workforce plan\./);
 const offer=await c.prepare(mixed,undefined,route(['claude','cloud','cloud']).map((r,i)=>i===1?{...r,backup:'codex'}:r));
 assert.equal(offer.count,3);
});

const now=new Date(2026,11,20,15,0,0).getTime();
test('the free-tier limit: a 429 or a quota message from the cloud service, with its reset time when it gives one',t=>{
 // As Codex 0.179.0 surfaces a provider's 429, and as OpenRouter words it.
 assert.deepEqual(exhaustion('cloud','{"type":"error","message":"exceeded retry limit, last status: 429 Too Many Requests"}',now),{provider:'cloud'});
 const reset=now+5*3600000;
 assert.deepEqual(exhaustion('cloud','unexpected status 429 Too Many Requests: {"error":{"code":429,"message":"Rate limit exceeded: free-models-per-day","metadata":{"headers":{"X-RateLimit-Reset":"'+reset+'"}}}}',now),{provider:'cloud',until:reset});
 assert.deepEqual(exhaustion('cloud','x-ratelimit-reset: '+Math.floor(reset/1000)+'\nRate limit exceeded',now),{provider:'cloud',until:Math.floor(reset/1000)*1000});
 assert.deepEqual(exhaustion('cloud','Rate limit exceeded. Please try again in 20.5s',now),{provider:'cloud',until:now+20500});
 assert.deepEqual(exhaustion('cloud','429 Too Many Requests · Retry-After: 90',now),{provider:'cloud',until:now+90000});
 assert.deepEqual(exhaustion('cloud','Quota exceeded. Check your plan and billing details.',now),{provider:'cloud'});
 assert.deepEqual(exhaustion('cloud','{"error":{"metadata":{"error_type":"rate_limit_exceeded"}}}',now),{provider:'cloud'});
 // A reset time in the past or more than eight days away is not trusted: 60 minutes instead.
 assert.deepEqual(exhaustion('cloud','429 Too Many Requests X-RateLimit-Reset: '+(now-1000),now),{provider:'cloud'});
 assert.deepEqual(exhaustion('cloud','429 Too Many Requests retry after 900 hours',now),{provider:'cloud'});
 assert.equal(unknownMs,60*60000);
 // Not the limit: a bad key, a missing model, an outage, or a model's own words about limits on a subscription.
 for(const text of ['401 Unauthorized: No auth credentials found','404 Not Found: No endpoints found for qwen/qwen3-coder:free','502 Bad Gateway','Missing environment variable: `OPENROUTER_API_KEY`','CLI exited with code 1',"You've hit your usage limit"])
  assert.equal(exhaustion('cloud',text,now),null,text);
 // A plain 429 is still not exhaustion for a subscription.
 for(const p of ['codex','claude','gemini','local','cursor'])assert.equal(exhaustion(p,'exceeded retry limit, last status: 429 Too Many Requests',now),null,p);
 assert.deepEqual(exhaustedEvent({provider:'cloud',until:reset}),{provider:'cloud',until:new Date(reset).toISOString()});
 for(const label of ['Free-tier limit reached','Add a cloud model key first'])assert.equal(safeReason(label),label);
 // The record on this Mac keeps it like a subscription: provider and time only.
 const dir=mkdtempSync(join(tmpdir(),'hq cloud usage '));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let clock=now;const file=join(dir,'hq-usage.json'),book=usageBook({file,now:()=>clock});
 book.record({provider:'cloud',until:reset,text:'never kept',key});book.record({provider:'claude'});
 assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),{cloud:{at:now,until:reset},claude:{at:now,until:null}});
 assert.deepEqual(Object.keys(book.active()).sort(),['claude','cloud']);
 assert.deepEqual(book.lines(),['Cloud model · free-tier limit reached until 20:00','Claude Code · out of tokens (reset time unknown, checking again after 16:00)']);
 clock=reset+1;assert.deepEqual(usageBook({file,now:()=>clock}).active(),{});
 book.record({provider:'cloud'});assert.deepEqual(book.lines(),['Cloud model · free-tier limit reached (reset time unknown, checking again after 21:00)']);
 book.clear('cloud');assert.deepEqual(book.active(),{});
});

// Ledgers as objective.json keeps them: one run per component, tasks numbered inside it.
const ids=[randomUUID(),randomUUID()];
const groups=[{id:ids[0],component:'module:inventory',offset:0},{id:ids[1],component:'module:purchase',offset:2}];
const start=(task,provider,role,ms,usage)=>({task,provider,role,started:1000,finished:1000+ms+50,spawned:1010,exited:1010+ms,outcome:'review',...(usage?{usage}:{})});
test('the usage summary: per task and role, bounded, tokens null when the CLI did not report them',()=>{
 const runs=[{id:ids[0],ledger:[start(1,'claude','build',61000,{input:1200,output:300,usd:0.0421}),start(1,'codex','review',30400,{input:900,output:80}),
   start(2,'cloud','build',125000,{input:2100,output:650}),start(2,'codex','review',20000,{input:400,output:50}),
   // A correction: the cloud builder again (this start reported nothing), then the reviewer again.
   start(2,'cloud','build',40000),start(2,'codex','review',10000,{input:300,output:40})]},
  {id:ids[1],ledger:[start(1,'local','build',300000),start(1,'claude','review',15000,{input:500,output:60,usd:0.01})]}];
 const s=usageSummary({groups,runs,planning:{provider:'gemini',seconds:42,usage:{input:800,output:200}},models:{cloud:'qwen/qwen3-coder:free',local:'qwen2.5-coder:32b'}});
 assert.equal(s.format,usageFormat);
 assert.deepEqual(s.rows,[
  {task:null,role:'planner',provider:'gemini',model:null,tier:'subscription',starts:1,seconds:42,input:800,output:200,reported:1},
  {task:1,role:'builder',provider:'claude',model:null,tier:'subscription',starts:1,seconds:61,input:1200,output:300,reported:1,usdEstimate:0.0421},
  {task:1,role:'reviewer',provider:'codex',model:null,tier:'subscription',starts:1,seconds:30,input:900,output:80,reported:1},
  // Two starts, one reported: the sums cover that one, and `reported` says so.
  {task:2,role:'builder',provider:'cloud',model:'qwen/qwen3-coder:free',tier:'cloud-free',starts:2,seconds:165,input:2100,output:650,reported:1},
  {task:2,role:'reviewer',provider:'codex',model:null,tier:'subscription',starts:2,seconds:30,input:700,output:90,reported:2},
  // The second component's task 1 is the objective's task 3. Ollama reported no tokens: null, never a guess.
  {task:3,role:'builder',provider:'local',model:'qwen2.5-coder:32b',tier:'local',starts:1,seconds:300,input:null,output:null,reported:0},
  {task:3,role:'reviewer',provider:'claude',model:null,tier:'subscription',starts:1,seconds:15,input:500,output:60,reported:1,usdEstimate:0.01}]);
 assert.deepEqual(s.totals,{starts:9,seconds:643,input:6200,output:1380,reported:7,usdEstimate:0.0521});
 assert.deepEqual([tierOf('cloud'),tierOf('local'),tierOf('codex'),tierOf('gemini')],['cloud-free','local','subscription','subscription']);
 // Nobody reported tokens or a cost: null totals and no USD field at all. No price is ever worked out.
 const quiet=usageSummary({groups,runs:[{id:ids[0],ledger:[start(1,'cloud','build',5000),start(1,'codex','review',5000)]}],models:{cloud:'qwen/qwen3-coder:free'}});
 assert.deepEqual(quiet.totals,{starts:2,seconds:10,input:null,output:null,reported:0});
 assert.ok(quiet.rows.every(r=>r.input===null&&r.output===null&&!Object.hasOwn(r,'usdEstimate')));
 // Half a report is no report: both counts or neither. Negative, fractional and text values are ignored.
 const odd=usageSummary({groups,runs:[{id:ids[0],ledger:[start(1,'codex','build',1000,{input:10}),start(1,'claude','review',1000,{input:-4,output:2,usd:-1}),start(2,'codex','build',1000,{input:'9',output:1.5,usd:'2'})]}]});
 assert.ok(odd.rows.every(r=>r.input===null&&r.output===null&&r.reported===0&&!Object.hasOwn(r,'usdEstimate')));
 // A start still running has no end time: zero seconds, not a guess.
 assert.equal(usageSummary({groups,runs:[{id:ids[0],ledger:[{task:1,provider:'codex',role:'build',started:1000}]}]}).rows[0].seconds,0);
 // Nothing ran: no summary.
 assert.equal(usageSummary({groups,runs:[]}),null);assert.equal(usageSummary(),null);assert.equal(usageSummary({groups,runs:[{id:ids[0],ledger:[{task:0,provider:'codex'},{provider:'codex'},{task:1,provider:'--oss'}]}]}),null);
 // Bounded: at most sixteen rows whatever the ledger holds, and well inside one HQ event (4,096 bytes).
 const many=usageSummary({groups,runs:[{id:ids[0],ledger:Array.from({length:400},(_,i)=>start(1+i%40,['claude','codex','gemini'][i%3],i%2?'review':'build',1000,{input:999999,output:999999,usd:1.23456}))}],
  models:{cloud:'m'.repeat(500)}});
 assert.equal(many.rows.length,16);assert.ok(JSON.stringify(many).length<3600,String(JSON.stringify(many).length));
 // The worst real case: four tasks, both roles, a planner, long model names.
 const full=usageSummary({groups:[{id:ids[0],offset:0}],planning:{provider:'claude',seconds:600,usage:{input:9999999,output:9999999,usd:99.9999}},models:{cloud:'a/'+'b'.repeat(94)},
  runs:[{id:ids[0],ledger:[1,2,3,4].flatMap(n=>[start(n,'cloud','build',600000,{input:9999999,output:9999999,usd:99.9999}),start(n,'claude','review',600000,{input:9999999,output:9999999,usd:99.9999})])}]});
 assert.equal(full.rows.length,9);assert.ok(JSON.stringify(full).length<3000,String(JSON.stringify(full).length));
});

test('a job\'s usage is read from its saved run; an unreadable or private record gives none',t=>{
 const root=mkdtempSync(join(tmpdir(),'hq cloud job '));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const id=randomUUID(),file=join(root,'objective-'+id,'objective.json');
 mkdirSync(join(root,'objective-'+id));
 const plan={openModel:{backend:'openrouter',model:'qwen/qwen3-coder:free'}};
 writeFileSync(file,JSON.stringify({id,plan:{groups},runs:[{id:ids[0],ledger:[start(1,'cloud','build',9000,{input:10,output:5}),start(1,'codex','review',4000)]}]}));
 const u=jobUsage({root,id,plan,planning:{provider:'codex',seconds:7}});
 assert.deepEqual(u.rows.map(r=>[r.task,r.role,r.provider,r.model,r.tier,r.seconds,r.input]),[[null,'planner','codex',null,'subscription',7,null],[1,'builder','cloud','qwen/qwen3-coder:free','cloud-free',9,10],[1,'reviewer','codex',null,'subscription',4,null]]);
 assert.deepEqual(u.totals,{starts:3,seconds:20,input:10,output:5,reported:1});
 assert.equal(jobUsage({root,id:randomUUID(),plan}),null);
 // A model name that trips HQ's private-text screen is never sent: no summary rather than a refused receipt.
 assert.equal(jobUsage({root,id,plan:{openModel:{backend:'openrouter',model:'x/sk-'+'a'.repeat(30)}}}),null);
 writeFileSync(file,JSON.stringify({id:randomUUID(),plan:{groups},runs:[]}));
 assert.equal(jobUsage({root,id,plan}),null);
});
