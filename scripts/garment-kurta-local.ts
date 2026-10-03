import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {createVisualJob} from '../lib/server/visual-decomposition-jobs';
import {getGarmentJob,claimGarment,closeGarmentDB,type GarmentJob} from '../lib/server/garment-queue';
async function main(){
 if(!process.env.THREADFLO_GARMENT_DATABASE_URL||!process.env.THREADFLO_VISUAL_DATA?.startsWith('/private/tmp/'))throw Error('Isolated local DB and /private/tmp source store required');
 const bytes=await readFile('fixtures/visual-decomposition/kurta_front.png');
 const queued=await createVisualJob(bytes,{name:'kurta_front.png',type:'image/png'},{businessId:process.env.THREADFLO_KURTA_TEST_BUSINESS||'kurta-local-proof'});assert.ok(queued);if(process.env.THREADFLO_KURTA_TEST_BUSINESS)assert.equal(queued.reused,false,'Fresh-run proof cannot use a cached job');
 const started=performance.now();const worker=spawn(process.execPath,['--import','tsx','scripts/garment-worker.ts','--once'],{env:{...process.env,THREADFLO_GARMENT_JOB_ID:queued.id},stdio:['ignore','inherit','inherit']});
 const done=new Promise<void>((resolve,reject)=>worker.on('exit',c=>c===0?resolve():reject(Error(`worker ${c}`))));
 // Separate OS process runs inference. This process polls and attempts recovery.
 let observed=false;
 for(let n=0;n<450;n++){
  const j:GarmentJob=(await getGarmentJob(queued.id))!;
  if(j.status==='processing'){observed=true;assert.equal(await claimGarment('independent-recovery-observer',60,j.id),null);assert.equal(j.attempts,1);}
  if(j.status==='needs_review'||j.status==='failed'){
   console.log(JSON.stringify({id:j.id,status:j.status,attempts:j.attempts,elapsedMs:Math.round(performance.now()-started),history:j.attempt_history,stages:j.stages,runtime:j.output?.runtime,semantic:j.output?.semantic,regions:j.output?.regions.length},null,2));break;
  }
  await new Promise(r=>setTimeout(r,1000));
 }
 await done;assert.ok(observed);const final=(await getGarmentJob(queued.id))!;assert.equal(final.attempts,1);assert.equal(final.status,'needs_review');await closeGarmentDB();
}
main().catch(e=>{console.error(e);process.exitCode=1;void closeGarmentDB();});
