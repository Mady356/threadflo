// Compare the serialized report, including the hash input, in separate engines.
// XML parsing and cryptographic hashing are outside this inventory check.
import {execFileSync,spawnSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import {Stop} from './handoff.mjs';
export const tallyPath='lib/bridge/shop-reconciliation.ts';
function simulate(source){
 const scalarText=x=>{
  if(typeof x==='string')return x.trim();
  if(x&&typeof x==='object'&&!Array.isArray(x)&&typeof x['#text']==='string'&&
    Object.keys(x).every(k=>k==='#text'||k.startsWith('@_')))return x['#text'].trim();
 };
 const run=Function('scalarText','shopHash',source+'\nreturn reconcileShop;')(scalarText,x=>JSON.stringify(x));
 let reads=0;
 const counted=x=>{const id=x.sourceId;return {...x,get sourceId(){reads++;return id}}};
 const big=Array.from({length:500},(_,i)=>counted({dataset:'items',sourceId:'cap'+i,name:'Item '+i,data:{CLOSINGBALANCE:'1',BASEUNITS:'pcs'}}));
 const stocks=big.map((item,i)=>counted({sourceId:'cap'+i,canonicalId:'c'+i,quantity:1})).reverse();
 for(let i=0;i<500;i++)big.push(counted({dataset:'batches',sourceId:'cap'+i+':lot',name:'Batch',data:{}}));
 const large=JSON.stringify(run(big,[],stocks));
 const out=[];
 for(let i=0;i<16;i++){
  const ids=['A','A:1','A:1','A:10','missing','zero','CAP:blue:S','__proto__'];
  const values=['1,000 pcs','?',{'#text':'-7 pcs'},'0',null,'0.00001','0.00002','11.25 pcs'];
  const rows=ids.map((sourceId,j)=>({sourceId,name:'Cap '+j,data:{CLOSINGBALANCE:values[j],BASEUNITS:'pcs'},dataset:'items'}));
  for(const sourceId of ['A:1:x','A:1:x','A:10:x','A:1','A::b','A','CAP:blue:S:x','__proto__:x'])
   rows.push({dataset:'batches',sourceId,name:'Batch',data:{}});
  const stock=['A','A:1','A','zero','CAP:blue:S','__proto__'].map((sourceId,j)=>({sourceId,canonicalId:'c'+j,quantity:j===2?100:0}));
  if(i&1)rows.reverse();
  if(i&2)stock.reverse();
  if(i&4)stock.length=0;
  if(i&8)rows.splice(0,i===15?rows.length:5);
  const args=[rows,[],stock],before=JSON.stringify(args);
  const result=run(...args);
  out.push({report:JSON.stringify(result),intact:before===JSON.stringify(args)});
 }
 return JSON.stringify({out,large,reads});
}
function execute(source,engine){
 const body=source.replace(/^import[^;]*;/gm,'').replace(/^export /gm,'');
 const r=spawnSync(engine,[],{input:'('+simulate.toString()+')('+JSON.stringify(body)+')',encoding:'utf8',env:{},cwd:'/',timeout:12000,killSignal:'SIGKILL',maxBuffer:2*1024*1024});
 if(r.error||r.signal)throw new Stop('Tally test engine unavailable or timed out.');
 let rows;
 try{rows=JSON.parse(r.stdout)}catch{}
 if(r.status!==0||!Array.isArray(rows?.out)||rows.out.length!==16||!Number.isSafeInteger(rows.reads)||rows.reads<0||typeof rows.large!=="string")return null;
 return rows;
}
export function tally(dest,base,source,engine){
 const prior=execFileSync('git',['-C',dest,'show',base+':'+tallyPath],{encoding:'utf8',timeout:5000});
 const before=execute(stripTypeScriptTypes(prior,{mode:'transform'}),engine);
 if(!before?.out.every(x=>x.intact&&typeof x.report==='string'))throw new Stop('Cannot verify Tally baseline.');
 const after=execute(source,engine);
 const failed=before.out.filter((x,i)=>!after?.out[i]?.intact||x.report!==after.out[i].report).length;
 if(failed||before.large!==after?.large)return {count:16,failed:failed||1,ok:false,detail:'Tally output or inputs changed. Check first-match stock, zeroes, prefixes, duplicates and order.'};
 const metric={kind:'tally',before:before.reads,after:after.reads};
 const ok=after.reads<before.reads;
 return {count:16,failed:0,ok,metric,detail:'16 matched plus 500 items and 500 batches · '+before.reads+' → '+after.reads+' source ID reads.'+(ok?'':' No measured reduction.')};
}
