import {decideCaps} from '../vision/caps/decision';
import Ajv from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import captureSchema from './contracts/capture-asset.schema.json';
import profileSchema from './contracts/clothing-profile.schema.json';
import visualSchema from './contracts/visual-proposal.schema.json';
import registry from './contracts/clothing-vocabulary.v1.json';
import capTaxonomy from '../vision/category/taxonomies/cap.v1.json';
import {taxonomyVersion} from '../vision/category/taxonomy';
import type {CaptureAsset} from './generated/capture-asset';
import type {ClothingProfile,Target,Observation,Composition} from './generated/clothing-profile';
import type {VisualProposal} from './generated/visual-proposal';
export {registry};
export type {CaptureAsset,ClothingProfile,VisualProposal};
const ajv=new Ajv({strict:false,allErrors:false});addFormats(ajv);
const validators={capture:ajv.compile(captureSchema),profile:ajv.compile(profileSchema),visual:ajv.compile(visualSchema)};
export class CaptureContractError extends Error {}
export function check(condition:unknown,message:string):asserts condition{if(!condition)throw new CaptureContractError(message);}
function shape(kind:keyof typeof validators,value:unknown){const v=validators[kind];check(v(value),`Invalid ${kind} contract at ${v.errors?.[0]?.instancePath||'root'} (${v.errors?.[0]?.keyword||'shape'}).`);}
function indexed<T>(rows:T[],key:keyof T){const map=new Map(rows.map(row=>[String(row[key]),row]));check(map.size===rows.length,`Duplicate ${String(key)}`);return map;}
export const targetKey=(target:Target,attribute:string)=>JSON.stringify([target.component_id,target.region_id,attribute]);
function box(b:{x:number;y:number;width:number;height:number}|null){if(b)check(b.x+b.width<=1.00000001&&b.y+b.height<=1.00000001,'Evidence extends beyond source');}
export function acceptedProjection(p:ClothingProfile){const result=new Map<string,Observation>(),observations=new Map(p.observations.map(o=>[o.observation_id,o]));for(const event of p.review_events){const key=targetKey(event.target,event.attribute_key);if(event.action==='accept')result.set(key,observations.get(event.observation_id!)!);if(event.action==='clear')result.delete(key);}return result;}
export function validateTarget(p:ClothingProfile,target:Target,key?:string,applicable=true){
 const component=p.components.find(c=>c.component_id===target.component_id);check(component,'Unknown component');
 const region=component.region_slots.find(r=>r.region_id===target.region_id);check(target.region_id===null||region,'Unknown or cross-component region');
 if(key&&applicable){const attr=registry.attributes.find(a=>a.key===key);check(attr,'Unknown attribute');check(attr.categories.includes(component.category),'Attribute does not apply to category');if(attr.region_kinds!==null){check(attr.region_kinds.length?region&&attr.region_kinds.includes(region.kind):target.region_id===null,'Attribute does not apply to target region');}}
 if(key&&applicable&&key.startsWith('cap.')){const definition=capTaxonomy.attributes.find(a=>a.id===key);if(definition?.ownership==='variant')check(p.subject.variant_id&&p.subject.scope!=='design','Choose the exact variant before recording a variant attribute');}
}
export function validateProfile(value:unknown):ClothingProfile{
 shape('profile',value);const p=value as ClothingProfile,s=p.subject;
 check(s.scope!=='design'||!s.variant_id&&!s.lot_id&&!s.piece_id,'Design cannot claim variant/lot/piece');
 check(s.scope!=='variant'||s.variant_id&&!s.lot_id&&!s.piece_id,'Variant identity required');check(s.scope!=='lot'||s.lot_id&&!s.piece_id,'Lot identity required');check(s.scope!=='piece'||s.piece_id,'Piece identity required');
 const components=indexed(p.components,'component_id'),assets=indexed(p.assets,'asset_id'),evidence=indexed(p.evidence,'evidence_id'),runs=indexed(p.analysis_runs,'run_id'),observations=indexed(p.observations,'observation_id');
 check(p.components.filter(c=>c.role==='primary').length===1,'Exactly one primary component required');
 const category=p.components.find(c=>c.role==='primary')!.category;check(['outfit_set','unknown'].includes(p.catalogue_kind)||category===({kurta_set:'kurta',lehenga_set:'lehenga'} as Record<string,string>)[p.catalogue_kind]||category===p.catalogue_kind,'Catalogue category conflict');
 const regions=new Set<string>();for(const c of p.components)for(const r of c.region_slots){check(!regions.has(r.region_id),'Duplicate region');regions.add(r.region_id);check((registry.category_regions[c.category] as string[]).includes(r.kind),'Region incompatible with category');}
 for(const a of p.assets)check(a.component_ids.every(id=>components.has(id)),'Unknown asset component');
 const capRuns=indexed(p.cap_design_matches||[],'run_id');
 for(const match of capRuns.values()){
  check(assets.get(match.asset_id)?.kind==='image','Unknown cap photo');
  indexed(match.candidates,'product_id');
  const verdict=decideCaps(match.candidates);
  check(match.outcome===verdict.outcome && match.suggested_product_id===verdict.suggested_product_id,'Cap suggestion conflicts with its saved evidence');
 }
 for(const review of indexed(p.cap_design_reviews||[],'operation_id').values()){
  const match=capRuns.get(review.run_id);
  check(match && match.asset_id===review.asset_id && (review.product_id===null || match.candidates.some(c=>c.product_id===review.product_id)),'Cap review belongs to a different photo or shortlist');
 }
 for(const v of p.visual_evidence||[])check(assets.has(v.asset_id)&&v.pipeline_version==='surface-v1','Unknown visual source');
 for(const v of p.visual_label_reviews||[]){check((v.observation_id==='category'||observations.has(v.observation_id))&&assets.has(v.asset_id),'Unknown visual label source');check(p.visual_evidence?.some(e=>e.run_id===v.run_id&&e.asset_id===v.asset_id),'Unknown visual analysis');}
 if(p.photo_selection){check(p.photo_selection.active_ids.every(id=>assets.get(id)?.kind==='image'),'Unknown gallery photo');check(p.photo_selection.main_id===null||p.photo_selection.active_ids.includes(p.photo_selection.main_id),'Main photo must be active');}
 for(const e of p.evidence){if('asset_id'in e&&e.asset_id)check(assets.has(e.asset_id),'Unknown evidence asset');if(e.kind==='image_region'||e.kind==='document_text'){box(e.bbox);check(assets.get(e.asset_id)!.kind==='document'?e.page_number!==null:e.page_number===null,'Incorrect evidence page');}}
 for(const r of p.analysis_runs)check(r.asset_ids.every(id=>assets.has(id)),'Unknown run asset');
 for(const o of p.observations){
  if(o.classification){const taxonomy=taxonomyVersion(o.classification.taxonomy_version);const definition=taxonomy?.attributes.find(a=>a.id===o.attribute_key);check(definition&&taxonomy&&o.classification.taxonomy_id===taxonomy.id,'Unknown classification provenance');for(const d of o.classification.source_derivations??[]){check(o.classification.source_sha256s.includes(d.parent_sha256),'Derived region parent missing');box(d.bbox);}
  check(o.classification.knowledge_kind===definition.knowledge_kind&&o.classification.ownership===definition.ownership,'Classification provenance conflicts with taxonomy');if(o.availability==='value'&&Array.isArray(definition.permitted_values)){const values=definition.selection==='multiple'?(Array.isArray(o.value)?o.value:null):typeof o.value==='string'?[o.value]:null;check(values&&values.every(v=>(definition.permitted_values as string[]).includes(v)),'Value conflicts with taxonomy version');}}
  validateTarget(p,o.target,o.attribute_key,o.availability!=='not_applicable');check(o.evidence_ids.every(id=>evidence.has(id)),'Unknown observation evidence');const ev=o.evidence_ids.map(id=>evidence.get(id)!);
  if(o.producer.kind==='model'){const run=runs.get(o.run_id||'');check(run&&!['queued','cancelled'].includes(run.status),'Invalid model run');check(ev.every(e=>!('asset_id'in e)||!e.asset_id||run.asset_ids.includes(e.asset_id)),'Evidence outside model inputs');}else check(o.run_id===null&&o.confidence_band===null,'Human/import observation cannot claim model confidence/run');
  check(o.basis!=='visual_inference'||o.producer.kind==='model','Visual basis requires model');check(!['measured','staff_observed','merchandiser_tagged'].includes(o.basis)||o.producer.kind==='user','Physical judgement requires user');
  if(o.availability==='value'){
   if(o.attribute_key==='cap.decoration.instances')check(Array.isArray(o.value)&&o.value.every(id=>p.components.find(c=>c.component_id===o.target.component_id)?.region_slots.some(r=>r.region_id===id&&r.kind==='decoration')),'Unknown independent decoration region');
   const required:Record<string,string[]>={visual_inference:['image_region'],supplier_declared:['document_text','record_field','staff_note'],manufacturer_declared:['document_text','record_field','staff_note'],label_declared:['document_text','record_field','staff_note'],measured:['measurement'],staff_observed:['staff_note'],merchandiser_tagged:['staff_note'],legacy_imported:['record_field']};check(ev.some(e=>required[o.basis]?.includes(e.kind)),'Basis requires attributable evidence');
   if(o.attribute_key==='materials.fibre_composition'){const v=o.value as Composition;check(new Set(v.constituents.map(c=>c.fibre)).size===v.constituents.length,'Duplicate fibre');const total=v.constituents.reduce((n,c)=>n+(c.percentage??0),0);check(total<=100,'Composition exceeds 100%');check(!v.percentages_complete||v.constituents.every(c=>c.percentage!==null)&&Math.abs(total-100)<=.01,'Complete composition must total 100%');}
   if(Array.isArray(o.value)){check(!(o.attribute_key==='pattern.family'&&o.value.includes('solid')&&o.value.length>1),'Solid conflicts with other patterns');check(!(o.attribute_key==='work.appearance'&&o.value.includes('plain_surface')&&o.value.length>1),'Plain conflicts with other decoration');}
   check(!(o.value==='other'||Array.isArray(o.value)&&o.value.includes('other'))||o.raw_text,'Other needs original wording');
  }
  if(o.availability==='not_visible')check(ev.some(e=>e.kind==='image_region'),'Not visible needs inspected source');
  if(o.supersedes_observation_id){const prior=observations.get(o.supersedes_observation_id);check(prior&&prior.observation_id!==o.observation_id&&targetKey(prior.target,prior.attribute_key)===targetKey(o.target,o.attribute_key)&&prior.created_at<=o.created_at,'Invalid supersedes reference');}
 }
 for(const o of p.observations){const seen=new Set<string>();let current=o;while(current.supersedes_observation_id){check(!seen.has(current.observation_id),'Supersedes cycle');seen.add(current.observation_id);current=observations.get(current.supersedes_observation_id)!;}}
 indexed(p.review_events,'decision_id');let sequence=0;const selected=new Map<string,string>();
 for(const e of p.review_events){check(e.sequence>sequence,'Review sequence must increase');sequence=e.sequence;validateTarget(p,e.target);const key=targetKey(e.target,e.attribute_key);if(e.action==='clear'){check(e.observation_id===null,'Clear cannot name a candidate');selected.delete(key);}else{const o=observations.get(e.observation_id||'');check(o&&targetKey(o.target,o.attribute_key)===key&&e.at>=o.created_at,'Invalid review candidate');if(e.action==='accept')selected.set(key,o.observation_id);else check(selected.get(key)!==o.observation_id,'Clear selected value before rejecting');}}
 return p;
}
export function validateVisual(value:unknown,assetIds:string[],profile?:ClothingProfile):VisualProposal{
 shape('visual',value);const p=value as VisualProposal,ev=indexed(p.evidence,'evidence_id'),seen=new Set<string>();
 for(const e of p.evidence){check(assetIds.includes(e.asset_id),'Model invented an asset');check(e.page_number===null,'Product photos cannot claim PDF pages');box(e.bbox);}
 if(p.category_suggestion)check(p.category_suggestion.evidence_ids.every(id=>ev.has(id)),'Unknown category evidence');
 for(const o of p.observations){check(o.evidence_ids.every(id=>ev.has(id)),'Unknown model evidence');if(o.availability==='not_visible')check(o.evidence_ids.length,'Not visible needs inspected source');const key=targetKey(o.target,o.attribute_key);check(!seen.has(key),'Competing proposals in one run');seen.add(key);if(profile)validateTarget(profile,o.target,o.attribute_key,o.availability!=='not_applicable');}
 if(profile)for(const r of p.requested_views)validateTarget(profile,r.target);
 return p;
}
export function validateCapture(value:unknown):CaptureAsset{
 shape('capture',value);const a=value as CaptureAsset;indexed(a.derivatives,'derivative_id');
 for(const d of a.derivatives){check(d.file.storage_key!==a.original.storage_key,'Derivative overwrites source');const m=d.map_to_oriented_source;if(m.kind==='homography'){check(m.matrix3x3?.length===9&&!m.map_storage_key,'Homography requires nine coefficients');const [a,b,c,e,f,g,h,i,j]=m.matrix3x3;check(Math.abs(a*(f*j-g*i)-b*(e*j-g*h)+c*(e*i-f*h))>1e-12,'Singular homography');}else if(m.kind==='dense_map')check(m.map_storage_key&&!m.matrix3x3,'Dense map requires mapping asset');else check(!m.matrix3x3&&!m.map_storage_key,'Conflicting mapping');if(m.source_page_number)check(a.original_page_count&&m.source_page_number<=a.original_page_count,'Unknown source page');if(a.mode==='product')check(!d.operations.some(x=>['conservative_contrast','perspective','nonlinear_dewarp'].includes(x)),'Paper transformation on product');if(d.operations.includes('nonlinear_dewarp'))check(['dense_map','unavailable'].includes(m.kind),'Nonlinear map cannot be homography');}
 for(const f of a.quality_findings)box(f.bbox);return a;
}
