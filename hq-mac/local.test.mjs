// Offline. The local model's argv and settings, difficulty, routing and the
// out-of-tokens detection, as pure functions. No CLI, no Ollama, no network.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {localArgs,localEnv,localFlags,validModel,defaultModel,ollamaPort,pulled,localLimits,repairsFor,startMinutes} from './local.mjs';
import {difficulty,sensitive} from './difficulty.mjs';
import {exhaustion,usageBook,exhaustedEvent,unknownMs} from './exhaustion.mjs';
import {classify,safeReason} from './diagnostics.mjs';
import {compile} from './objective.mjs';
import {plannerArgs,planPrompt,plannerProviders} from './planning.mjs';
import {packetPlan,plannedPlan,team,defaultTeam,participants,Refuse} from './worker.mjs';

const base='1'.repeat(40);
const repository='https://github.com/Mady356/threadflo.git';
const drill=readFileSync(new URL('./drill.txt',import.meta.url),'utf8').trim();
// The drill with each task marked simple. Its files are single, small and not sensitive.
const simpleDrill=drill.replace(/^(Checks: .*)$/gm,'$1\nDifficulty: simple');
const packetFor=(objective,pinned=['module:inventory','module:purchase'])=>({goal:randomUUID(),
 spec:{objective,priority:'normal',baseline:base,repository,ref:base,policy:'offline-internal-v1'},
 knowledge:{session:randomUUID(),pinned:{components:pinned}}});
const hostile='--yolo -c sandbox_mode="danger-full-access" $(touch PWNED)';
const local={builders:['claude','codex'],planner:'codex',openModel:'local',localModel:'qwen2.5-coder:32b',openrouterModel:'qwen/qwen3-coder:free'};

test('the local model runs through the Codex sandbox, on Ollama, and only builds',()=>{
 const result='/tmp/x/result.txt';
 assert.deepEqual(localArgs('build',{model:'qwen2.5-coder:32b',result}),['exec','--ignore-user-config','--disable','hooks','--ephemeral',
  '--oss','--local-provider','ollama','-m','qwen2.5-coder:32b','--sandbox','workspace-write','-c','sandbox_workspace_write.network_access=false','--json','-o',result,'-']);
 assert.deepEqual(localArgs('check',{model:'llama3.1',result}),['exec','--skip-git-repo-check','--ignore-user-config','--disable','hooks','--ephemeral',
  '--oss','--local-provider','ollama','-m','llama3.1','--sandbox','read-only','-o',result,'-']);
 // No review or planning role. The planner list never includes it.
 for(const role of ['read','review','plan'])assert.throws(()=>localArgs(role,{model:defaultModel,result}));
 assert.throws(()=>plannerArgs('local',{result}));
 assert.ok(!plannerProviders.includes('local'));
 // A model is a plain tag. Server text, flags, paths and URLs never reach argv.
 for(const bad of [hostile,'-m','--oss','Qwen','../x','a/b','qwen 32b','http://x',':latest','x'.repeat(65),'',undefined,'a..b'])
  {assert.equal(validModel(bad),false,String(bad));assert.throws(()=>localArgs('build',{model:bad,result}))}
 for(const good of ['qwen2.5-coder:32b','llama3.1','deepseek-coder-v2:16b','gpt-oss:20b'])assert.equal(validModel(good),true,good);
 assert.throws(()=>localArgs('build',{model:defaultModel,result:'relative.txt'}));
 // Every flag passed is one the CLI must list.
 for(const flag of localArgs('build',{model:defaultModel,result}).filter(a=>a.startsWith('-')&&a!=='-'&&a!=='-c'&&a!=='-o'))assert.ok(localFlags.includes(flag),flag);
 // Loopback only. A test may move the port, never the host.
 assert.deepEqual(localEnv({PATH:'/bin'},{}),{PATH:'/bin',CODEX_OSS_BASE_URL:'http://127.0.0.1:11434/v1'});
 assert.equal(localEnv({},{THREADFLO_HQ_OLLAMA_PORT:'40123'}).CODEX_OSS_BASE_URL,'http://127.0.0.1:40123/v1');
 for(const port of ['80','evil.example:1','99999','','1234x'])assert.equal(ollamaPort({THREADFLO_HQ_OLLAMA_PORT:port}),11434,port);
 assert.equal(pulled(['qwen2.5-coder:32b'],'qwen2.5-coder:32b'),true);
 assert.equal(pulled(['llama3.1:latest'],'llama3.1'),true);
 assert.equal(pulled(['qwen2.5-coder:7b'],'qwen2.5-coder:32b'),false);
 assert.deepEqual([repairsFor('local',2),repairsFor('claude',2),repairsFor('local',0),startMinutes('local'),startMinutes('codex')],[1,2,0,10,15]);
});

