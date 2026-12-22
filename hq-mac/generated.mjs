// Bounded differential tests for self-contained numeric array functions.
// No import resolution, repository scripts, credentials or host objects in the engine.
import {spawnSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {Stop} from './handoff.mjs';
const engine=fileURLToPath(new URL(import.meta.url.includes('.app/Contents/Resources/')?'../MacOS/hq-engine':'./hq-engine',import.meta.url));
export function signature(source){
 if(source.length>24000||/\b(?:import|require|async|eval|globalThis|Date|random|process|Function|fetch)\b/.test(source)||(source.match(/\bexport\b/g)||[]).length!==1)return null;
 const m=source.match(/^export function ([a-zA-Z_]\w*)\s*\(\s*(\w+)\s*:\s*(?:readonly\s+)?(?:number\[\]|Array<number>)\s*,?\s*\)\s*(?::\s*(?:number|boolean|number\[\]))?\s*\{/m);
 return m?.[1]||null;
}
function fixture(js,name){
 const encode=JSON.stringify;
 const fn=Function('"use strict";'+js+'\nreturn '+name)();
 const sets=[[],[0],[-1,0,1],[2,2,2],[.1,0,-.1],[99,-99,2,2]];
 let seed=799;
 for(let i=0;i<90;i++)sets.push(Array.from({length:i%32},()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)%21)-10));
 const large=Array.from({length:768},(_,i)=>i%503);
 sets.push(large);
 const cases=sets.map(a=>{
  const start=encode(a);let output;
  try{const v=fn(a);if(!(typeof v==='boolean'||Number.isFinite(v)||Array.isArray(v)&&v.length<4000&&v.every(Number.isFinite)))return null;output=['value',v]}
  catch(e){output=['error',e.name,e.message]}
  return encode(a)===start?output:null;
 });
 let reads=0;
 const observed=fn(new Proxy(large,{get(target,k){if(typeof k==='string'&&/^\d+$/.test(k))reads++;return target[k]}}));
 return encode({cases,reads,observed});
}
function run(source){
 const name=signature(source);
 if(!name)throw new Stop('Unsupported isolated function signature.');
 const js=stripTypeScriptTypes(source,{mode:'transform'}).replace(/^export /m,'');
 const p=spawnSync(engine,[],{input:'('+fixture.toString()+')('+JSON.stringify(js)+','+JSON.stringify(name)+')',env:{},cwd:'/',encoding:'utf8',timeout:5500,maxBuffer:1000000,killSignal:'SIGKILL'});
 let r;try{r=JSON.parse(p.stdout)}catch{}
 if(p.status!==0||!Array.isArray(r?.cases)||r.cases.length!==97||!r.cases.every(Boolean)||!Number.isSafeInteger(r.reads)||r.reads<1||!isDeepStrictEqual(['value',r.observed],r.cases.at(-1)))throw new Stop('Unsupported or unstable numeric function.');
 return r;
}
export function generate(source){
 const name=signature(source),a=run(source),b=run(source);
 if(!isDeepStrictEqual(a,b)||new Set(a.cases.map(x=>JSON.stringify(x))).size<3||a.reads<768*4)throw new Stop('Insufficient stable behavior or repeated reads.');
 const mutant=source.replace(/(export function [^{]+\{)/,'$1 return 0;');
 if(mutant===source||!a.cases.some(row=>!isDeepStrictEqual(row,['value',0])))throw new Stop('Generated control failed.');
 // Run a concrete wrong implementation independently as a negative control.
 const wrong=run('export function '+name+'(items:number[]){return items[0]===0?1:0}');
 if(isDeepStrictEqual(a.cases,wrong.cases))throw new Stop('Suite missed the negative control.');
 return {name,reads:a.reads,count:a.cases.length};
}
export function generated(before,after){
 if(!signature(before)||signature(before)!==signature(after))throw new Stop('Generated function scope changed.');
 const a=run(before),b=run(after),failed=a.cases.filter((x,i)=>!isDeepStrictEqual(x,b.cases[i])).length;
 const ok=failed===0&&b.reads<=a.reads*.9;
 return {ok,count:97,failed,detail:failed?failed+' generated comparisons changed.':'97 generated cases matched · '+a.reads+' → '+b.reads+' array reads on 768 numbers.'+(ok?'':' Require at least 10% fewer reads.')};
}
