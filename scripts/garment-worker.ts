// No Next request lifetime; run this as a supervised service beside the app.
import {workOneGarment} from '../lib/server/garment-worker';
import {closeGarmentDB} from '../lib/server/garment-queue';
let stopped=false;process.on('SIGTERM',()=>{stopped=true;});process.on('SIGINT',()=>{stopped=true;});
async function main(){
 const leaseSeconds=Number(process.env.THREADFLO_GARMENT_LEASE_SECONDS||60),heartbeatMs=Number(process.env.THREADFLO_GARMENT_HEARTBEAT_MS||10000);
 const kind=process.env.THREADFLO_WORKER_KIND||'garment';if(kind!=='garment'&&kind!=='invoice')throw Error('THREADFLO_WORKER_KIND must be invoice or garment');
 do{const worked=await workOneGarment(undefined,{leaseSeconds,heartbeatMs},process.env.THREADFLO_GARMENT_JOB_ID||null,kind);if(process.argv.includes('--once'))break;if(!worked)await new Promise(r=>setTimeout(r,1000));}while(!stopped);
 await closeGarmentDB();
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Worker unavailable');process.exitCode=1;});
