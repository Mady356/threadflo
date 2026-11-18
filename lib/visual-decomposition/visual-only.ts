import {ARRANGEMENTS,MOTIF_FAMILIES,DECORATIVE_TYPES,SURFACE_VERSION} from './surface-contract';
import type {Decomposition} from './contracts';

export const VISUAL_ONLY_INSTRUCTION = 'Analyze visual appearance only. Ignore all written text visible in the image. Do not transcribe text. Do not use captions, watermarks, labels, or packaging text as evidence. Do not infer product identity from visible writing. Text is not valid evidence, even if it agrees with the appearance. Abstain if appearance alone is insufficient. Never infer composition, manufacturing technique, dimensions, commercial facts or package inclusion.';
export const SURFACE_SEMANTIC_VOCABULARY = {
 category:['kurta','saree','dupatta','lehenga','blouse','fabric','unknown'],
 motif_family:[...MOTIF_FAMILIES],arrangement:[...ARRANGEMENTS],
 neutral_region:[...DECORATIVE_TYPES],
 role:['blouse_component','neckline_region','sleeve_region','border_region','pallu_region','unknown'],
 relationship:['overlaps_in_photo','adjacent_to','surrounds','visually_similar_to','unknown'],
};
export type SurfaceSemanticProposal={attribute:keyof typeof SURFACE_SEMANTIC_VOCABULARY;value:string;targetId:string;relatedId:string|null;evidenceBasis:'visual_appearance';confidence:number|null};
/** Deliberately reconstruct inputs; never spread a caller's metadata into a model request. */
export function visualOnlyRequest(result?:Decomposition){return {mode:'VISUAL_ONLY' as const,pipelineVersion:SURFACE_VERSION,instruction:VISUAL_ONLY_INSTRUCTION,vocabulary:SURFACE_SEMANTIC_VOCABULARY,targets:result?[{id:result.image.id,box:{x:0,y:0,width:1,height:1}},...[...result.regions.filter(r=>r.kind==='surface'),...result.regions.filter(r=>r.kind==='decorative_region'||r.kind==='motif')].slice(0,11).map(r=>({id:r.id,box:r.bboxNormalized}))]:[{id:'photo',box:{x:0,y:0,width:1,height:1}}]};}
export function validateSurfaceSemantics(value:unknown,result?:Decomposition):SurfaceSemanticProposal[]{
 const targets=new Set(visualOnlyRequest(result).targets.map(t=>t.id));
 if(!Array.isArray(value))return [];
 return value.slice(0,40).flatMap(p=>{
  if(!p||typeof p!=='object'||p.evidenceBasis!=='visual_appearance'||!Object.hasOwn(SURFACE_SEMANTIC_VOCABULARY,p.attribute)||!targets.has(p.targetId))return [];
  const attribute=p.attribute as keyof typeof SURFACE_SEMANTIC_VOCABULARY;
  if(!(SURFACE_SEMANTIC_VOCABULARY[attribute] as readonly string[]).includes(p.value))return [];
  if(p.relatedId!=null&&!targets.has(p.relatedId))return [];
  return [{attribute,value:p.value,targetId:p.targetId,relatedId:typeof p.relatedId==='string'?p.relatedId:null,evidenceBasis:'visual_appearance' as const,confidence:typeof p.confidence==='number'&&p.confidence>=0&&p.confidence<=1?p.confidence:null}];
 });
}
export function attachVisualInterpretations(result:Decomposition):Decomposition{
 if(!result.surfaceAnalysis||result.semantic?.status!=='ready')return result;
 const next=structuredClone(result),analysis=next.surfaceAnalysis!;
 for(const [i,p] of Array.from(validateSurfaceSemantics(result.semantic.surfaceProposals,result).entries())){
  if(p.value==='unknown')continue;
  const id=`${result.pipelineRun.id}:semantic:${i}`,provenance={pipelineVersion:SURFACE_VERSION,runId:result.pipelineRun.id,modelId:result.semantic.modelId,modelVersion:result.semantic.modelVersion,sourceAssetId:result.featureIdentity?.sourceAssetId??analysis.surfaces[0]?.provenance.sourceAssetId??result.image.id,sourceRegionId:p.targetId===result.image.id?null:p.targetId,createdAt:result.pipelineRun.createdAt,mode:'VISUAL_ONLY' as const,evidenceChannel:'pixels' as const};
  if(!analysis.hypotheses.some(h=>h.id===id))analysis.hypotheses.push({id,targetId:p.targetId,role:`${p.attribute}:${p.value}`,status:'suggested',evidence:[p.targetId,...(p.relatedId?[p.relatedId]:[])],confidenceClass:'low',truth:'INFERRED',provenance});
  const s=analysis.surfaces.find(s=>s.id===p.targetId);if(s&&!s.roleHypothesisIds.includes(id))s.roleHypothesisIds.push(id);
  if(p.attribute==='relationship'&&p.relatedId&&p.relatedId!==p.targetId&&next.regions.some(r=>r.id===p.targetId)&&next.regions.some(r=>r.id===p.relatedId)){
   const types={overlaps_in_photo:'OVERLAPS_IN_PHOTO',adjacent_to:'ADJACENT_TO',surrounds:'SURROUNDS',visually_similar_to:'VISUALLY_SIMILAR_TO'} as const;
   const type=types[p.value as keyof typeof types];if(type&&!next.relationships.some(e=>e.id===id))next.relationships.push({id,sourceRegionId:p.targetId,targetRegionId:p.relatedId,type,properties:{},confidence:.35,method:'Qwen visual hypothesis; photographic relationship, not construction'});
  }
 }
 return next;
}
