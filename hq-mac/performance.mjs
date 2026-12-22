// Only the disposable JavaScriptCore process sees the code being graded.
// The pinned version, the patch and the grader never share a JS context.
import {spawnSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import {isDeepStrictEqual as equal} from 'node:util';
import {Stop} from './handoff.mjs';
export const targets={'inventory-sale':'lib/inventory/domain.ts','inventory-read':'app/api/colour-inventory/route.ts'};
function isolated(engine,fixture,body,async=false){
 const script='('+fixture.toString()+')('+JSON.stringify(body)+')';
 const result=spawnSync(engine,async?['async']:[],{input:async?script+'.then(x=>globalThis.hqOutput=x)':script,
  cwd:'/',env:{},timeout:async?26000:11000,killSignal:'SIGKILL',maxBuffer:7900000,encoding:'utf8'});
 if(result.error||result.signal)throw new Stop('Isolated benchmark timed out or unavailable. No measurement accepted.');
 if(!result.status)try{return JSON.parse(result.stdout)}catch{}
 throw new Stop('Unsupported module or incomplete benchmark. Inspect the fixture before retrying.');
}
// Each case includes return order, IDs, errors and changes to the supplied arguments.
function stock(source){
 const encode=JSON.stringify,now=Date.now;
 const names=['ownedQuantity','saleableQuantity','assertNonNegativeOwned','applySale','applyGodownTransfer','applyPurchaseReturn','applySalesReturn','applyPurchaseInward','applyJobIssue','applyJobReceive'];
 const api=Function('"use strict";\n'+source+'\nreturn {'+names.join(',')+'}')();
 const unit=(i,p='p'+i,status='in_stock',quantity=5,location_id='a')=>({id:String(i),product_id:p,sku:p,company_entity_id:'e',location_id,status,quantity,created_at:'t'});
 const ps=['A','A:1','__proto__','','B'],status=['reserved','in_production','in_stock','transferred','sold','returned','damaged','written_off'];
 let seed=617;
 const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n;
 const pick=x=>x[random(x.length)],out=[];
 function call(name,...args){
  const before=encode(args);
  let value;
  try{value=['return',api[name](...args)]}catch(e){value=['throw',e.name,e.message]}
  out.push([name,value,encode(args)===before]);
 }
 for(let k=0;k<160;k++){
  const list=Array.from({length:random(14)},(_,i)=>unit(i,pick(ps),pick(status),pick([-1,0,1,.5,2,8]),pick(['a','b'])));
  const p=pick(ps),q=pick([-1,0,.5,1,4,12]);
  if(k%3===0)list.push(unit(80,p,'reserved',3),unit(81,p,'in_stock',3),unit(82,p,'in_production',2));
  const input=()=>({productId:p,quantity:q,companyEntityId:'e',toEntityId:'e',sku:p,locationId:'a',fromLocationId:'a',toLocationId:'b',receivedDate:'t',createdAt:'t',rate:5,nextId:(()=>{let i=0;return ()=>'new'+(++i)})()});
  call('ownedQuantity',list);call('ownedQuantity',list,p);
  call('saleableQuantity',list,p);call('saleableQuantity',list,p,'a');
  call('assertNonNegativeOwned',list,'fixture');
  call('applySale',list,[{productId:p,quantity:q},{productId:p,quantity:1},{productId:pick(ps),quantity:k%2}]);
  for(const name of names.slice(4,9))call(name,list,input());
  call('applyJobReceive',list,{...input(),lines:[{...input(),quantityReceived:q}]});
 }
 const units=Array.from({length:2000},(_,i)=>unit(i)),lines=Array.from({length:40},(_,i)=>({productId:'p'+i,quantity:1}));
 const run=()=>api.applySale(units,lines);
 const before=encode([units,lines]),large=run();
 let reads=0;
 const counted=units.map(u=>({...u,get product_id(){reads++;return u.product_id}}));
 const countResult=api.applySale(counted,lines);
 const same=encode(large)===encode(countResult);
 const samples=[];
 run();
 for(let s=0;s<7;s++){
  let n=0,t=now(),elapsed,answer;
  do{answer=run();n++;elapsed=now()-t}while(elapsed<10&&n<256);
  if(encode(answer)!==encode(large))throw Error('unstable');
  samples.push(elapsed/n);
 }
 return encode({out,large,reads,same,samples,intact:before===encode([units,lines])});
}
// Synthetic GET, with a complete operation log and injected dependency failures.
// No client, network, tenant data or host APIs are provided.
async function readRoute(source){
 const encode=JSON.stringify,rows=[];
 const id='aaaa0000-0000-4000-8000-000000000001',entity='branch';
 class AuthError extends Error{constructor(message,status){super(message);this.status=status}}
 class URL{constructor(params){this.searchParams={get:k=>params[k]??null}}}
 async function check(params,role,fault,away=false){
  const actor={businessId:'b',businessGroupId:'g',userId:'u',role};
  const log=[];let active=0,stages=0;
  async function op(name,args,data,db=false){
   if(!active++)stages++;
   log.push([name,encode(args)]);
   await Promise.resolve();await Promise.resolve();active--;
   if(name===fault){if(db)return {error:{message:'failure'}};throw new AuthError('denied',403)}
   return db?{data}:data;
  }
  const client={
   rpc:(name,p)=>op(name,[p],({
    colour_inventory_group:{canonicalProductId:'canonical'},colour_inventory_directory:{items:['A']},
    colour_inventory_purchases:[{rate:17}],item_master_context:{price:{editable:true}},preview_item_colour_resolution:{}
   })[name],true),
   from(table){
    const args=[];
    const q={};for(const k of ['select','eq','order','in'])q[k]=(...a)=>{args.push([k,...a]);return q};
    q.single=()=>op(table,args,{title:'cap',category:'cap',current_entity_id:away?'other':entity,metadata:{identity_version:2,colour_pending:true,last_purchase_rate:10}},true);
    q.maybeSingle=()=>op(table,args,{id:'profile',document:{}},true);
    q.limit=n=>op(table,[...args,['limit',n]],[{id:'party'}],true);
    return q;
   }
  };
  const bindings={URL,AuthError,captureError:e=>({status:e.status,message:e.message}),NextResponse:{json:(body,opt)=>({body,opt})},
   createSupabaseAdminClient:()=>client,captureActor:()=>op('actor',[],actor),
   catalogueBranch:(...a)=>op(a[2]?'write':'view',a,{name:'branch'}),catalogueContext:(...a)=>op('context',a,{price:{editable:true}}),
   captureAsset:(...a)=>op('asset',a,{entity_id:away?'other':entity,target_id:'p',line_id:'l'}),purchasePhotoColours:(...a)=>op('colours',a,{x:'olive'}),detectedPurchaseColour:()=>null};
  const get=Function(...Object.keys(bindings),'"use strict";\n'+source+'\nreturn GET;')(...Object.values(bindings));
  const response=await get({url:{entity,...params}});
  rows.push({response,log,stages,active});
 }
 for(const role of ['owner','admin','manager','purchase','accounts','sales']){
  for(const error of ['','actor','view','colour_inventory_directory','write'])await check({q:'  cap ',offset:'4',purchase:id},role,error);
  for(const away of [false,true])for(const error of ['','view','colour_inventory_group','products',away?'item_master_context':'context','colour_inventory_purchases','preview_item_colour_resolution'])await check({product:id},role,error,away);
 }
 for(const params of [{offset:'-1'},{offset:'100001'},{offset:'a'},{purchase:'bad'},{product:'bad'},{q:'c'.repeat(202)},{}])await check(params,'sales','');
 for(const error of ['','view','external_parties'])await check({view:'parties'},'owner',error);
 for(const error of ['','view','asset','clothing_profiles','colours'])await check({photo:'x'},'owner',error);
 await check({photo:'x'},'owner','',true);
 return encode(rows);
}
const median=a=>[...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];
function run(mode,js,engine){
 if(!Object.hasOwn(targets,mode)||js.length>190000||js.includes('\0'))throw new Stop('Unsupported benchmark scope.');
 const stripped=js.replace(/^import[^;]*;/gm,'').replace(/^export /gm,'');
 if(mode==='inventory-read'){
  const out=isolated(engine,readRoute,stripped,true);
  if(!Array.isArray(out)||out.length!==130||!out.every(x=>x.response&&Array.isArray(x.log)&&Number.isSafeInteger(x.stages)))throw new Stop('Incomplete GET checks.');
  return {out,work:out.reduce((sum,x)=>sum+x.stages,0)};
 }
 const r=isolated(engine,stock,stripped);
 if(!r.same||!r.intact||r.out?.length!==1920||r.large?.length!==2000||r.samples?.length!==7||
    !r.samples.every(x=>Number.isFinite(x)&&x>0)||!Number.isSafeInteger(r.reads)||r.reads<=0)throw new Stop('Invalid stock measurements or input mutation.');
 return {...r,work:r.reads,ms:median(r.samples)};
}
const transpile=s=>stripTypeScriptTypes(s,{mode:'transform'});
export function baseline(mode,src,engine){
 const a=run(mode,transpile(src),engine);
 if(mode==='inventory-read')return a.work+' simulated read stages across '+a.out.length+' GET scenarios. Preserve authorization and failure paths.';
 return a.work.toLocaleString('en-US')+' product ID reads · '+a.ms.toFixed(2)+' ms median for 40 sale lines and 2,000 products';
}
export function compare(mode,base,js,engine){
 const before=transpile(base),sale=mode==='inventory-sale';
 if(!sale&&(!before.includes('export async function POST')||before.split('export async function POST')[1]!==js.split('export async function POST')[1]))throw new Stop('Write handler changed outside the read benchmark.');
 if(!equal(before.match(/^import[^;]*;/gm),js.match(/^import[^;]*;/gm)))throw new Stop('Imports changed outside benchmark scope.');
 const a=run(mode,before,engine),b=run(mode,js,engine);
 let failed=0,first='';
 for(const [i,x] of a.out.entries()){
  const y=b.out[i];
  if(sale?!equal(x,y):(!equal(x.response,y.response)||!equal(x.log,y.log)||y.active!==0||y.stages>x.stages)){
   failed++;first ||= (sale?x[0]:'GET authorization, response or read sequence')+' at case '+(i+1);
  }
 }
 if(sale&&!equal(a.large,b.large)){failed++;first||='large sale output'}
 const count=a.out.length+Number(sale);
 if(failed)return {count,ok:false,failed,detail:failed+' behavior differences. First mismatch in '+first+'. Benchmark withheld.'};
 const metric={kind:mode,before:a.work,after:b.work,...(sale?{beforeMs:a.ms,afterMs:b.ms,samples:7}:{})};
 const gain=b.work<a.work&&(!sale||(b.work<=a.work*.9&&b.ms<=a.ms*.9));
 const detail=count+' matched · '+a.work+' → '+b.work+(sale?' product ID reads · '+a.ms.toFixed(3)+' → '+b.ms.toFixed(3)+' ms median, 7 samples, 2,000 products':' simulated GET stages across all scenarios')+(gain?'':' · improvement threshold not met');
 return {ok:gain,count,failed:0,metric,detail};
}
