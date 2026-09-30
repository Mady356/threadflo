import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {enqueueGarment,claimGarment,getGarmentJob,closeGarmentDB,garmentRPC,queueBusinessId} from '../lib/server/garment-queue';

async function main(){
 const base=process.env.THREADFLO_LOCAL_TEST_URL;
 if(!process.env.THREADFLO_GARMENT_DATABASE_URL||!base||new URL(base).hostname!=='localhost')throw Error('Explicit isolated local database and localhost test server required');
 const business='poll-only-local-test';
 const job=await enqueueGarment({businessId:business,imageId:randomUUID(),key:randomUUID(),payload:{businessId:business}});
 const headers={cookie:`satvaseekr_dev_auth=1; threadflo_visual_business=${business}`};
 async function poll(attempts:number,status:string){
  for(let n=0;n<5;n++){
   const response=await fetch(`${base}/api/visual-decomposition/jobs/${job.id}`,{headers,redirect:'manual'});
   assert.equal(response.status,200);const body=await response.json();assert.equal(body.attempt,attempts);assert.equal(body.status,status);
   assert.equal('claim_token'in body,false);assert.equal('job_input'in body,false);
  }
  const current=(await getGarmentJob(job.id))!;assert.equal(current.attempts,attempts);assert.equal(current.status,status);
 }
 await poll(0,'queued');assert.ok(await claimGarment('poll-test-owner',60,job.id));await poll(1,'processing');
 await garmentRPC('cancel_garment_job',{p_business:queueBusinessId(business),p_id:job.id});
 console.log('PASS actual HTTP status polling: queued and processing jobs remain unchanged; no claim tokens returned');await closeGarmentDB();
}
void main().catch(e=>{console.error(e);process.exitCode=1;void closeGarmentDB();});
