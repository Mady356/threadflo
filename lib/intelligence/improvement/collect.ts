import type {SupabaseClient} from '@supabase/supabase-js';
import {acceptedProjection,validateProfile,type ClothingProfile} from '@/lib/smart-capture/validation';
import {type Label,buildDataset,trainingGate} from './dataset';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';

async function pages(db:SupabaseClient,table:string,columns:string,business?:string){
 const all:Record<string,any>[]=[];
 for(let start=0;;start+=500){let q=db.from(table).select(columns).order('id').range(start,start+499);if(business)q=q.eq('business_id',business);const r=await q;if(r.error)throw Error(`${table}: ${r.error.message}`);all.push(...r.data as Record<string,any>[]);if(r.data.length<500)return all;}
}
/** Read-only audit. Missing permission is withheld; no storage download without consent. */
export async function collectVerified(db:SupabaseClient,version:string,business?:string){
 const profiles=await pages(db,'clothing_profiles','id,business_id,target_type,target_id,revision,document',business);
 const permissions=await db.from('intelligence_data_permissions').select('business_id,data_use,updated_at');
 if(permissions.error&&!/schema cache|does not exist/i.test(permissions.error.message))throw Error('Consent lookup failed');
 const consent=new Map((permissions.data||[]).map(r=>[r.business_id,r]));
 const labels:Label[]=[];const verifiedAssets=new Set<string>();let reviewedValues=0,invalidProfiles=0;
 for(const row of profiles){
  let p:ClothingProfile;try{p=validateProfile(row.document);}catch{invalidProfiles++;continue;}
  const accepted=Array.from(acceptedProjection(p).values());reviewedValues+=accepted.length;
  for(const o of accepted)for(const id of o.evidence_ids){const e=p.evidence.find(e=>e.evidence_id===id);if(e?.kind==='image_region')verifiedAssets.add(`${row.business_id}:${e.asset_id}`);}
  const permission=consent.get(row.business_id);
  if(permission?.data_use!=='business_improvement')continue;
  // No draft identities, ambiguous set components or missing bindings in production exports.
  if(row.target_type!=='product'||p.components.length!==1)continue;
  const product=await db.from('products').select('id,status,parent_product_id,advayam_design_ref,supplier_id,metadata').eq('id',row.target_id).maybeSingle();
  if(product.error)throw Error('Product identity query failed');if(!product.data||product.data.status==='archived')continue;
  // Explicit design links take precedence over individual piece IDs.
  let rootProduct=product.data;const ancestors=new Set<string>();
  while(rootProduct.parent_product_id){if(ancestors.has(rootProduct.id)||ancestors.size>=16)throw Error('Ambiguous product ancestry');ancestors.add(rootProduct.id);const parent=await db.from('products').select('id,status,parent_product_id,advayam_design_ref,supplier_id,metadata').eq('id',rootProduct.parent_product_id).single();if(parent.error)throw Error('Missing design ancestor');rootProduct=parent.data;}
  const meta=rootProduct.metadata||{};
  const designId=rootProduct.advayam_design_ref?`design:${rootProduct.advayam_design_ref}`:meta.supplier_item_code&&rootProduct.supplier_id?`supplier:${rootProduct.supplier_id}:${meta.supplier_item_code}`:rootProduct.id;
  const binding=await db.from('product_profile_bindings').select('product_id,business_id,draft_id,line_id').eq('profile_id',row.id).maybeSingle();
  if(binding.error)throw Error('Binding query failed');
  const jobs=await db.from('visual_pipeline_runs').select('output,job_input').eq('business_id',row.business_id).eq('job_input->>profileId',row.id).order('created_at',{ascending:false}).limit(20);
  if(jobs.error)throw Error('Embedding source query failed');
  for(const asset of p.assets.filter(a=>a.kind==='image')){
   const stored=await db.from('capture_assets').select('id,business_id,target_type,target_id,line_id,status,original_path').eq('id',asset.asset_id).eq('business_id',row.business_id).maybeSingle();
   if(stored.error)throw Error('Image identity query failed');const a=stored.data;
   const linked=a&&(a.target_type==='product'&&a.target_id===row.target_id||a.target_type==='draft'&&binding.data?.business_id===row.business_id&&binding.data?.product_id===row.target_id&&binding.data?.draft_id===a.target_id&&binding.data?.line_id===a.line_id);
   if(!a||a.status!=='stored'||!linked)continue;
   // Verify current object access, not a stale public/signed URL.
   const object=await db.storage.from('satvaseekr-evidence').info(a.original_path);if(object.error)continue;
   const raw=jobs.data?.map(j=>j.output?.views?.[a.id] as Decomposition|undefined).find(Boolean);
   if(!raw?.image.sha256)continue;
   let embedding:Decomposition['embeddings'][number]|undefined;
   const labelEvidence=(observationId:string,value:unknown)=>{
    const review=[...(p.visual_label_reviews||[])].reverse().find(r=>r.observation_id===observationId&&r.asset_id===a.id);
    embedding=undefined;
    if(!review)return {};
    const matching=jobs.data?.find(j=>j.output?.views?.[a.id]?.pipelineRun?.id===review.run_id)?.output?.views?.[a.id] as Decomposition|undefined;
    // Never substitute a whole-photo descriptor for a reviewed detail crop.
    embedding=matching?.embeddings.find(e=>e.subjectId===review.region_id&&e.modelId==='threadflo.dinov2-vits14-384'&&e.modelVersion==='1.0.0'&&e.dimension===384);
    return {visualLabel:{attribute:observationId==='category'?'category':accepted.find(o=>o.observation_id===observationId)?.attribute_key||'',state:review.state,labelValue:value,labelSource:review.label_source,visualEvidenceAssetId:a.id,visualEvidenceRegionId:review.region_id,visibilityState:review.state,reviewStatus:'human_verified' as const,reviewer:review.actor_id,reviewedAt:review.at},validVisualRegionIds:matching?.regions.map(r=>r.id)||[]};
   };
   for(const o of accepted){
    if(!o.evidence_ids.some(id=>p.evidence.some(e=>e.evidence_id===id&&e.kind==='image_region'&&e.asset_id===a.id)))continue;
    const decision=[...p.review_events].reverse().find(e=>e.action==='accept'&&e.observation_id===o.observation_id);if(!decision)continue;
    const value=o.availability==='value'?(Array.isArray(o.value)&&o.value.length===1?o.value[0]:o.value):o.availability;
    if(typeof value!=='string')continue; // Multi-label values need their own experiment, never silently flattened.
    labels.push({...labelEvidence(o.observation_id,value),id:`${row.id}:${o.observation_id}:${a.id}`,businessId:row.business_id,productId:row.target_id,designId,assetId:a.id,imageHash:raw.image.sha256,componentId:o.target.component_id,regionId:o.target.region_id,category:p.components[0].category,attribute:o.attribute_key,value,reviewed:true,reviewer:decision.actor_user_id,reviewedAt:decision.at,decision:o.producer.kind==='user'?'corrected':'accepted',evidenceType:o.basis,revision:p.revision,modelId:o.producer.kind==='model'?o.producer.actor_id:null,modelVersion:p.analysis_runs.find(r=>r.run_id===o.run_id)?.model_version||null,consent:'business_improvement',consentRevision:permission.updated_at,accessible:true,relationshipValid:true,deleted:false,synthetic:false,conditions:['unclassified'],embedding:embedding?.vector||null,embeddingVersion:embedding?`${embedding.modelId}@${embedding.modelVersion}`:null});
   }
   // Category is not truth merely because it was seeded from an invoice.
   const categoryReview=p.evidence.find(e=>e.kind==='staff_note'&&e.evidence_id.startsWith('category-review:')&&e.note.startsWith(`Explicit category confirmation: unknown → ${p.components[0].category};`));
   if(categoryReview?.kind==='staff_note')labels.push({...labelEvidence('category',p.components[0].category),id:`${row.id}:category:${a.id}`,businessId:row.business_id,productId:row.target_id,designId,assetId:a.id,imageHash:raw.image.sha256,componentId:p.components[0].component_id,regionId:null,category:p.components[0].category,attribute:'category',value:p.components[0].category,reviewed:true,reviewer:categoryReview.actor_user_id,reviewedAt:categoryReview.at,decision:'accepted',evidenceType:'explicit_category_review',revision:p.revision,modelId:raw.semantic?.modelId||null,modelVersion:raw.semantic?.modelVersion||null,consent:'business_improvement',consentRevision:permission.updated_at,accessible:true,relationshipValid:true,deleted:false,synthetic:false,conditions:['unclassified'],embedding:embedding?.vector||null,embeddingVersion:embedding?`${embedding.modelId}@${embedding.modelVersion}`:null});
  }
 }
 const dataset=buildDataset(labels,version);
 let claimQuery=db.from('product_knowledge_claims').select('id',{count:'exact',head:true}).eq('source_kind','verified_fact').eq('verification_status','human_verified');if(business)claimQuery=claimQuery.eq('business_id',business);const claims=await claimQuery;
 if(claims.error)throw Error('Knowledge audit failed');
 return {dataset,report:{profiles:profiles.length,invalidProfiles,reviewedValues,verifiedImages:verifiedAssets.size,eligibleImages:dataset.counts.images,legacyVerifiedClaims:claims.count,legacyPolicy:'Legacy claims require canonical evidence linkage before model training.',consentConfigured:!permissions.error,publicDatasets:[],gates:['category','neckline.shape'].map(a=>trainingGate(dataset,a)),loraReady:false,baseline:'Qwen2-VL-2B',recommendation:'Collect explicit image-linked reviews and business consent; tag real shop photos.'}};
}
