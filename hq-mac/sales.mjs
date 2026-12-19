// No candidate code executes in Node. Compare two independent JavaScriptCore
// processes outside the engine. Wall times are descriptive, never a pass gate.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import * as mod from 'node:module';
import {Stop} from './handoff.mjs';
export const salesPath='lib/server/sales-catalogue.ts';
const engine=fileURLToPath(new URL(import.meta.url.includes('.app/Contents/Resources/')?'../MacOS/hq-engine':'./hq-engine',import.meta.url));
const harness=readFileSync(new URL('./sales.fixture.txt',import.meta.url),'utf8');
function run(ts){
 if(!mod.stripTypeScriptTypes||ts.length>300000||ts.includes('\0'))throw new Stop('Unsupported Sales module or Node version.');
 const source=mod.stripTypeScriptTypes(ts,{mode:'transform'}).replace(/^import[^;]*;/gm,'').replace(/^export /gm,'');
 const input='(async(source)=>{\n'+harness+'\n})('+JSON.stringify(source)+').then(r=>globalThis.hqOutput=JSON.stringify(r))';
 const r=spawnSync(engine,['async'],{input,encoding:'utf8',timeout:26000,killSignal:'SIGKILL',maxBuffer:8*1024*1024,cwd:'/',env:{}});
 if(r.signal||r.error)throw new Stop('Sales benchmark exceeded its limit or the engine is unavailable.');
 let row;
 try{row=JSON.parse(r.stdout)}catch{}
 if(r.status||row?.results?.length!==126||row.bench?.length!==3)throw new Stop('Cannot evaluate the Sales module with this fixture. Inspect the module and imports.');
 return row;
}
const id=n=>'b1050000-0000-4000-8000-'+String(n).padStart(12,'0');
export function compareSales(before,after){
 const a=run(before),b=run(after);
 const ids=Array.from({length:200},(_,i)=>id(i*2));
 const groups=[null,null,[],[id(0)],[id(1),id(1),id(18),'missing',id(22),id(17)],ids];
 const scope=(all,likes)=>likes?all.filter(k=>likes.includes(k)):all;
 if(!same(a.controls,['location','profile',0])||a.bench.some((t,i)=>t.result.total!==[40,200,5000][i]||t.ids.length!==5000||t.batches!==25))
  throw new Stop('Sales baseline differs from the expected 5,000-product fixture. Check for an existing optimization or unsupported revision.');
 const errors=[];
 for(const [i,[response,keys]] of a.results.entries()){
  const [next,requested]=b.results[i];
  if(!same(response,next))errors.push('Catalogue response changed at case '+(i+1));
  else if(!same(scope(keys,groups[Math.floor(i/21)]),requested))errors.push('Reviewed profile IDs differ at case '+(i+1));
 }
 for(const [i,label] of ['Location denial','Profile error','Local mode'].entries())if(a.controls[i]!==b.controls[i])errors.push(label+' failed');
 const metrics=a.bench.map((t,i)=>{
  const next=b.bench[i],likes=[ids.slice(0,40),ids,null][i],label=likes?likes.length+' liked':'ordinary';
  if(!same(next.result,t.result)||!same(scope(t.ids,likes),next.ids)||next.batches!==(likes?1:25)||![next.ms,t.ms].every(n=>Number.isFinite(n)&&n>=0))
   errors.push('Unexpected results or profile requests for '+label);
  return {label,beforeMs:t.ms,afterMs:next.ms,beforeBatches:t.batches,afterBatches:next.batches};
 });
 const m=metrics[0];
 const metric={kind:'sales-liked',before:m.beforeBatches,after:m.afterBatches,beforeMs:m.beforeMs,afterMs:m.afterMs,samples:7};
 return {ok:!errors.length,count:132,failed:errors.length,metrics,...(!errors.length?{metric}:{}),detail:errors.length?errors[0]:
  'Synthetic Sales · 5,000 products · median of 7 runs per case. '+metrics.map(m=>m.label+' '+m.beforeBatches+'→'+m.afterBatches+' profile batches, '+m.beforeMs+'→'+m.afterMs+' ms').join(' · ')};
}
