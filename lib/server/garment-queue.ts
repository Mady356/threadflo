import {createHash,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {createSupabaseAdminClient} from '@/lib/supabase/admin';

export type GarmentJob={id:string;business_id:string;image_id:string|null;capture_run_id:string|null;job_key:string;job_input:Record<string,any>;output:any;status:string;stages:any[];attempts:number;claim_token:string;worker_id:string;lease_until:string;started_at:string;created_at:string;completed_at:string|null;error:string|null;attempt_history:any[]};
let pool:Pool|undefined;
export function localGarmentDB(){
 const url=process.env.THREADFLO_GARMENT_DATABASE_URL;if(!url)return null;
 if(!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))throw Error('Local garment database must use loopback');
 return pool||(pool=new Pool({connectionString:url,max:4,connectionTimeoutMillis:5000,query_timeout:10000}));
}
export async function closeGarmentDB(){await pool?.end();pool=undefined;}
export function queueBusinessId(business:string){if(!localGarmentDB())return business;const hex=createHash('sha256').update(business).digest('hex');return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;}
export async function garmentRPC<T>(name:string,args:Record<string,unknown>):Promise<T>{
 if(!['enqueue_garment_job','claim_garment_job','claim_capture_job','claim_capture_job_scoped','renew_garment_job','publish_garment_job','retry_garment_job','cancel_garment_job','set_capture_selection'].includes(name))throw Error('Unknown worker operation');
 const db=localGarmentDB();
 if(db){const keys=Object.keys(args);const {rows}=await db.query(`select public.${name}(${keys.map((k,i)=>`${k} => $${i+1}`).join(',')}) as value`,Object.values(args).map(v=>v&&typeof v==='object'?JSON.stringify(v):v));return rows[0].value;}
 const {data,error}=await createSupabaseAdminClient().rpc(name,args);if(error){const failure=new Error(error.message);Object.assign(failure,{code:error.code});throw failure;}return data as T;
}
export async function getGarmentJob(id:string):Promise<GarmentJob|null>{
 const db=localGarmentDB();if(db)return (await db.query('select * from visual_pipeline_runs where id=$1 and lease_protocol=1',[id])).rows[0]||null;
 const {data,error}=await createSupabaseAdminClient().from('visual_pipeline_runs').select('*').eq('id',id).eq('lease_protocol',1).maybeSingle();if(error)throw Error('Garment worker storage unavailable; migration 031 is required.');return data;
}
export async function garmentJobsForBusiness(business:string):Promise<GarmentJob[]>{
 const id=queueBusinessId(business),db=localGarmentDB();if(db)return (await db.query('select * from visual_pipeline_runs where business_id=$1 and lease_protocol=1 order by created_at desc limit 200',[id])).rows;
 const {data,error}=await createSupabaseAdminClient().from('visual_pipeline_runs').select('*').eq('business_id',id).eq('lease_protocol',1).order('created_at',{ascending:false}).limit(200);if(error)throw Error('Garment worker storage unavailable; migration 031 is required.');return data||[];
}
export async function garmentForCapture(id:string):Promise<GarmentJob|null>{
 const db=localGarmentDB();if(db)return (await db.query('select * from visual_pipeline_runs where capture_run_id=$1 and lease_protocol=1 order by created_at desc limit 1',[id])).rows[0]||null;
 const {data,error}=await createSupabaseAdminClient().from('visual_pipeline_runs').select('*').eq('capture_run_id',id).eq('lease_protocol',1).order('created_at',{ascending:false}).limit(1);if(error)throw Error('Garment worker migration 031 is required.');return data?.[0]||null;
}
/** Polling never loads vectors, decomposition output, job inputs or lease tokens. */
export async function garmentStatusForCapture(id:string){
 const columns='id,status,stages,started_at,attempts,error,lease_until',db=localGarmentDB();
 if(db)return (await db.query(`select ${columns} from visual_pipeline_runs where capture_run_id=$1 and lease_protocol=1 order by created_at desc limit 1`,[id])).rows[0]||null;
 const {data,error}=await createSupabaseAdminClient().from('visual_pipeline_runs').select(columns).eq('capture_run_id',id).eq('lease_protocol',1).order('created_at',{ascending:false}).limit(1);
 if(error)throw Error('Analysis status unavailable.');return data?.[0]||null;
}
export async function enqueueGarment(input:{businessId:string;imageId?:string;captureRunId?:string;key:string;payload:Record<string,unknown>}){
 const business=queueBusinessId(input.businessId),db=localGarmentDB();
 if(db&&input.imageId){
  // Local test database only; never create tenants/records in hosted Supabase.
  await db.query('insert into businesses(id) values($1) on conflict do nothing',[business]);
  await db.query('insert into visual_product_images(id,business_id) values($1,$2) on conflict do nothing',[input.imageId,business]);
 }
 const id=await garmentRPC<string>('enqueue_garment_job',{p_id:randomUUID(),p_business:business,p_image:input.imageId||null,p_capture:input.captureRunId||null,p_key:input.key,p_input:input.payload});
 return (await getGarmentJob(id))!;
}
export const claimGarment=(worker:string,lease=60,id:string|null=null)=>garmentRPC<GarmentJob|null>('claim_garment_job',{p_worker:worker,p_lease_seconds:lease,p_id:id});
export const claimCapture=(worker:string,kind:'invoice'|'garment',lease=60,id:string|null=null)=>garmentRPC<GarmentJob|null>('claim_capture_job',{p_worker:worker,p_lease_seconds:lease,p_id:id,p_kind:kind});
export const claimClassification=(worker:string,lease:number,id:string|null,scope:{businessId:string;entityId:string})=>
 garmentRPC<GarmentJob|null>('claim_capture_job_scoped',{p_worker:worker,p_lease_seconds:lease,p_id:id,p_kind:'classification',p_classification_business:scope.businessId,p_classification_entity:scope.entityId});
export const renewGarment=(job:GarmentJob,lease=60)=>garmentRPC<boolean>('renew_garment_job',{p_id:job.id,p_token:job.claim_token,p_lease_seconds:lease});
export const retryGarment=(business:string,id:string)=>garmentRPC<boolean>('retry_garment_job',{p_business:queueBusinessId(business),p_id:id});
export async function publishGarment(job:GarmentJob,operation:string,values:{status?:string;stages?:any[];output?:unknown;error?:string|null;profileRevision?:number;profileDocument?:unknown}){
 return garmentRPC<boolean>('publish_garment_job',{p_id:job.id,p_token:job.claim_token,p_key:job.job_key,p_op:operation,p_status:values.status||'processing',p_stages:values.stages||[],p_output:values.output??null,p_error:values.error||null,p_profile_revision:values.profileRevision??null,p_profile_document:values.profileDocument??null});
}
