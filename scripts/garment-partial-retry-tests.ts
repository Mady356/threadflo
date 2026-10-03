import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {localGarmentDB,closeGarmentDB,retryGarment} from '../lib/server/garment-queue';
async function main(){
 const url=process.env.THREADFLO_GARMENT_DATABASE_URL;
 assert(url&&new URL(url).pathname==='/threadflo_garment_integration_20261003_new','Only the new integration fixture database is permitted');
 assert(process.env.THREADFLO_VISUAL_DATA?.startsWith('/private/tmp/threadflo-kurta-integration.'),'Use the original isolated kurta source store');
 const db=localGarmentDB()!;
 const before=(await db.query("select * from visual_pipeline_runs where job_input->>'businessId'='kurta-local-proof' and status in ('needs_review','failed') order by created_at desc limit 1")).rows[0];
 assert(before?.output?.semantic?.status==='unavailable');
 if(!(await db.query("select to_regclass('public.product_worker_heartbeats') present")).rows[0].present)await db.query(await readFile('supabase/migrations/041_product_worker_readiness.sql','utf8'));
 assert.equal(await retryGarment('kurta-local-proof',before.id),true);
 const worker=spawn(process.execPath,['--import','tsx','scripts/garment-worker.ts'],{env:{...process.env,THREADFLO_GARMENT_JOB_ID:before.id},stdio:['ignore','ignore','inherit']});
 try{
  for(let n=0;n<260;n++){
   await new Promise(r=>setTimeout(r,1000));
   const row=(await db.query('select * from visual_pipeline_runs where id=$1',[before.id])).rows[0];
   if(row.attempts>before.attempts&&['needs_review','failed'].includes(row.status)){
    assert.equal(row.status,'needs_review');assert.equal(row.attempts,before.attempts+1);
    assert.deepEqual(row.output.runtime,before.output.runtime,'Successful SAM and DINO output must be reused, not recomputed');
    console.log(JSON.stringify({passed:'Independent worker partial retry: same job, retained successful model outputs, one additional attempt',semantic:row.output.semantic.status,semanticError:row.output.semantic.error}));return;
   }
  }
  throw Error('Partial retry did not finish within bounded test window');
 }finally{worker.kill('SIGTERM');await new Promise<void>(r=>worker.once('exit',()=>r()));await closeGarmentDB();}
}
void main().catch(e=>{console.error(e.message);process.exitCode=1;void closeGarmentDB();});