test('difficulty: the planner proposes, the files can only make it harder',()=>{
 assert.equal(difficulty('simple',['hq-checks/available-v5.mjs']),'simple');
 assert.equal(difficulty('simple',['components/Hero.tsx','components/Hero.test.tsx']),'simple');
 for(const proposed of ['hard','easy','',undefined,'SIMPLE '])assert.equal(difficulty(proposed,['a.mjs']),'hard',String(proposed));
 // More than two files, or money, stock, tax, sign-in, migrations, server routes or settings.
 assert.equal(difficulty('simple',['a.mjs','b.mjs','c.mjs']),'hard');
 for(const path of ['lib/financial-records.ts','lib/inventory/stock.ts','components/VoucherForm.tsx','lib/auth-access.ts','supabase/hq/003_worker.sql',
  'lib/server/x.ts','app/api/sales/route.ts','package.json','lib/gst-rates.ts','lib/migrate/run.ts','lib/purchase-invoices.ts','app/login/page.tsx'])
  {assert.equal(sensitive(path),true,path);assert.equal(difficulty('simple',[path]),'hard',path)}
 // compile() reads the line, keeps it out of the agent's request, and forces hard where the files say so.
 const c=compile(simpleDrill,base);
 assert.deepEqual(c.groups.flatMap(g=>g.tasks.map(t=>t.difficulty)),['simple','simple','simple']);
 assert.ok(c.groups.every(g=>!g.request.includes('Difficulty')));
 // The same objective without the lines compiles to the same requests and key: only difficulty differs.
 const plain=compile(drill,base);
 assert.equal(plain.key,c.key);
 assert.deepEqual(plain.groups.flatMap(g=>g.tasks.map(t=>t.difficulty)),['hard','hard','hard']);
 const forced=compile(simpleDrill.replace('Files: hq-checks/available-v5.mjs','Files: lib/inventory/available.mjs'),base);
 assert.deepEqual(forced.groups.flatMap(g=>g.tasks.map(t=>t.difficulty)),['hard','simple','simple']);
 const wide=compile(simpleDrill.replace('Files: hq-checks/pending-v5.mjs','Files: hq-checks/a.mjs, hq-checks/b.mjs, hq-checks/c.mjs').replace(/Checks: \{"fn":"pending".*$/m,'Checks: static'),base);
 assert.equal(wide.groups.at(-1).tasks[0].difficulty,'hard');
 assert.equal(compile(simpleDrill.replace('Difficulty: simple','Difficulty: trivial'),base).groups[0].tasks[0].difficulty,'hard');
 // A Difficulty line anywhere else is refused, like the other header lines.
 assert.throws(()=>compile(drill.replace('No imports.','No imports.\nDifficulty: simple'),base),/Each task needs/);
 // The planner is told the rule, and that unsure means hard.
 const prompt=planPrompt({prose:'x',components:['module:inventory'],base});
 assert.match(prompt,/Difficulty: simple or hard/);assert.match(prompt,/When unsure, write hard\./);
 assert.match(prompt,/more than two files, money, prices, stock, tax, sign-in or access, database migrations or schema/);
});

test('routing: simple tasks to the local model with a subscription reviewer, hard tasks to subscriptions only',()=>{
 const env={base,repository};
 const mixed=simpleDrill.replace('Difficulty: simple\n','');// the first task is hard again
 const plan=packetPlan(packetFor(mixed),{...env,team:local});
 assert.deepEqual(plan.tasks.map(t=>[t.difficulty,t.builder,t.reviewer]),[['hard','claude','codex'],['simple','local','codex'],['simple','local','claude']]);
 // The local model never reviews, and every task it builds has a subscription reviewer.
 assert.ok(plan.tasks.every(t=>t.reviewer!=='local'&&['claude','codex','gemini'].includes(t.reviewer)&&t.reviewer!==t.builder));
 assert.equal(plan.localModel,'qwen2.5-coder:32b');
 assert.deepEqual(plan.limits,{sessions:'2',tasks:'3',starts:'6',maxStarts:'22',corrections:'2',minutes:'45',localCorrections:'1',localMinutes:'10',backupCorrections:'1'});
 assert.equal(plan.unavailable,undefined);
 // Off (the default): nothing changes, every existing plan and digest stays the same.
 assert.deepEqual(packetPlan(packetFor(simpleDrill),{...env,team:{...local,openModel:'off'}}).tasks.map(t=>t.builder),['claude','codex','claude']);
 const before=packetPlan(packetFor(drill),env);
 assert.equal(before.localModel,undefined);assert.equal(before.limits.localCorrections,undefined);assert.equal(before.limits.maxStarts,'18');
 assert.deepEqual(Object.keys(before),['format','base','key','goal','objective','tasks','limits','boundary']);
 // Out of tokens: planned around, and recorded in the plan so the approval shows it.
 const around=packetPlan(packetFor(mixed),{...env,team:{...local,builders:['claude','codex','gemini']},unavailable:['codex']});
 assert.deepEqual(around.tasks.map(t=>[t.builder,t.reviewer]),[['claude','gemini'],['local','gemini'],['local','claude']]);
 assert.deepEqual(around.unavailable,['codex']);
 // A subscription outside this Mac's team is not mentioned.
 assert.equal(packetPlan(packetFor(drill),{...env,unavailable:['gemini']}).unavailable,undefined);
 const refused=(objective,t,unavailable)=>{try{packetPlan(packetFor(objective),{...env,team:t,unavailable})}catch(e){assert.ok(e instanceof Refuse);return e.reason}return 'planned'};
 // A hard task needs two subscriptions. The local model never stands in for one.
 assert.equal(refused(mixed,local,['codex']),'subscriptions_exhausted');
 assert.equal(refused(drill,defaultTeam,['claude']),'subscriptions_exhausted');
 // All simple, local on, one subscription left: it reviews everything.
 const one=packetPlan(packetFor(simpleDrill),{...env,team:local,unavailable:['codex']});
 assert.deepEqual(one.tasks.map(t=>[t.builder,t.reviewer]),[['local','claude'],['local','claude'],['local','claude']]);
 assert.equal(refused(simpleDrill,local,['claude','codex']),'subscriptions_exhausted');
 // A planned prose goal carries the same fields.
 const p=plannedPlan(packetFor('Fix the copy on the inventory checks.'),{...env,team:local},{text:mixed,provider:'claude'});
 assert.equal(p.localModel,'qwen2.5-coder:32b');assert.equal(p.limits.planningStarts,'1');assert.equal(p.tasks[1].builder,'local');
 // The team setting: off by default, a plain model tag, and the local model joins the agents to verify.
 assert.deepEqual(team(null),defaultTeam);
 assert.deepEqual(team({...local,localModel:hostile}),{...local,localModel:defaultModel});
 // A file from before the cloud model: localSimple on meant the local model, anything else off.
 assert.equal(team({builders:['claude','codex'],planner:'codex',localSimple:true,localModel:'llama3.1'}).openModel,'local');
 assert.deepEqual(team({builders:['gemini','codex'],planner:'gemini',localSimple:true,localModel:'llama3.1'}),
  {builders:['gemini','codex'],planner:'gemini',openModel:'local',localModel:'llama3.1',openrouterModel:'qwen/qwen3-coder:free'});
 for(const old of [{localSimple:false},{localSimple:'yes'},{},{localSimple:true,openModel:'off'},{localSimple:true,openModel:'cloudflare'},{openModel:'--oss'},{openModel:['local']}])
  assert.equal(team({builders:['claude','codex'],planner:'codex',...old}).openModel,'off',JSON.stringify(old));
 assert.equal(Object.hasOwn(team({localSimple:true}),'localSimple'),false);
 assert.deepEqual(participants(team(local)),['claude','codex','local']);
 assert.deepEqual(participants(defaultTeam),['claude','codex']);
});

// Sample failures, as each CLI prints them (see exhaustion.mjs for the sources).
const now=new Date(2026,11,19,15,0,0).getTime();
const at=(y,mo,d,h,mi)=>new Date(y,mo,d,h,mi).getTime();
test('out of tokens: each CLI\'s usage-limit text, with the reset time when it says one',()=>{
 const codexJson=JSON.stringify({type:'error',message:"You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 6:30 PM."});
 assert.deepEqual(exhaustion('codex',codexJson,now),{provider:'codex',until:at(2026,11,19,18,30)});
 assert.deepEqual(exhaustion('codex','ERROR: You\u2019ve hit your usage limit. Try again at Dec 21st, 2026 9:05 AM.',now),{provider:'codex',until:at(2026,11,21,9,5)});
 assert.deepEqual(exhaustion('codex','{"type":"turn.failed","error":{"message":"usage_limit_reached"}}',now),{provider:'codex'});
 // Earlier today means tomorrow.
 assert.equal(exhaustion('codex',"You've hit your usage limit. try again at 9:00 AM.",now).until,at(2026,11,20,9,0));
 assert.deepEqual(exhaustion('claude','{"type":"result","subtype":"success","is_error":true,"result":"You\'ve hit your limit · resets 6:30pm (Asia/Kolkata)"}',now),{provider:'claude',until:at(2026,11,19,18,30)});
 assert.deepEqual(exhaustion('claude','{"is_error":true,"result":"Claude AI usage limit reached|'+Math.floor(at(2026,11,19,20,0)/1000)+'"}',now),{provider:'claude',until:at(2026,11,19,20,0)});
 assert.deepEqual(exhaustion('claude',"You've hit your session limit · resets 7pm",now),{provider:'claude',until:at(2026,11,19,19,0)});
 assert.deepEqual(exhaustion('claude','Usage limit reached',now),{provider:'claude'});
 assert.deepEqual(exhaustion('gemini','{"error":{"message":"You have exhausted your capacity on this model. Your quota will reset after 2h30m15s."}}',now),{provider:'gemini',until:now+(150*60+15)*1000});
 assert.deepEqual(exhaustion('gemini','You have exhausted your daily quota on this model.',now),{provider:'gemini'});
 assert.deepEqual(exhaustion('gemini','reason: QUOTA_EXHAUSTED',now),{provider:'gemini'});
 // Not exhaustion: rate limiting, Google's own capacity, login, other agents' text, the local model and Cursor.
 for(const [p,text] of [['codex','429 Too Many Requests: rate_limit_exceeded'],['gemini','You have exhausted your capacity on this model.'],
  ['gemini','MODEL_CAPACITY_EXHAUSTED'],['claude','Invalid API key · Please run /login'],['claude','API Error: 529 overloaded'],
  ['codex','Claude AI usage limit reached'],['gemini',"You've hit your usage limit"],['local',"You've hit your usage limit"],['cursor','Usage limit reached'],
  ['codex','CLI exited with code 1']])
  assert.equal(exhaustion(p,text,now),null,p+': '+text);
 // A reset time more than eight days away, or in the past, is not trusted.
 assert.deepEqual(exhaustion('claude','Claude AI usage limit reached|'+Math.floor(now/1000-60),now),{provider:'claude'});
 assert.deepEqual(exhaustion('gemini','Your quota will reset after 900h.',now),{provider:'gemini'});
 // The generic label, for Verify.
 assert.equal(classify("You've hit your usage limit."),'Out of tokens');assert.equal(safeReason('Out of tokens'),'Out of tokens');
 assert.equal(classify('429 rate limit'),'Check usage limits');
 assert.deepEqual(exhaustedEvent({provider:'claude',until:at(2026,11,19,18,30)}),{provider:'claude',until:new Date(at(2026,11,19,18,30)).toISOString()});
 assert.deepEqual(exhaustedEvent({provider:'codex'}),{provider:'codex'});
});

test('the record on this Mac: provider and reset time only, and it lapses',t=>{
 const dir=mkdtempSync(join(tmpdir(),'hq usage '));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let clock=now;const file=join(dir,'hq-usage.json');
 const book=usageBook({file,now:()=>clock});
 book.record({provider:'claude',until:at(2026,11,19,18,30),text:'never kept'});
 book.record({provider:'codex'});book.record({provider:'local'});book.record({provider:'cursor'});
 assert.deepEqual(book.unavailable(),['claude','codex']);
 assert.deepEqual(book.lines(),['Claude Code · out of tokens until 18:30','Codex · out of tokens (reset time unknown, checking again after 16:00)']);
 assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),{claude:{at:now,until:at(2026,11,19,18,30)},codex:{at:now,until:null}});
 // Survives a restart. A reset time unknown lapses after an hour, a known one at that time.
 clock=now+unknownMs+1;
 assert.deepEqual(usageBook({file,now:()=>clock}).unavailable(),['claude']);
 clock=at(2026,11,19,18,31);
 assert.deepEqual(book.unavailable(),[]);
 book.record({provider:'gemini',until:at(2026,11,21,9,0)});
 assert.deepEqual(book.lines(),['Gemini · out of tokens until Dec 21 09:00']);
 book.clear('gemini');assert.deepEqual(book.active(),{});
 writeFileSync(file,'{"claude":{"at":"x"},"codex":{"at":1,"until":"soon"}}');
 assert.deepEqual(usageBook({file,now:()=>clock}).active(),{});
});
