import {generated} from './generated.mjs';
import {targets,compare} from './performance.mjs';
import {tally,tallyPath} from './tally.mjs';
import {gallery,galleryPath} from './gallery.mjs';
import {compareSales,salesPath} from './sales.mjs';
import {execFileSync} from 'node:child_process';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {readFileSync,existsSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import * as mod from 'node:module';
import {Stop} from './handoff.mjs';
const engine=fileURLToPath(new URL(import.meta.url.includes('.app/Contents/Resources/')?'../MacOS/hq-engine':'./hq-engine',import.meta.url));
const max=Number.MAX_SAFE_INTEGER;
function receiptCases(){
 const rows=[];
 const values=[...Array(33).keys(),max-1,max];
 function add(o,r,c){
  const args=[o,r,c];
  const good=args.every(n=>Number.isSafeInteger(n)&&n>=0)&&c<=r&&r<=o;
  rows.push({args,expected:good?{value:{available:r-c,pending:o-r}}:{error:'RangeError'}});
 }
 for(const o of values)for(const r of values)for(const c of values)add(o,r,c);
 for(const x of [-1,.5,1.5,max+1,NaN,Infinity,-Infinity,'1',null,undefined,true,{},[],1n]){
  add(x,0,0);add(max,x,0);add(max,max,x);
 }
 return rows;
}
function literal(value){
 if(typeof value==='bigint')return String(value)+'n';
 if(value===undefined||typeof value==='number'&&!Number.isFinite(value))return String(value);
 return JSON.stringify(value);
}
function behavior(source,spec){
 const fn=spec.fn, rows=spec.mode==='receipt'?receiptCases():spec.rows;
 const pattern=new RegExp('^([ \\t]*)export\\s+function\\s+'+fn+'\\s*\\(','m');
 if(!pattern.test(source)||source.length>65536||source.includes('\0'))
  return {ok:false,count:0,failed:1,detail:'Use one self-contained export function '+fn+' with no imports.'};
 const body='"use strict";\n'+source.replace(pattern,'function '+fn+'(')+'\nreturn '+fn+';';
 // Compile the candidate in a separate function scope. Only argument data crosses
 // into it. The expected answers and comparison code never enter this process.
 const args=rows.map(r=>'['+r.args.map(literal).join(',')+']').join(',');
 const script='(()=>{const stringify=JSON.stringify;const inputs=['+args+'];const run=Function('+JSON.stringify(body)+')();const out=[];for(const a of inputs){try{out.push({value:run(...a)})}catch(e){out.push({error:e?.name})}}return stringify(out)})()';
 const r=spawnSync(engine,[],{input:script,encoding:'utf8',env:{},cwd:'/',timeout:12000,killSignal:'SIGKILL',maxBuffer:8*1024*1024});
 if(r.error||r.signal)throw new Stop('Isolated check unavailable or timed out. No automatic rerun.');
 if(r.status!==0)return {ok:false,count:0,failed:1,detail:'Cannot load or serialize this standalone synchronous module in JavaScriptCore.'};
 let values;
 try{values=JSON.parse(r.stdout)}catch{}
 if(!Array.isArray(values)||values.length!==rows.length)throw new Stop('Invalid test engine result.');
 let failed=0,detail='';
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  if(!isDeepStrictEqual(values[i],row.expected)){
   failed++;
   if(!detail)detail=('Failed input ('+row.args.map(literal).join(', ')+'). Expected '+JSON.stringify(row.expected)+'.').slice(0,350);
  }
 }
 return {ok:failed===0,count:rows.length,failed,detail:detail||'All behavior cases passed.'};
}
export function evaluate(dest,draft,plan){
 let syntax=0,other=0;
 for(const file of draft.files){
  const path=join(dest,file);
  if(!existsSync(path)){other++;continue}
  const ext=file.split('.').at(-1);
  if(!['js','mjs','cjs','json','ts','mts','cts'].includes(ext)){other++;continue}
  let text=readFileSync(path,'utf8'),valid=true;
  if(ext==='json'){
   try{JSON.parse(text)}catch{valid=false}
  }else{
   if(['ts','mts','cts'].includes(ext)){
    if(!mod.stripTypeScriptTypes)throw new Stop('TypeScript checks need a current Node 22 or newer.');
    try{text=mod.stripTypeScriptTypes(text,{mode:'transform'})}catch{valid=false}
   }
   if(valid){
    const r=spawnSync(process.execPath,['--check','--input-type='+(['cjs','cts'].includes(ext)?'commonjs':'module')],{input:text,env:{},cwd:'/',timeout:5000,maxBuffer:250000,killSignal:'SIGKILL'});
    if(r.error||r.signal)throw new Stop('Syntax check unavailable.');
    valid=r.status===0;
   }
  }
  if(valid&&plan.checks.mode==='array-reads'){
   if(draft.files.length!==1||!/^[a-f0-9]{40}$/.test(draft.base)||!file.endsWith('.ts'))throw new Stop('Invalid generated scope.');
   const base=execFileSync('git',['-C',dest,'cat-file','blob',draft.base+':'+file],{encoding:'utf8',timeout:5000});
   return {...generated(base,readFileSync(path,'utf8')),syntax:1,other:0};
  }
  if(valid&&Object.hasOwn(targets,plan.checks.mode)){
   if(file!==targets[plan.checks.mode]||draft.files.length!==1||!/^[a-f0-9]{40}$/.test(draft.base))throw new Stop('Invalid inventory scope or revision.');
   const base=execFileSync('git',['-C',dest,'cat-file','blob',draft.base+':'+file],{encoding:'utf8',timeout:5000});
   return {...compare(plan.checks.mode,base,text,engine),syntax:1,other:0};
  }
  if(valid&&plan.checks.mode==='tally'){
   if(file!==tallyPath||draft.files.length!==1)throw new Stop('Invalid Tally scope.');
   return {...tally(dest,draft.base,text,engine),syntax:1,other:0};
  }
  if(valid&&plan.checks.mode==='gallery'){
   if(file!==galleryPath||draft.files.length!==1)throw new Stop('Invalid gallery scope.');
   const result=gallery(text,engine);
   if(result.ok&&draft.base){
    const original=execFileSync('git',['-C',dest,'cat-file','blob',draft.base+':'+file],{encoding:'utf8',timeout:5000});
    const prior=gallery(mod.stripTypeScriptTypes(original,{mode:'transform'}),engine);
    result.metric={kind:'gallery',before:prior.stages,after:result.stages};
    result.ok=prior.stages>result.stages&&result.stages===1;
    result.detail+=' '+prior.stages+' → '+result.stages+' simulated sequential read stages.'+(result.ok?'':' No measured reduction.');
   }
   return {...result,syntax:1,other:0};
  }
  if(!valid)return {ok:false,count:0,failed:1,detail:'Syntax or unsupported syntax in '+file,syntax,other};
  syntax++;
 }
 if(plan.checks.mode==='array-reads'||Object.hasOwn(targets,plan.checks.mode))throw new Stop('Inventory benchmark target missing.');
 if(plan.checks.mode==='tally')throw new Stop('Tally file missing.');
 if(plan.checks.mode==='gallery')throw new Stop('Gallery file missing.');
 if(plan.checks.mode==='static')return {ok:true,count:0,failed:0,syntax,other,detail:'Static checks only. Behavior untested.'};
 const file=join(dest,plan.files[0]);
 if(!existsSync(file))throw new Stop('The subject of the behavior test is missing.');
 if(plan.checks.mode==='sales-liked'){
  const before=execFileSync('git',['-C',dest,'show',draft.base+':'+salesPath],{encoding:'utf8',timeout:5000});
  return {...compareSales(before,readFileSync(file,'utf8')),syntax,other};
 }
 let source=readFileSync(file,'utf8');
 if(plan.v4&&file.endsWith('.ts'))source=mod.stripTypeScriptTypes(source,{mode:'transform'});
 return {...behavior(source,plan.checks),syntax,other};
}
