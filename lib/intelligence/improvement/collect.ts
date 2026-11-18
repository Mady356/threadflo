import type {SupabaseClient} from '@supabase/supabase-js';
import {acceptedProjection,validateProfile,type ClothingProfile} from '@/lib/smart-capture/validation';
import {type Label,assignDesignSplits,buildDataset,trainingGate,SINGLE_LABEL_ATTRIBUTES,MULTI_LABEL_ATTRIBUTES} from './dataset';
import {datasetReadiness} from './readiness';
import {currentViews} from '@/lib/smart-capture/views';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';

async function pages(db:SupabaseClient,table:string,columns:string,business?:string,order='id'){
 const all:Record<string,any>[]=[];
 for(let start=0;;start+=500){let q=db.from(table).select(columns).order(order).range(start,start+499);if(business)q=q.eq('business_id',business);const r=await q;if(r.error)throw Error(`${table}: ${r.error.message}`);all.push(...r.data as Record<string,any>[]);if(r.data.length<500)return all;}
}
/** Read-only audit. Missing permission is withheld; no storage download without consent. */
export async function collectVerified(db:SupabaseClient,version:string,business?:string){
 const profiles=await pages(db,'clothing_profiles','id,business_id,target_type,target_id,revision,document',business);
 let permissionRows:Record<string,any>[]=[];
 let consentConfigured=true;
 try{permissionRows=await pages(db,'intelligence_data_permissions','business_id,data_use,updated_at',business,'business_id');}
 catch(e){if(!(e instanceof Error)||!(/schema cache|does not exist/i.test(e.message)))throw Error('Consent lookup failed');consentConfigured=false;}
 const consent=new Map(permissionRows.map(r=>[r.business_id,r]));
 const labels:Label[]=[], multiLabels:Label<string[]>[]=[];const verifiedAssets=new Set<string>();const groups=new Map<string,string>();let reviewedValues=0,invalidProfiles=0;
 for(const row of profiles){
  let p:ClothingProfile;try{p=validateProfile(row.document);}catch{invalidProfiles++;continue;}
  const accepted=Array.from(acceptedProjection(p).values());reviewedValues+=accepted.length;
  for(const o of accepted)for(const id of o.evidence_ids){const e=p.evidence.find(e=>e.evidence_id===id);if(e?.kind==='image_region')verifiedAssets.add(`${row.business_id}:${e.asset_id}`);}
  const permission=consent.get(row.business_id);
  if(permission?.data_use!=='business_improvement')continue;
  // No draft identities, ambiguous set components or missing bindings in production exports.
  if(row.target_type!=='product'||p.components.length!==1||p.subject.organisation_id!==row.business_id)continue;
  const reviews=p.visual_label_reviews??[];
  if(!reviews.some(review=>review.state==='KNOWN'))continue;
  let businessGroup=groups.get(row.business_id);
  if(!businessGroup){
   const group=await db.from('business_groups').select('id').or(`auth_business_id.eq.${row.business_id},id.eq.${row.business_id}`).maybeSingle();
   if(group.error)throw Error('Business group query failed');
   if(!group.data)continue;
   businessGroup=group.data.id;groups.set(row.business_id,businessGroup!);
  }
  const product=await db.from('products').select('id,status,parent_product_id,advayam_design_ref,supplier_id,metadata').eq('id',row.target_id).eq('business_group_id',businessGroup).maybeSingle();
  if(product.error)throw Error('Product identity query failed');if(!product.data||product.data.status==='archived')continue;
  // Explicit design links take precedence over individual piece IDs.
  let rootProduct=product.data;const ancestors=new Set<string>();
  while(rootProduct.parent_product_id){if(ancestors.has(rootProduct.id)||ancestors.size>=16)throw Error('Ambiguous product ancestry');ancestors.add(rootProduct.id);const parent=await db.from('products').select('id,status,parent_product_id,advayam_design_ref,supplier_id,metadata').eq('id',rootProduct.parent_product_id).eq('business_group_id',businessGroup).single();if(parent.error)throw Error('Missing design ancestor');rootProduct=parent.data;}
  const meta=rootProduct.metadata||{};
  const designId=rootProduct.advayam_design_ref?`design:${rootProduct.advayam_design_ref}`:meta.supplier_item_code&&rootProduct.supplier_id?`supplier:${rootProduct.supplier_id}:${meta.supplier_item_code}`:rootProduct.id;
  const binding=await db.from('product_profile_bindings').select('product_id,business_id,draft_id,line_id').eq('profile_id',row.id).maybeSingle();
  if(binding.error)throw Error('Binding query failed');
  const byRun=new Map<string,Record<string,Decomposition>>();
  const runIds=[...new Set(reviews.filter(r=>r.state==='KNOWN').map(r=>r.run_id))];
  for(let start=0;start<runIds.length;start+=50){
   const jobs=await db.from('visual_pipeline_runs').select('id,output').eq('business_id',row.business_id)
    .eq('job_input->>profileId',row.id).in('id',runIds.slice(start,start+50));
   if(jobs.error)throw Error('Embedding source query failed');
   for(const job of jobs.data)if(job.output?.views)byRun.set(job.id,job.output.views);
  }

  for(const asset of currentViews(p).filter(a=>a.kind==='image'&&a.component_ids.includes(p.components[0].component_id))){
   const stored=await db.from('capture_assets').select('id,business_id,target_type,target_id,line_id,status,original_path,metadata').eq('id',asset.asset_id).eq('business_id',row.business_id).maybeSingle();
   if(stored.error)throw Error('Image identity query failed');const a=stored.data;
   const linked=a&&(a.target_type==='product'&&a.target_id===row.target_id||a.target_type==='draft'&&binding.data?.business_id===row.business_id&&binding.data?.product_id===row.target_id&&binding.data?.draft_id===a.target_id&&binding.data?.line_id===a.line_id);
   if(!a||a.status!=='stored'||!linked)continue;
   // Verify current object access, not a stale public/signed URL.
   const object=await db.storage.from('satvaseekr-evidence').info(a.original_path);if(object.error)continue;
   const imageHash=a.metadata?.original?.sha256;
   if(typeof imageHash!=='string'||!(/^[a-f0-9]{64}$/i.test(imageHash)))continue;
   const labelEvidence=(observationId:string,value:unknown)=>{
    const review=[...reviews].reverse().find(r=>r.observation_id===observationId&&r.asset_id===a.id);
    if(!review)return {};
    const matching=byRun.get(review.run_id)?.[a.id];
    if(matching?.pipelineRun.id!==review.run_id)return {};
    if(matching?.featureIdentity&&(matching.featureIdentity.originalSha256!==imageHash||
      matching.featureIdentity.sourceAssetId!==a.id))return {};
    const region=matching?.regions.find(r=>r.id===review.region_id&&!r.model.id.includes('sam2'));
    const target=accepted.find(o=>o.observation_id===observationId)?.target;
    const structural=target?.region_id!=null;
    const canUseRegion=region&&(!structural||!['garment','surface','surface_patch'].includes(region.kind));
    const featureSubject=observationId==='category'?matching?.image.id:canUseRegion?region.id:null;
    const embedding=canUseRegion&&featureSubject?matching?.embeddings.find(e=>e.subjectId===featureSubject&&
      (observationId==='category'?e.level==='whole'&&e.subjectType==='image':e.level!=='whole'&&e.subjectType==='region')&&
      e.modelId==='threadflo.dinov2-vits14-384'&&e.modelVersion==='1.0.0'&&e.dimension===384):undefined;
    return {visualLabel:{attribute:observationId==='category'?'category':accepted.find(o=>o.observation_id===observationId)?.attribute_key||'',state:review.state,labelValue:value,labelSource:review.label_source,visualEvidenceAssetId:a.id,visualEvidenceRegionId:review.region_id,visibilityState:review.state,reviewStatus:'human_verified' as const,reviewer:review.actor_id,reviewedAt:review.at},validVisualRegionIds:canUseRegion?[region.id]:[],embedding:embedding?.vector??null,embeddingVersion:embedding?`${embedding.modelId}@${embedding.modelVersion}`:null};
   };
   for(const o of accepted){
    if(!o.evidence_ids.some(id=>p.evidence.some(e=>e.evidence_id===id&&e.kind==='image_region'&&e.asset_id===a.id)))continue;
    const decision=[...p.review_events].reverse().find(e=>e.action==='accept'&&e.observation_id===o.observation_id);if(!decision)continue;
    const value=o.availability==='value'?o.value:o.availability;
    if(typeof value!=='string'&&!Array.isArray(value))continue;
    const evidence=labelEvidence(o.observation_id,value);
    const base={...evidence,embedding:evidence.embedding??null,embeddingVersion:evidence.embeddingVersion??null,id:`${row.id}:${o.observation_id}:${a.id}`,businessId:row.business_id,productId:row.target_id,designId,assetId:a.id,imageHash,componentId:o.target.component_id,regionId:o.target.region_id,category:p.components[0].category,attribute:o.attribute_key,reviewed:true,reviewer:decision.actor_user_id,reviewedAt:decision.at,decision:o.producer.kind==='user'?'corrected' as const:'accepted' as const,evidenceType:o.basis,revision:p.revision,modelId:o.producer.kind==='model'?o.producer.actor_id:null,modelVersion:p.analysis_runs.find(r=>r.run_id===o.run_id)?.model_version||null,consent:'business_improvement' as const,consentRevision:permission.updated_at,accessible:true,relationshipValid:true,deleted:false,synthetic:false,conditions:['unclassified']};
    if(typeof value==='string')labels.push({...base,value});
    else if(value.every(v=>typeof v==='string'))multiLabels.push({...base,value});
   }
   // Category is not truth merely because it was seeded from an invoice.
   const categoryReview=p.evidence.find(e=>e.kind==='staff_note'&&e.evidence_id.startsWith('category-review:')&&e.note.startsWith(`Explicit category confirmation: unknown → ${p.components[0].category};`));
   if(categoryReview?.kind==='staff_note'&&asset.roles.some(role=>role==='front'||role==='overview')){
    const evidence=labelEvidence('category',p.components[0].category);
    labels.push({...evidence,embedding:evidence.embedding??null,embeddingVersion:evidence.embeddingVersion??null,id:`${row.id}:category:${a.id}`,businessId:row.business_id,productId:row.target_id,designId,assetId:a.id,imageHash,componentId:p.components[0].component_id,regionId:null,category:p.components[0].category,attribute:'category',value:p.components[0].category,reviewed:true,reviewer:categoryReview.actor_user_id,reviewedAt:categoryReview.at,decision:'accepted',evidenceType:'explicit_category_review',revision:p.revision,modelId:null,modelVersion:null,consent:'business_improvement',consentRevision:permission.updated_at,accessible:true,relationshipValid:true,deleted:false,synthetic:false,conditions:['unclassified']});
   }
  }
 }
 const dataset=buildDataset(labels,version);
 const multiDataset=buildDataset(multiLabels,version,'production','multi_label');
 assignDesignSplits(dataset,multiDataset);
 const eligibleImages=new Set([...dataset.examples,...multiDataset.examples].map(r=>`${r.businessId}:${r.assetId}`)).size;
 let claimQuery=db.from('product_knowledge_claims').select('id',{count:'exact',head:true}).eq('source_kind','verified_fact').eq('verification_status','human_verified');if(business)claimQuery=claimQuery.eq('business_id',business);const claims=await claimQuery;
 if(claims.error)throw Error('Knowledge audit failed');
 return {dataset,multiDataset,report:{profiles:profiles.length,invalidProfiles,reviewedValues,verifiedImages:verifiedAssets.size,eligibleImages,legacyVerifiedClaims:claims.count,legacyPolicy:'Legacy claims require canonical evidence linkage before model training.',consentConfigured,explicitTrainingOptIns:permissionRows.filter(r=>r.data_use==='business_improvement').length,
  attributes:datasetReadiness(dataset,multiDataset),publicDatasets:[],
  gates:[...SINGLE_LABEL_ATTRIBUTES,...MULTI_LABEL_ATTRIBUTES].map(a=>trainingGate(dataset,a)),loraReady:false,baseline:'Qwen2-VL-2B',recommendation:'Collect explicit image-linked reviews and business consent; tag real shop photos.'}};
}
