import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowed,allowance,policyOK} from './loops.mjs';
import {deploy} from './promote.mjs';
import {randomUUID} from 'node:crypto';
const base='b'.repeat(40),p={base,components:['module:inventory'],starts:6,tasks:2,minutes:30,mode:'draft',repairs:true};
test('loop scope, policy and start ceilings',()=>{
 assert.ok(policyOK(p,base));
 for(const v of [{starts:0},{tasks:0},{minutes:481},{mode:'prod'},{components:[]},{starts:25},{components:['all']},{replay:['a'.repeat(64)]}])assert.ok(!policyOK({...p,...v},base));
 assert.deepEqual([0,1,2,3,4,5,6].map(n=>allowance(p,n)),[2,1,1,0,0,null,null]);
 const row={component:'module:inventory',path:'lib/inventory/domain.ts',check:'inventory-sale'};
 assert.ok(allowed(row,p));
 for(const path of ['lib/inventory/auth.ts','lib/inventory/permissions.ts','lib/orders.ts','app/api/colour-inventory/route.ts','../lib/inventory/domain.ts','lib/inventory/../domain.ts'])assert.ok(!allowed({...row,path},p));
 assert.ok(!allowed({...row,check:'static'},p));
});
function harness(){
 const calls=[],network='a'.repeat(64),container='b'.repeat(64),image='sha256:'+'c'.repeat(64);
 const state={State:{Running:true},Image:image,HostConfig:{NetworkMode:network},NetworkSettings:{Ports:{'3000/tcp':[{HostIp:'127.0.0.1',HostPort:'12345'}]}}};
 const run=async a=>{calls.push(a);if(a[0]==='network')return network;if(a[0]==='create')return container;if(a[0]==='inspect')return JSON.stringify([state]);return ''};
 const options={id:randomUUID(),paths:['lib/inventory/domain.ts'],folder:'/tmp/example',image,guard:async()=>{},run,pause:async()=>{},request:async url=>{assert.equal(url,'http://127.0.0.1:12345/');return new Response(null,{status:200})}};
 return {calls,state,options};
}
test('preview restricts network, privilege, files and binding. Cleanup is scoped to created resources',async()=>{
 const {calls,options}=harness(),r=await deploy(options);
 assert.equal(r.port,12345);assert.ok(calls[0].includes('--internal'));
 const create=calls[1];for(const v of ['--cap-drop=ALL','127.0.0.1::3000','node','--security-opt=no-new-privileges'])assert.ok(create.includes(v));
 assert.ok(!create.some(x=>/^(--env|-e|-v|--volume|--mount)$/.test(x)));
 await r.rollback();assert.deepEqual(calls.slice(-2).map(a=>a[0]),['rm','network']);
});
test('failed checks and stops remove the preview and its network',async()=>{
 for(const issue of ['start','stop','network','image','public','redirect','unhealthy']){
  const {calls,state,options}=harness();
  if(issue==='start')state.State.Running=false;
  if(issue==='stop'){let count=0;options.guard=async()=>{if(++count>1)throw Error('stop')}}
  if(issue==='network')state.HostConfig.NetworkMode='host';
  if(issue==='image')state.Image='substitution';
  if(issue==='public')state.NetworkSettings.Ports['3000/tcp'][0].HostIp='0.0.0.0';
  if(issue==='redirect')options.request=async()=>new Response(null,{status:302,headers:{location:'https://example.invalid'}});
  if(issue==='unhealthy')options.request=async()=>new Response(null,{status:500});
  await assert.rejects(deploy(options));assert.deepEqual(calls.slice(-2).map(a=>a[0]),['rm','network']);
 }
});
