import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import {validateVisual,registry,type ClothingProfile,type VisualProposal} from './validation';
import {surfaceMapping} from './surface-mapping';
export const GARMENT_MAPPING_VERSION='surface-v1';
export type MappingReason='MAPPED'|'CATEGORY_SUGGESTION'|'SKIPPED_UNKNOWN_VALUE'|'SKIPPED_CATEGORY'|'SKIPPED_REGION'|'SKIPPED_CONTRADICTION'|'SKIPPED_UNSUPPORTED_MAPPING'|'SKIPPED_EVIDENCE';
export type MappingDiagnostic={attribute:string;value:unknown;reason:MappingReason;detail:string;canonicalAttribute?:string;canonicalValue?:unknown;target?:VisualProposal['observations'][number]['target'];evidenceIds?:string[]};

/** Conservative adapter: masks support observed colour, never garment-part truth.
 * Semantic labels remain proposals. DINO stays retrieval-only. No material claims. */
export function garmentMapping(result:Decomposition,profile:ClothingProfile,assetId:string){
 if(result.surfaceAnalysis)return surfaceMapping(result,profile,assetId);
 const view=profile.assets.find(a=>a.asset_id===assetId);if(!view)throw Error('Unknown source asset');
 const component=profile.components.find(c=>c.component_id===view.component_ids[0]);if(!component)throw Error('Unknown component');
 const evidence:VisualProposal['evidence']=[],observations:VisualProposal['observations']=[];
 const diagnostics:MappingDiagnostic[]=[];
 let semanticAttribute='classical_colour';
 let categorySuggestion:VisualProposal['category_suggestion']=null;
 const add=(key:string,value:unknown,wording:string,localized=false)=>{
  const skip=(reason:MappingReason,detail:string)=>diagnostics.push({attribute:semanticAttribute,value:wording,canonicalAttribute:key,canonicalValue:value,reason,detail});
  const definition=registry.attributes.find(a=>a.key===key);
  if(!definition)return skip('SKIPPED_UNSUPPORTED_MAPPING','No canonical adapter');
  if(!definition.categories.includes(component.category))return skip('SKIPPED_CATEGORY',`Attribute is not applicable to ${component.category}; this is not a model failure`);
  if(observations.some(o=>o.attribute_key===key))return skip('SKIPPED_EVIDENCE','An earlier proposal already supplies this field');
  const logical=definition.region_kinds?component.region_slots.filter(r=>(definition.region_kinds as string[]).includes(r.kind)):[];
  if(definition.region_kinds?.length&&logical.length!==1)return skip('SKIPPED_REGION','A unique compatible logical region is required');
  const values='values'in definition?definition.values:[];
  if((Array.isArray(value)?value:[value]).some(v=>!values?.includes(v as never)))return skip('SKIPPED_UNKNOWN_VALUE','Value is outside the canonical vocabulary');
  const region=result.regions.find(r=>r.id===result.summary.garmentRegionId);
  const box=localized&&region?.mask&&(!result.image.exif.orientation||result.image.exif.orientation===1)?region.bboxNormalized:null;
  const id=`e${evidence.length}`;
  evidence.push({evidence_id:id,kind:'image_region',asset_id:assetId,page_number:null,bbox:box,description:`${wording}. ${box?'Garment candidate mask; not a verified garment part':'Whole photo; precise localisation unavailable'}. Raw run ${result.pipelineRun.id}; region ${localized?region?.id:'unlocalised'}; SHA256 ${result.image.sha256}; adapter ${GARMENT_MAPPING_VERSION}.`});
  observations.push({target:{component_id:component.component_id,region_id:logical[0]?.region_id||null},attribute_key:key as VisualProposal['observations'][number]['attribute_key'],availability:'value',value,evidence_ids:[id],confidence_band:'low',raw_text:wording} as VisualProposal['observations'][number]);
  diagnostics.push({attribute:semanticAttribute,value:wording,reason:'MAPPED',detail:'Unreviewed whole-photo evidence; no inferred region visibility',canonicalAttribute:key,canonicalValue:value,target:observations.at(-1)!.target,evidenceIds:[id]});
 };
 const colours:Record<string,string>={'Olive green':'green',Green:'green',Blue:'blue',Red:'red',Gold:'gold_tone',Ivory:'ivory',Black:'black',White:'white',Brown:'brown',Grey:'grey',Maroon:'maroon',Pink:'pink',Beige:'beige',Yellow:'yellow',Orange:'orange',Purple:'purple',Navy:'navy',Teal:'teal',Silver:'silver_tone'};
 // Use semantics first when available; unknowns are not manufactured as absence.
 for(const rejection of result.semantic?.rejections||[])diagnostics.push({attribute:rejection.attribute,value:rejection.originalValue,reason:'SKIPPED_CONTRADICTION',detail:rejection.reason});
 for(const p of result.semantic?.proposals||[]){
  semanticAttribute=p.attribute;
  if(result.semantic?.rejections.some(r=>r.attribute===p.attribute))continue;
  if(!p.value){diagnostics.push({attribute:p.attribute,value:null,reason:'SKIPPED_UNKNOWN_VALUE',detail:'Model abstained'});continue;}
  if(result.semantic?.status!=='ready'){diagnostics.push({attribute:p.attribute,value:p.value,reason:'SKIPPED_EVIDENCE',detail:'Semantic stage is not ready'});continue;}
  const before=diagnostics.length;
  if(p.attribute==='category'){
   const category=p.value.toLowerCase() as NonNullable<VisualProposal['category_suggestion']>['category'];
   if(category!=='unknown'&&Object.hasOwn(registry.category_regions,category)){
    const id=`e${evidence.length}`;evidence.push({evidence_id:id,kind:'image_region',asset_id:assetId,page_number:null,bbox:null,description:`Unreviewed category ${p.value}; source run ${result.pipelineRun.id}`});
    categorySuggestion={category,evidence_ids:[id],confidence_band:'low'};
    diagnostics.push({attribute:p.attribute,value:p.value,reason:'CATEGORY_SUGGESTION',detail:'Explicit category review required; product identity unchanged'});
   }
  }
  if(p.attribute==='dominant_color'&&colours[p.value])add('colour.primary',colours[p.value],p.value);
  if(p.attribute==='secondary_color'&&colours[p.value])add('colour.secondary',[colours[p.value]],p.value);
  if(p.attribute==='neckline'){
   const collar:Record<string,string>={'Stand collar':'mandarin','Shirt collar':'shirt'};
   if(collar[p.value])add('collar.type',collar[p.value],p.value);
   else add('neckline.shape',({'V-neck':'v_neck','Round neck':'round','Boat neck':'boat'} as Record<string,string>)[p.value],p.value);
  }
  if(p.attribute==='sleeve_length')add('sleeve.length',({Full:'long','Three-quarter':'three_quarter',Half:'elbow',Short:'short',Sleeveless:'sleeveless'} as Record<string,string>)[p.value],p.value);
  if(p.attribute==='sleeve_type')add('sleeve.style',({Raglan:'raglan','Set-in':'regular'} as Record<string,string>)[p.value],p.value);
  if(p.attribute==='motif_category')add('motif.family',[({Floral:'floral',Geometric:'geometric',Paisley:'paisley'} as Record<string,string>)[p.value]],p.value);
  if(p.attribute==='decorative_style')add('work.appearance',[({Embroidered:'embroidery_like',Printed:'print_like','Woven pattern':'woven_pattern_like'} as Record<string,string>)[p.value]],p.value);
  if(diagnostics.length===before)diagnostics.push({attribute:p.attribute,value:p.value,reason:'SKIPPED_UNSUPPORTED_MAPPING',detail:'No supported canonical mapping; original proposal retained'});
 }
 semanticAttribute='classical_colour';
 const observation=result.observations.find(o=>o.subjectId===result.summary.garmentRegionId&&o.method==='masked_CIELAB_D65');
 const hex=(observation?.value as {displayHexRange?:string[]})?.displayHexRange?.[1];
 if(hex&&/^#[0-9a-f]{6}$/i.test(hex)){
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)),hi=Math.max(r,g,b),lo=Math.min(r,g,b);
  // Broad observed families only. Abstain near ambiguous chromatic boundaries.
  const family=hi<45?'black':lo>225?'white':hi-lo<18?'grey':g>=r*.96&&g>b*1.15?'green':b>r*1.25&&b>g*1.1?'blue':r>g*1.5&&r>b*1.5?'red':null;
  if(family)add('colour.primary',family,`Observed masked colour ${hex}; uncalibrated candidate`,true);
 }
 return {proposal:validateVisual({schema_version:'1.0.0',category_suggestion:categorySuggestion,evidence,observations,requested_views:[]},[assetId],profile),diagnostics};
}
export function garmentProposals(result:Decomposition,profile:ClothingProfile,assetId:string):VisualProposal{return garmentMapping(result,profile,assetId).proposal;}
