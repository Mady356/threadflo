import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import {compare,targets} from './performance.mjs';
import {usageReport} from './usage.mjs';
import {compile} from './objective.mjs';
const engine=join(import.meta.dirname,'hq-engine');
const strip=s=>stripTypeScriptTypes(s,{mode:'transform'});
const base='6'.repeat(40);
const request=(mode,file)=>['HQ V5: objective','Goal: Speed up inventory','Base: '+base,'Component: module:inventory','Files: '+file,'Checks: '+mode,'Preserve permissions.'].join('\n');
test('Only the two exact inventory targets can request their own fixture',()=>{
 for(const [mode,file] of Object.entries(targets)){
  assert.equal(compile(request(mode,file),base).groups[0].tasks[0].checks.mode,mode);
  assert.throws(()=>compile(request(mode,file+'.bak.ts'),base));
  assert.throws(()=>compile(request(mode,'lib/else.ts'),base));
 }
});
test('Compute estimates, token coverage and unavailable billing stay distinct',()=>{
 const text=usageReport([.164953,undefined,undefined,.1235018,.1355048,undefined].map(usd=>({usage:{usd,input:11,output:2}})));
 assert.match(text,/0.4240 · 3\/6/);assert.match(text,/66 in \/ 12 out/);
 assert.match(text,/charges · unverified/);assert.doesNotMatch(usageReport([{}]),/\$0/);
 assert.match(usageReport([{usage:{usd:0}}]),/\$0.0000/);
});
const original=`export async function GET(request:Request){
try{const actor=await captureActor(request);const branch=await catalogueBranch(actor,'branch');
const response=await createSupabaseAdminClient().rpc('colour_inventory_directory',{p_business:actor.businessId});
if(response.error)throw new AuthError('failure',503);
let canCreate=false;try{await catalogueBranch(actor,'branch',true);canCreate=true}catch{}
return NextResponse.json({canCreate,branch,data:response.data});}catch(e){return captureError(e)}}
export async function POST(){return 0}`;
test('GET equivalence alone never proves a speedup',()=>{
 const result=compare('inventory-read',original,strip(original),engine);
 assert.equal(result.count,130);assert.equal(result.failed,0);assert.equal(result.ok,false);
 assert.equal(result.metric.before,result.metric.after);
});
test('Early creation permission check is caught even if the successful result matches',()=>{
 const early=original.replace('const response=',"const pending=catalogueBranch(actor,'branch',true).then(()=>true,()=>false);const response=").replace("await catalogueBranch(actor,'branch',true);canCreate=true","canCreate=await pending");
 const result=compare('inventory-read',original,strip(early),engine);
 assert.ok(!result.ok&&result.failed>0);assert.equal(result.metric,undefined);
});
test('Scope drift in POST, imports and tenant filter cannot qualify',()=>{
 for(const s of [original.replace('return 0','return 1'),"import {x} from 'outside';\n"+original])
  assert.throws(()=>compare('inventory-read',original,strip(s),engine));
 assert.ok(compare('inventory-read',original,strip(original.replace('actor.businessId',"'other'")),engine).failed);
});
const skeleton=`export function ownedQuantity(units){return units.reduce((a,x)=>a+x.quantity,0)}
export function saleableQuantity(units){return ownedQuantity(units)}
export function assertNonNegativeOwned(){}
export function applySale(units,lines){for(const item of units)for(const other of units)if(item.product_id===other.product_id&&item.quantity<-100)throw Error('bad');return units}
export function applyGodownTransfer(){}
export function applyPurchaseReturn(){}
export function applySalesReturn(){}
export function applyPurchaseInward(){}
export function applyJobIssue(){}
export function applyJobReceive(){}`;
const fast=skeleton.replace('for(const other of units)if(item.product_id===other.product_id&&item.quantity<-100)',"if(item.product_id&&item.quantity<-100)");
test('Performance receipt requires matched behavior, work reduction and timing gain',()=>{
 const r=compare('inventory-sale',skeleton,strip(fast),engine);
 assert.equal(r.count,1921);assert.equal(r.ok,true);assert.equal(r.metric.samples,7);
 assert.ok(r.metric.after<r.metric.before&&r.metric.afterMs<r.metric.beforeMs);
 const wrong=compare('inventory-sale',skeleton,strip(fast.replace('return ownedQuantity(units)','return 100')),engine);
 assert.ok(!wrong.ok&&wrong.failed>0&&wrong.detail.includes('saleableQuantity'));assert.equal(wrong.metric,undefined);
});
