import {acceptedProjection,check,targetKey,validateProfile,validateVisual,registry,type ClothingProfile,type VisualProposal} from './validation';
import type {Observation} from './generated/clothing-profile';
export function extendStructure(profile:ClothingProfile,input:{action:'component'|'region';category?:string;componentId?:string;kind?:string;label:string},id:string){
 check(typeof input.label==='string'&&input.label.trim().length>0&&input.label.length<=200,'Name this component or logical region');const p=structuredClone(profile);
 if(input.action==='component'){
  check(Object.hasOwn(registry.category_regions,input.category||''),'Choose a supported component category');const category=input.category as ClothingProfile['components'][number]['category'];
  p.components.push({component_id:id,category,role:'associated',label:input.label,region_slots:registry.category_regions[category].map(kind=>({region_id:`${id}:${kind}`,kind:kind as ClothingProfile['components'][number]['region_slots'][number]['kind'],label:kind.replaceAll('_',' ')}))});
 }else{
  const component=p.components.find(c=>c.component_id===input.componentId);check(component,'Unknown component');check((registry.category_regions[component.category] as string[]).includes(input.kind||''),'This region does not apply to the component');component.region_slots.push({region_id:id,kind:input.kind as ClothingProfile['components'][number]['region_slots'][number]['kind'],label:input.label});
 }
 p.revision++;return validateProfile(p);
}
export function appendManual(profile:ClothingProfile,input:{target:Observation['target'];attribute_key:string;availability:Observation['availability'];value:unknown;basis:Observation['basis'];note:string;evidenceIds?:string[];method?:'tape'|'ruler'|'scale'|'other'},actor:string,id:string,at:string){
 check(!['visual_inference','legacy_imported'].includes(input.basis),'A manual entry cannot claim a model or historical import');
 check(typeof input.note==='string'&&input.note.trim().length>0&&input.note.length<=3000,'Record the declaration, source or inspection note');
 const p=structuredClone(profile),evidenceId=`${id}:source`;
 if(input.basis==='measured'){check(['tape','ruler','scale','other'].includes(input.method||''),'Choose the actual measurement method');p.evidence.push({evidence_id:evidenceId,kind:'measurement',actor_user_id:actor,method:input.method!,asset_id:null,note:input.note,at});}
 else p.evidence.push({evidence_id:evidenceId,kind:'staff_note',actor_user_id:actor,note:input.note,at});
 const inspected=(input.evidenceIds||[]).filter(id=>p.evidence.some(e=>e.evidence_id===id&&e.kind==='image_region'));check(inspected.length===(input.evidenceIds||[]).length,'Choose evidence from this profile');
 p.observations.push({observation_id:id,target:input.target,attribute_key:input.attribute_key,availability:input.availability,value:input.availability==='value'?input.value:null,basis:input.availability==='value'?input.basis:'unestablished',evidence_ids:[evidenceId,...inspected],confidence_band:null,producer:{kind:'user',actor_id:actor},run_id:null,created_at:at,raw_text:input.note,supersedes_observation_id:null} as Observation);
 p.revision++;return validateProfile(p);
}
export function appendVisual(profile:ClothingProfile,proposal:VisualProposal,run:{id:string;model:string;assetIds:string[];at:string;trustedGeometry?:boolean;mappingVersion?:string;visualEvidence?:NonNullable<ClothingProfile['visual_evidence']>[number]}){
 validateVisual(proposal,run.assetIds,profile);const p=structuredClone(profile);if(p.analysis_runs.some(r=>r.run_id===run.id))return p;
 const ids=new Map(proposal.evidence.map((e,i)=>[e.evidence_id,`${run.id}:e${i}`]));
 // The current provider cannot reliably localise. Keep actual full-image references.
 p.evidence.push(...proposal.evidence.map(e=>({...e,evidence_id:ids.get(e.evidence_id)!,bbox:run.trustedGeometry?e.bbox:null})));
 check(run.assetIds.length>0,'Analysis requires a saved source');
 p.analysis_runs.push({run_id:run.id,asset_ids:run.assetIds as [string,...string[]],model_version:run.model,prompt_version:run.mappingVersion||'clothing-v1',pipeline_version:run.mappingVersion||'capture-v2.1',status:'completed',created_at:run.at});
 p.observations.push(...proposal.observations.map((o,i)=>({...o,observation_id:`${run.id}:o${i}`,basis:o.availability==='value'?'visual_inference' as const:'unestablished' as const,evidence_ids:o.evidence_ids.map(id=>ids.get(id)!),producer:{kind:'model' as const,actor_id:run.model},run_id:run.id,created_at:run.at,supersedes_observation_id:null})));
 if(run.visualEvidence){p.visual_evidence||=[];if(!p.visual_evidence.some(e=>e.run_id===run.visualEvidence!.run_id&&e.asset_id===run.visualEvidence!.asset_id))p.visual_evidence.push(run.visualEvidence);}
 p.revision++;return validateProfile(p);
}
export function reviewCandidate(profile:ClothingProfile,request:{revision:number;action:'accept'|'reject'|'clear';observationId:string},actor:string,id:string,at:string){
 check(request.revision===profile.revision,'Profile changed; reload before reviewing');check(['accept','reject','clear'].includes(request.action),'Unsupported review action');
 const candidate=profile.observations.find(o=>o.observation_id===request.observationId);check(candidate,'Candidate no longer exists');
 const p=structuredClone(profile);p.review_events.push({decision_id:id,sequence:(p.review_events.at(-1)?.sequence||0)+1,action:request.action,target:candidate.target,attribute_key:candidate.attribute_key,observation_id:request.action==='clear'?null:candidate.observation_id,actor_user_id:actor,at});p.revision++;return validateProfile(p);
}
export function catalogueSelections(p:ClothingProfile){return Array.from(acceptedProjection(p).values()).map(o=>({key:targetKey(o.target,o.attribute_key),target:o.target,attribute:o.attribute_key,value:o.value,availability:o.availability,basis:o.basis,evidenceIds:o.evidence_ids}));}
