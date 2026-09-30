import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {enqueueGarment,claimGarment,getGarmentJob,publishGarment,renewGarment,closeGarmentDB,localGarmentDB,queueBusinessId,garmentRPC} from '../lib/server/garment-queue';
import {runOwnedGarment} from '../lib/server/garment-worker';
const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function make(businessId=`lease-test-${randomUUID()}`){return enqueueGarment({businessId,imageId:randomUUID(),key:randomUUID(),payload:{businessId}});}
function child(action:string,id:string){
 const p=spawn(process.execPath,['--import','tsx','scripts/garment-lease-child.ts',action,id],{stdio:['pipe','pipe','inherit'],env:process.env});const events:any[]=[];let buffer='';
 p.stdout.on('data',b=>{buffer+=b;let pos;while((pos=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,pos);buffer=buffer.slice(pos+1);if(line)events.push(JSON.parse(line));}});
 return {p,events,done:new Promise<void>((resolve,reject)=>p.on('exit',code=>code===0?resolve():reject(Error(`child ${code}`))))};
}
async function waitEvent(c:ReturnType<typeof child>){for(let n=0;n<100&&!c.events.length;n++)await pause(25);assert.ok(c.events.length);}
async function main(){
 const j=await make(),a=child('hold',j.id);await waitEvent(a);
 for(let n=0;n<12;n++){assert.equal(await claimGarment('observer',1,j.id),null);assert.equal((await getGarmentJob(j.id))!.attempts,1);await pause(180);}
 await a.done;assert.equal((await getGarmentJob(j.id))!.status,'needs_review');console.log('PASS healthy independent process, heartbeat beyond lease, read-only observations');
 const race=await make(),x=child('claim',race.id),y=child('claim',race.id);await Promise.all([x.done,y.done]);assert.equal([...x.events,...y.events].filter(e=>e.token).length,1);console.log('PASS independent simultaneous claims, one owner');
 const stale=await make(),old=child('stale',stale.id);await waitEvent(old);await pause(1150);
 await Promise.all([claimGarment('recover-1',1,stale.id),claimGarment('recover-2',1,stale.id)]);
 assert.equal((await getGarmentJob(stale.id))!.attempts,1);await pause(2100);
 const next=await claimGarment('replacement',5,stale.id);assert.ok(next);assert.equal(next.attempts,2);
 assert.equal(await publishGarment(next,'done',{status:'needs_review',output:{winner:'B'}}),true);
 assert.equal(await publishGarment(next,'done',{status:'needs_review',output:{winner:'duplicate'}}),true);
 old.p.stdin.write('resume\n');await old.done;assert.deepEqual(old.events[1],{event:'stale',renew:false,partial:false,final:false,error:false});assert.deepEqual((await getGarmentJob(stale.id))!.output,{winner:'B'});console.log('PASS expiry, single recovery, stale renewal/partial/final/error fenced, lost-response reconciliation');
 const hung=await make(),h=await claimGarment('hung',5,hung.id);assert.ok(h);
 await runOwnedGarment(h,async()=>new Promise(()=>{}),{leaseSeconds:5,heartbeatMs:100,deadlineMs:250});assert.equal((await getGarmentJob(hung.id))!.error,'job_deadline_exceeded');assert.equal(await renewGarment(h),false);console.log('PASS hung deadline stops heartbeat and marks correct error');
 const killed=await make(),dead=child('stale',killed.id);await waitEvent(dead);const deadExit=dead.done.catch(()=>undefined);dead.p.kill('SIGKILL');await deadExit;
 assert.equal(await claimGarment('too-early',1,killed.id),null);await pause(1150);assert.equal(await claimGarment('expired',1,killed.id),null);await pause(2100);
 const recovered=await claimGarment('after-kill',5,killed.id);assert.ok(recovered);assert.equal(recovered.attempts,2);
 await publishGarment(recovered,'basic',{output:{basic:'saved'}});await publishGarment(recovered,'advanced-failed',{status:'failed',error:'model_timeout'});assert.deepEqual((await getGarmentJob(killed.id))!.output,{basic:'saved'});console.log('PASS killed process recovery and partial output survives stage failure');
 const first=await make(),second=await make();assert.ok(await claimGarment('capacity-a',5,first.id));assert.ok(await claimGarment('capacity-b',5,second.id));console.log('PASS two different jobs progress');
 const db=localGarmentDB()!;const forbidden=await make();await db.query('set role authenticated');await assert.rejects(db.query('select claim_garment_job($1,60,$2)',['browser',forbidden.id]));await db.query('reset role');
 assert.notEqual(queueBusinessId('lease-test'),queueBusinessId('another-tenant'));console.log('PASS browser RPC denied');
 const cancelled=await make('lease-cancel-test'),owner=await claimGarment('cancel-test',5,cancelled.id);assert.ok(owner);
 assert.equal(await garmentRPC('cancel_garment_job',{p_business:queueBusinessId('another-tenant'),p_id:cancelled.id}),false);
 assert.equal(await garmentRPC('cancel_garment_job',{p_business:queueBusinessId('lease-cancel-test'),p_id:cancelled.id}),true);
 assert.equal(await renewGarment(owner),false);assert.equal(await publishGarment(owner,'late',{status:'needs_review'}),false);
 assert.equal((await getGarmentJob(cancelled.id))!.error,'cancelled_by_user');console.log('PASS cancellation is tenant-scoped and fences late writes');
 const tenant=`capacity-${randomUUID()}`,capA=await make(tenant),capB=await make(tenant),capC=await make(tenant);
 assert.ok(await claimGarment('cap-a',5,capA.id));assert.ok(await claimGarment('cap-b',5,capB.id));assert.equal(await claimGarment('cap-c',5,capC.id),null);assert.equal((await getGarmentJob(capC.id))!.attempts,0);
 console.log('PASS tenant capacity rejects excess claims without consuming retries');await closeGarmentDB();
}
main().catch(e=>{console.error(e);process.exitCode=1;void closeGarmentDB();});
