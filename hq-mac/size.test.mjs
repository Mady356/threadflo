import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {jobSize,sizeLimits,smallJobsOn} from './size.mjs';
import {undeliverable} from './deliver.mjs';

const task=(over={})=>({component:'module:map',order:'ordered',files:['components/threadflo/map/Legend.tsx'],checks:'static',difficulty:'hard',builder:'claude',reviewer:'codex',instructions:'Reword it.',...over});
const plan=(over={})=>({format:'threadflo-hq-mac/v5-objective/1',tasks:[task()],limits:{maxStarts:'6'},...over});
const size=p=>jobSize(p).size;

test('a plan is small only when everything about it is known and modest',()=>{
 assert.deepEqual(jobSize(plan()),{size:'small',reason:'1 task, at most 6 agent starts, and no sensitive files'});
 assert.equal(size(plan({tasks:[task(),task({files:['components/threadflo/map/Key.tsx']})],limits:{maxStarts:String(sizeLimits.starts)}})),'small');
 // A two-round loop on the example checks alone is still 12 starts.
 assert.equal(size(plan({limits:{maxStarts:'12'},loop:{rounds:'2',hours:'1',until:[]}})),'small');
 for(const read of ['assess','steward'])assert.equal(size({format:'threadflo-hq-mac/'+read+'/1'}),'small');
});
test('a backup counts in the starts, and must be a known agent',()=>{
 assert.equal(size(plan({tasks:[task({builder:'local',backup:'claude'})],limits:{maxStarts:'8'}})),'small');
 assert.equal(size(plan({tasks:[task({builder:'local',backup:'someone'})],limits:{maxStarts:'8'}})),'big');
 assert.equal(size(plan({tasks:[task({builder:'cloud',backup:'claude'})],limits:{maxStarts:'8'}})),'big');
});
test('unknown, unreadable or odd is always big',()=>{
 for(const p of [null,undefined,'',0,[],{},{format:'threadflo-hq-mac/v6/1',tasks:[task()],limits:{maxStarts:'2'}},plan({tasks:[]}),plan({tasks:'x'}),plan({tasks:[null]}),plan({tasks:[task({files:[]})]}),
  plan({tasks:[task({files:[7]})]}),plan({tasks:[task({files:['../x.ts']})]}),plan({tasks:[task({files:['/etc/x']})]}),plan({tasks:[task({builder:'someone'})]}),plan({tasks:[task({reviewer:undefined})]}),
  plan({tasks:[task({checks:''})]}),plan({limits:undefined}),plan({limits:{maxStarts:6}}),plan({limits:{maxStarts:'0'}}),plan({limits:{maxStarts:'6 '}}),plan({limits:{maxStarts:'99999'}}),plan({loop:null}),plan({loop:{}}),plan({loop:{until:'x'}})])
  assert.equal(size(p),'big',JSON.stringify(p));
 // Something that throws while it is read.
 assert.equal(size(new Proxy({},{get(){throw Error('x')}})),'big');
 // A plan cannot call itself small.
 assert.equal(size(plan({size:'small',tasks:[task(),task(),task()]})),'big');
});
test('each reason for a person to click',()=>{
 for(const [p,why] of [[plan({tasks:[task(),task({files:['a/b.ts']}),task({files:['a/c.ts']})]}),/more than 2 tasks/],[plan({limits:{maxStarts:'13'}}),/start agents 13 times/],
  [plan({loop:{until:['test:surface']}}),/own tests/],[plan({openModel:{backend:'openrouter',model:'x'}}),/outside model/],[plan({tasks:[task({builder:'cloud'})]}),/outside model/]])assert.match(jobSize(p).reason,why);
 for(const f of ['lib/sales/total.ts','components/threadflo/sales/CheckoutCredit.tsx','app/inventory/page.tsx','lib/auth/session.ts','app/api/x/route.ts','lib/server/x.ts','supabase/migrations/1.sql','lib/bank/x.ts','lib/staff/x.ts',
  'package.json','apps/x/package.json','package-lock.json','vercel.json','next.config.ts','tsconfig.build.json','middleware.ts','.github/workflows/x.yml','scripts/ci/x.mjs','scripts/x.mjs','hq-mac/size.mjs','a/deploy.sh','a/x.yaml','Dockerfile'])
  assert.equal(size(plan({tasks:[task({files:['a/fine.ts',f]})]})),'big',f);
});
test('whatever may not go to GitHub is never small',()=>{
 for(const f of ['lib/pricing.ts','app/orders/page.tsx','middleware.ts','hq-mac/x.mjs','.env.local','supabase/x.sql','a/yarn.lock']){
  assert.equal(undeliverable([f]).length,1,f);
  assert.equal(size(plan({tasks:[task({files:[f]})]})),'big',f);
 }
});
test('the switch is on only when this Mac saved exactly that, and no route from HQ can set it',()=>{
 assert.equal(smallJobsOn('{"smallJobs":true}'),true);
 for(const raw of ['','{}','null','[]','true','{"smallJobs":"true"}','{"smallJobs":1}','{"smallJobs":false}','{"smallJobs":true,"x":1}',undefined])assert.equal(smallJobsOn(raw),false,String(raw));
 const service=readFileSync(new URL('./service.mjs',import.meta.url),'utf8'),worker=readFileSync(new URL('./worker.mjs',import.meta.url),'utf8');
 // Written in one place: the answer to the menu's own message on stdin. The worker only reads it.
 assert.equal(service.match(/write\(smallFile/g).length,1);
 assert.match(service,/typeof msg\.smallJobs==='boolean'/);
 assert.doesNotMatch(worker,/smallJobs|hq-small-jobs/);
 assert.match(worker,/small\(\)===true&&jobSize\(request\.plan\)\.size==='small'/);
 assert.match(readFileSync(new URL('./install.sh',import.meta.url),'utf8'),/ size /);
});
