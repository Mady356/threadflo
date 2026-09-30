import assert from 'node:assert/strict';
import {firstBy,groupBy} from '../lib/index-rows';
import {listPage} from '../lib/list-page';
import {instrumentRoute,perfSpan} from '../lib/server/performance';
import {hydrateOperationalFromServer} from '../lib/operational/hydrate';

async function main(){
 const rows=[{id:'a',n:1},{id:'a',n:2},{id:'b',n:3}];
 assert.equal(firstBy(rows,r=>r.id).get('a'),rows[0]);
 assert.deepEqual(groupBy(rows,r=>r.id).get('a'),rows.slice(0,2));
 assert.deepEqual(listPage(new URLSearchParams()),{offset:0,size:25,search:''});
 for(const offset of ['-1','1.5','100001','abc'])assert.throws(()=>listPage(new URLSearchParams({offset})));
 assert.equal(listPage(new URLSearchParams({q:'श्री Textiles'})).search,'श्री Textiles');
 assert.ok(!/[(),%]/.test(listPage(new URLSearchParams({q:'x),name.ilike.%'})).search));
 const oldPerf=process.env.THREADFLO_PERF;
 const oldFetch=globalThis.fetch;
 const oldBackend=process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND;
 const oldEnv=process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV;
 try{
  process.env.THREADFLO_PERF='0';
  assert.equal((await instrumentRoute('off',async()=>new Response('ok'))()).headers.get('server-timing'),null);
  process.env.THREADFLO_PERF='1';
  const routes=['one','two'].map(name=>instrumentRoute(name,async()=>{await perfSpan(name,async()=>{await new Promise(r=>setTimeout(r,2));});return new Response(name,{status:202});}));
  const [one,two]=await Promise.all(routes.map(run=>run()));
  assert.equal(one.status,202);assert.equal(await one.text(),'one');
  assert.match(one.headers.get('server-timing')!,/one;dur=/);assert.doesNotMatch(one.headers.get('server-timing')!,/two/);
  assert.match(two.headers.get('server-timing')!,/two;dur=/);
  await assert.rejects(instrumentRoute('fail',async()=>{throw new Error('expected');})(),/expected/);
  Object.defineProperty(globalThis,'window',{value:{},configurable:true});
  process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND='supabase';process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV='development';
  let count=0;const resolves:Array<(response:Response)=>void>=[];
  globalThis.fetch=async()=>{count++;return new Promise<Response>(resolve=>resolves.push(resolve));};
  const a=hydrateOperationalFromServer('user-a:tenant-a');
  const duplicate=hydrateOperationalFromServer('user-a:tenant-a');
  const b=hydrateOperationalFromServer('user-b:tenant-b');
  assert.equal(a,duplicate);assert.notEqual(a,b);assert.equal(count,2);
  resolves.forEach((resolve,i)=>resolve(new Response(JSON.stringify({data:{marker:i},complete:true}))));
  assert.notDeepEqual((await a).data,(await b).data);
 }finally{
  for(const [key,value] of Object.entries({THREADFLO_PERF:oldPerf,NEXT_PUBLIC_OPERATIONAL_BACKEND:oldBackend,NEXT_PUBLIC_SATVASEEKR_APP_ENV:oldEnv})){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
  globalThis.fetch=oldFetch;Reflect.deleteProperty(globalThis,'window');
 }
 console.log('Performance regression checks passed');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
