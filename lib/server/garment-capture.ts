import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {stableJSON} from '@/lib/smart-capture/views';
import {captureDB,captureCheck,captureAsset,clothingProfile,sourceBytes} from './smart-capture';
import type {OperationalActor} from './operational/authz';
import {enqueueGarment,type GarmentJob} from './garment-queue';
import {appendVisual} from '@/lib/smart-capture/profile';
import {garmentMapping,GARMENT_MAPPING_VERSION} from '@/lib/smart-capture/garment-mapping';
import {clothingProposals,visionModel,type VisionFile} from './vision-provider';
import type {VisualProposal} from '@/lib/smart-capture/validation';
import {analyseGarmentBytes,type WorkerContext} from './garment-worker';

export async function enqueueCaptureGarment(a:OperationalActor,row:any){
 const profile=await clothingProfile(a,row.profile_id);
 return enqueueGarment({businessId:a.businessId,captureRunId:row.id,key:`${row.input_key}:garment-v1`,payload:{kind:'capture',businessId:a.businessId,userId:a.userId,captureId:row.id,profileId:profile.id,assetIds:row.asset_ids,profileAssets:profile.document.assets,components:profile.document.components,category:profile.document.catalogue_kind}});
}
export async function workerActor(job:Pick<GarmentJob,'business_id'|'job_input'>):Promise<OperationalActor>{
 const db=captureDB();const user=captureCheck(await db.from('user_profiles').select('business_id,role').eq('user_id',job.job_input.userId).eq('business_id',job.business_id).maybeSingle());
 if(!user||!['owner','admin','manager','purchase','inventory','production'].includes(user.role))throw Error('Capture permission revoked');
 const group=captureCheck(await db.from('business_groups').select('id,is_demo').or(`auth_business_id.eq.${job.business_id},id.eq.${job.business_id}`).maybeSingle());
 return {userId:job.job_input.userId,businessId:job.business_id,businessGroupId:group?.id||job.business_id,role:user.role,isDemo:Boolean(group?.is_demo)};
}
export async function runCaptureGarment(job:GarmentJob,ctx:WorkerContext){
 const actor=await workerActor(job),input=job.job_input;let output=job.output||{views:{},quick:null},sequence=0;
 const original=await clothingProfile(actor,input.profileId);
 const stages:any[]=job.stages||[];
 const publish=async(op:string,status='processing',profileRevision?:number,profileDocument?:unknown)=>ctx.publish(`${job.claim_token}:${op}`,{status,stages,output,profileRevision,profileDocument});
 async function importProposal(proposal:VisualProposal,key:string,geometry=false){
  // Every retry rereads current human decisions. The RPC atomically fences the
  // lease AND the profile CAS; a retake/category change is rejected by SQL.
  for(let n=0;n<4;n++){
   const latest=await clothingProfile(await workerActor(job),input.profileId);
   if(latest.document.analysis_runs.some((r:{run_id:string})=>r.run_id===key))return;
   const document=appendVisual(latest.document,proposal,{id:key,model:geometry?GARMENT_MAPPING_VERSION:visionModel(),assetIds:input.assetIds,at:new Date().toISOString(),trustedGeometry:geometry,mappingVersion:geometry?GARMENT_MAPPING_VERSION:undefined});
   try{await publish(`import:${key}`, 'processing',latest.revision,document);return;}catch(e){if((e as {code?:string}).code!=='40001'||n===3)throw e;}
  }
 }
 const files:(VisionFile&{assetId:string})[]=[];
 for(const id of input.assetIds){ctx.signal.throwIfAborted();const row=await captureAsset(actor,id);const bytes=await sourceBytes(actor,row);files.push({assetId:id,name:`${id}.jpg`,mime:'image/jpeg',bytes:await sharp(bytes).rotate().jpeg({quality:94}).toBuffer()});}
 // Existing quick provider, same canonical review. No new model is introduced.
 // Save raw quick output before importing, so mapping retry does not pay twice.
 if(!output.quick&&process.env.OPENAI_API_KEY){
  ctx.signal.throwIfAborted();
  try{output.quick=await clothingProposals(files,original.document);stages.push({id:'quick_details',status:'ready'});await publish(`quick-raw:${sequence++}`);}catch{stages.push({id:'quick_details',status:'failed',error:'quick_analysis_unavailable'});await publish(`quick-failed:${sequence++}`);}
 }
 if(output.quick)await importProposal(output.quick,`${job.id}:quick`);
 for(const file of files){
  const result=await analyseGarmentBytes(file.bytes,{name:file.name,type:file.mime},job,ctx,output.views[file.assetId],async raw=>{
   output.views[file.assetId]=raw;
   const mapped=garmentMapping(raw,original.document,file.assetId);
   output.mappings={...output.mappings,[file.assetId]:{version:GARMENT_MAPPING_VERSION,profileRevision:original.revision,...mapped}};
   const quickStages=stages.filter(s=>s.id==='quick_details');
   stages.splice(0,stages.length,...quickStages,...Object.entries(output.views).flatMap(([asset,r])=>(r as any).pipelineRun.stages.map((s:any)=>({...s,assetId:asset}))));
   await publish(`raw:${sequence++}`);
   const proposal=mapped.proposal;
   if(proposal.observations.length)await importProposal(proposal,`${job.id}:${file.assetId}:${createHash('sha256').update(stableJSON(proposal)).digest('hex').slice(0,20)}`,true);
  });
  output.views[file.assetId]=result;
 }
 stages.push({id:'canonical_import',status:'ready'});await publish('complete','needs_review');
}
