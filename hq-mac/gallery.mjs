// Run only in the disposable JavaScriptCore engine. No host APIs or real database.
import {spawnSync} from 'node:child_process';
import {Stop} from './handoff.mjs';
export const galleryPath='lib/server/product-media.ts';
async function scenario(source,a,b){
 const calls=[],started=[],done=[];
 let late=false,closed=false,stages=0;
 const db={from(t){
  calls.push(t);
  const mode=t==='product_media'?a:b;
  if(mode==='sync')throw Error(t+' setup');
  const q={then(ok,no){
   if(started.length===done.length)stages++;
   started.push(t);
   const finish=()=>{
    if(closed)late=true;
    done.push(t);
    if(mode==='reject')no(Error(t+' reject'));
    else ok({data:[],error:mode==='error'?t+' error':null});
   };
   // Delay the first query to exercise error priority and detect serial reads.
   if(t==='product_media')Promise.resolve().then(()=>Promise.resolve()).then(finish);
   else finish();
  }};
  for(const k of ['in','eq','is','order','limit','select'])q[k]=()=>q;
  return q;
 }};
 const fn=Function('captureDB','captureCheck','legacyMediaReferences',source+'\nreturn legacyMediaForAuthorizedProducts;')(
  ()=>db,r=>{if(r.error)throw Error(r.error);return r.data},()=>[]);
 let result='ok';
 try{const out=await fn({businessGroupId:'g'},['x']);if(out?.get('x')?.length!==0)result='missing gallery'}
 catch(e){result=e.message}
 closed=true;
 return {calls:[...calls],started:[...started],done:[...done],late,result,stages};
}
export function gallery(source,engine){
 const modes=['ok','sync','reject','error'],cases=modes.flatMap(a=>modes.map(b=>[a,b]));
 const body=source.replace(/^import .*$/gm,'').replace(/^export /gm,'');
 const js='(async()=>{ const run='+scenario.toString()+';const out=[];for(const [a,b] of '+JSON.stringify(cases)+')out.push(await run('+JSON.stringify(body)+',a,b)); globalThis.hqOutput=JSON.stringify(out)})()';
 const r=spawnSync(engine,['async'],{input:js,encoding:'utf8',env:{},cwd:'/',timeout:26000,killSignal:'SIGKILL',maxBuffer:256*1024});
 if(r.error||r.signal)throw new Stop('Gallery check engine unavailable or timed out.');
 let rows;
 try{rows=JSON.parse(r.stdout)}catch{}
 if(r.status!==0||!Array.isArray(rows)||rows.length!==cases.length)throw new Stop('Could not run the isolated gallery suite. Inspect imports and pending queries.');
 const failures=[];
 for(const [i,[a,b]] of cases.entries()){
  const names=['product_media','media_links'],expected=(a!=='ok'?names[0]+' '+a:b!=='ok'?names[1]+' '+b:'ok').replace(' sync',' setup');
  const row=rows[i],settled=names.filter((_,i)=>[a,b][i]!=='sync');
  const same=(x,y)=>Array.isArray(x)&&JSON.stringify([...x].sort())===JSON.stringify([...y].sort());
  if(row.result!==expected||!same(row.calls,names)||!same(row.started,settled)||!same(row.done,settled)||row.late||
     (settled.length===2&&row.done[0]!=='media_links'))failures.push(a+'/'+b+' expected '+expected);
 }
 return {stages:rows[0].stages,ok:!failures.length,count:16,failed:failures.length,detail:(16-failures.length)+'/16 synthetic gallery checks passed.'+
  (failures.length?' Check concurrent settlement and error priority. '+failures.slice(0,3).join(', '):'')};
}
