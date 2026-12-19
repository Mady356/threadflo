// No Next request lifetime; run this as a supervised service beside the app.
import {workOneGarment} from '../lib/server/garment-worker';
import {closeGarmentDB} from '../lib/server/garment-queue';
import {createSupabaseAdminClient} from '../lib/supabase/admin';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {stopModelProcesses} from '../lib/server/model-process';
import {classificationScope} from '../lib/server/classification-lane';
import {recoverInvoiceIngestions} from '../lib/server/invoice-ingestion';
// Opt in after validating resident model memory on the worker host.
let stopped=false;process.on('SIGTERM',()=>{stopped=true;});process.on('SIGINT',()=>{stopped=true;});
async function main(){
 const kind=process.env.THREADFLO_WORKER_KIND||'garment';if(kind!=='garment'&&kind!=='invoice'&&kind!=='classification')throw Error('THREADFLO_WORKER_KIND must be invoice, garment or classification');
 const classScope=kind==='classification'?classificationScope():null;
 if(kind==='classification'&&(!classScope||!process.env.TYPESAFE_API_KEY||!process.env.THREADFLO_CLASSIFICATION_BUDGET_EPOCH||process.env.THREADFLO_GARMENT_DATABASE_URL))
  throw Error('Classification worker requires scope, server-side Jev credential, budget epoch and Supabase.');
 const boot=performance.now();
 const localAcceptance=process.env.POST_PHASE7_AUTH_ACCEPTANCE==='1';
 if(localAcceptance){
  const target=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL||process.env.SUPABASE_URL||'');
  if(target.protocol!=='http:'||!['127.0.0.1','localhost'].includes(target.hostname)||target.port!=='55561'||target.pathname!=='/'||target.username||target.password||target.search||target.hash)throw Error('Local acceptance requires Supabase on loopback port 55561 only.');
  const database=new URL(process.env.DATABASE_URL||'');
  if(!['postgres:','postgresql:'].includes(database.protocol)||!['127.0.0.1','localhost'].includes(database.hostname)||database.port!=='55562'||database.pathname!=='/postgres'||database.username!=='postgres'||database.search||database.hash)throw Error('Local acceptance requires PostgreSQL on loopback port 55562/postgres only.');
  if(process.env.THREADFLO_GARMENT_DATABASE_URL)throw Error('Local Supabase acceptance must use the real Supabase worker RPCs, not the local queue fixture.');
 }
 const workerId=randomUUID();
 let stopHeartbeat:ReturnType<typeof setInterval>|undefined;
 if(!process.env.THREADFLO_GARMENT_DATABASE_URL){
  const expected=process.env.THREADFLO_EXPECTED_SUPABASE_REF,url=process.env.NEXT_PUBLIC_SUPABASE_URL||process.env.SUPABASE_URL;
  if(!localAcceptance&&(!expected||!url||new URL(url).hostname!==`${expected}.supabase.co`))throw Error('Explicit worker project binding required; refusing to claim jobs.');
  const capabilities=classScope?{classificationScope:classScope.heartbeatScope}:kind==='invoice'?null:JSON.parse((await promisify(execFile)(process.env.THREADFLO_VISION_PYTHON||'.venv-vision/bin/python',['scripts/garment-readiness.py'],{timeout:30000,maxBuffer:100000})).stdout);
  if(kind==='garment' && process.env.THREADFLO_CAP_COMPARISON_EXPERIMENT==='1' && process.env.THREADFLO_CAP_MATCH_BUSINESS_ID && process.env.THREADFLO_CAP_MATCH_ENTITY_ID){
   const {readGallery}=await import('../lib/server/cap-match-worker');
   const {capScopeId}=await import('../lib/server/cap-match-scope');
   const business=process.env.THREADFLO_CAP_MATCH_BUSINESS_ID,entity=process.env.THREADFLO_CAP_MATCH_ENTITY_ID;
   await readGallery(business,entity);
   if(!capabilities.models?.dino?.checkpointVerified || !capabilities.models?.dino?.sourceVerified)
    throw Error('Cap matching requires the pinned DINO source and checkpoint.');
   capabilities.capDesignScope=capScopeId(business,entity);
  }
  let publishing=false;
  if(classScope){
   const {data,error}=await createSupabaseAdminClient().from('visual_classification_budgets').select('epoch').eq('epoch',process.env.THREADFLO_CLASSIFICATION_BUDGET_EPOCH!).maybeSingle();
   if(error||!data)throw Error('Classification budget epoch is unavailable.');
   console.info('[classification-worker]',{event:'startup',ms:Math.round(performance.now()-boot)});
  }
  const heartbeat=async()=>{if(publishing)return;publishing=true;try{const r=await createSupabaseAdminClient().from('product_worker_heartbeats').upsert({worker_id:workerId,version:'product-photo-integration-v1',capabilities,last_seen:new Date().toISOString()});if(r.error)console.error('[worker-readiness]',{status:'unavailable'});}finally{publishing=false;}};
  if(kind!=='invoice'){await heartbeat();stopHeartbeat=setInterval(()=>void heartbeat().catch(()=>undefined),30000);}
 }
 const leaseSeconds=Number(process.env.THREADFLO_GARMENT_LEASE_SECONDS||60),heartbeatMs=Number(process.env.THREADFLO_GARMENT_HEARTBEAT_MS||10000);
 try{do{if(kind==='invoice'&&!process.env.THREADFLO_GARMENT_DATABASE_URL)await recoverInvoiceIngestions().catch(()=>console.error('[invoice-ingestion] recovery unavailable'));const worked=await workOneGarment(workerId,{leaseSeconds,heartbeatMs},process.env.THREADFLO_GARMENT_JOB_ID||null,kind);if(process.argv.includes('--once'))break;if(!worked)await new Promise(r=>setTimeout(r,1000));}while(!stopped);}finally{stopModelProcesses();if(stopHeartbeat)clearInterval(stopHeartbeat);await closeGarmentDB();}
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Worker unavailable');process.exitCode=1;});
