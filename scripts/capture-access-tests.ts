import assert from 'node:assert/strict';
import {assertCaptureAccess} from '../lib/server/capture-access';
import type {OperationalActor} from '../lib/server/operational/authz';
const entity='40000000-0000-4000-8000-000000000004';
const actor:OperationalActor={userId:'user',businessId:'business',businessGroupId:'group',role:'purchase',isDemo:false};
function database(permissions:Record<string,boolean>[] = [{view:true,sales_entry:false,browse_sale_products:false}], branch=true, failure=false) {
  const calls:{table:string;filters:Record<string,unknown>}[]=[];
  const db={from(table:string){const call={table,filters:{} as Record<string,unknown>};calls.push(call);
    const result=()=>({data:table==='company_entities'?(branch?{id:entity}:null):permissions.map(p=>({permissions:p})),error:failure?{message:'unavailable'}:null});
    const q={select(){return q},eq(k:string,v:unknown){call.filters[k]=v;return q},maybeSingle(){return Promise.resolve(result())},then(resolve:(v:unknown)=>unknown){return Promise.resolve(result()).then(resolve)}};return q;
  }};
  return {db:db as unknown as Parameters<typeof assertCaptureAccess>[0],calls};
}
async function main(){
  const allowed=database();await assertCaptureAccess(allowed.db,actor,entity,'invoice');
  assert.deepEqual(allowed.calls[0].filters,{id:entity,business_group_id:'group'});
  assert.deepEqual(allowed.calls[1].filters,{user_id:'user',company_entity_id:entity});
  for(const role of ['inventory','production'] as const)await assertCaptureAccess(database().db,{...actor,role},entity,'product');
  for(const role of ['owner','admin','manager'] as const)await assertCaptureAccess(database([]).db,{...actor,role},entity,'invoice');
  for(const role of ['owner','purchase'] as const){
    await assert.rejects(assertCaptureAccess(database([{view:false}]).db,{...actor,role},entity,'invoice'),/revoked/);
    await assert.rejects(assertCaptureAccess(database([{view:true,purchase_entry:false}]).db,{...actor,role},entity,'invoice'),/revoked/);
    await assert.rejects(assertCaptureAccess(database([],false).db,{...actor,role},entity,'invoice'),/current business/);
  }
  await assert.rejects(assertCaptureAccess(database([]).db,actor,entity,'invoice'),/do not have access/);
  await assert.rejects(assertCaptureAccess(database().db,{...actor,role:'sales'},entity,'invoice'),/role/);
  await assert.rejects(assertCaptureAccess(database().db,actor,'undefined','invoice'),/no valid branch/);
  await assert.rejects(assertCaptureAccess(database().db,actor,entity,'other'),/Invalid capture mode/);
  await assert.rejects(assertCaptureAccess(database([],true,true).db,actor,entity,'invoice'),(e:unknown)=>e instanceof Error&&'status' in e&&e.status===503);
  console.log('PASS capture-only branch access: Sales denial no longer blocks Purchase; role, explicit denial, tenant, missing grant and database failure remain fail-closed. No writes performed.');
}
void main();
