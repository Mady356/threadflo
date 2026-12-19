import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import {validateVisual,registry,type ClothingProfile,type VisualProposal} from './validation';
import {surfacePalettes} from '@/lib/visual-decomposition/specialists';
import type {MappingDiagnostic} from './garment-mapping';

/** Projection only. Surface identity never creates a product/component or accepted value. */
export function surfaceMapping(result:Decomposition,profile:ClothingProfile,assetId:string){
 const analysis=result.surfaceAnalysis!;
 const asset=profile.assets.find(a=>a.asset_id===assetId),component=profile.components.find(c=>c.component_id===asset?.component_ids[0]);
 if(!component)throw Error('Unknown source component');
 if(asset?.component_ids.length!==1)return {proposal:validateVisual({schema_version:'1.0.0',category_suggestion:null,evidence:[],observations:[],requested_views:[]},[assetId],profile),diagnostics:[]};
 const evidence:VisualProposal['evidence']=[],observations:VisualProposal['observations']=[],diagnostics:MappingDiagnostic[]=[];
 const orientation = result.image.exif.orientation;
 const canLocalize = orientation == null || orientation === 1;
 const addEvidence = (target: string, wording: string) => {
  const region = result.regions.find(r => r.id === target);
  const id = `surface-e${evidence.length}`;
  evidence.push({
   evidence_id: id, kind: 'image_region', asset_id: assetId, page_number: null,
   bbox: canLocalize && region ? region.bboxNormalized : null,
   description: `${wording}; visual pixels only; surface-v1 run ${result.pipelineRun.id}; source region ${target}; unreviewed.`,
  });
  return id;
 };
 const add=(key:string,value:unknown,targetIds:string[],wording:string,regionId:string|null=null)=>{
  const definition=registry.attributes.find(a=>a.key===key);if(!definition||!definition.categories.includes(component.category))return;
  const ids=targetIds.map(id=>addEvidence(id,wording));
  observations.push({target:{component_id:component.component_id,region_id:regionId},attribute_key:key,availability:'value',value,evidence_ids:ids,confidence_band:'low',raw_text:wording} as VisualProposal['observations'][number]);
  diagnostics.push({attribute:key,value,reason:'MAPPED',detail:'Suggestion from visible surfaces; no component identity or acceptance implied',canonicalAttribute:key,canonicalValue:value,target:observations.at(-1)!.target,evidenceIds:ids});
 };
 const surfaces=analysis.surfaces;
 const palettes=surfacePalettes(result);
 const colourRegions=palettes.map(p=>p.regionId);
 const families=Array.from(new Set(palettes.map(p=>p.value.primaryFamily)));
 if(families.length===1)add('colour.primary',families[0],colourRegions,'Observed photo colour; uncalibrated surface candidate');
 else if(families.length>1)add('colour.secondary',families,colourRegions,'Colours across visible surface candidates; assignment to product components is unconfirmed');
 let category:VisualProposal['category_suggestion']=null;
 const motifMap:Record<string,string>={floral_like:'floral',leaf_like:'leaf',paisley_like:'paisley',geometric:'geometric',abstract:'abstract'};
 const arrangementMap:Record<string,string>={scattered:'scattered',regular_repeat:'regular_repeat',border_concentrated:'edge_only',central_focal:'central_feature',striped:'bands',checked:'grid'};
 const motif=analysis.hypotheses.filter(h=>h.role.startsWith('motif_family:')&&motifMap[h.role.split(':')[1]]),layout=analysis.hypotheses.filter(h=>h.role.startsWith('arrangement:')&&arrangementMap[h.role.split(':')[1]]);
 if(motif.length)add('motif.family',Array.from(new Set(motif.map(h=>motifMap[h.role.split(':')[1]]))),motif.map(h=>h.targetId),'Possible motif appearance; visual interpretation, requires review');
 if(layout.length)add('motif.layout',Array.from(new Set(layout.map(h=>arrangementMap[h.role.split(':')[1]]))),layout.map(h=>h.targetId),'Possible motif arrangement; independent of motif family');
 else if(surfaces.some(s=>s.pattern.measurements.motifCountVisible!==null))add('motif.layout',['scattered'],surfaces.filter(s=>s.pattern.measurements.motifCountVisible!==null).map(s=>s.id),'Repeated contrast candidates; not verified motifs');
 const categories=analysis.hypotheses.filter(h=>h.role.startsWith('category:')&&h.targetId===result.image.id);
 const values=new Set(categories.map(h=>h.role.split(':')[1]));
 if(values.size===1){const c=categories[0].role.split(':')[1];if(c!=='unknown'&&Object.hasOwn(registry.category_regions,c)){category={category:c as NonNullable<typeof category>['category'],confidence_band:'low',evidence_ids:[addEvidence(result.image.id,'Possible category from visual appearance')]};diagnostics.push({attribute:'category',value:c,reason:'CATEGORY_SUGGESTION',detail:'Explicit confirmation required'});}}
 for(const h of analysis.hypotheses.filter(h=>h.role.startsWith('role:'))){
  const region=result.regions.find(r=>r.id===h.targetId);
  const neckline=canLocalize&&h.role==='role:neckline_region'&&region&&region.kind!=='surface'&&region.bboxNormalized.y<.55;
  const slot=component.region_slots.find(r=>r.kind==='neckline');
  if(neckline&&slot&&component.category!=='unknown'){
   if(!observations.some(o=>o.attribute_key==='work.appearance'&&o.target.region_id===slot.region_id))add('work.appearance',['other'],[h.targetId],`Possible neckline decoration: category ${component.category} + upper-image region + ${h.id}. New suggestion only.`,slot.region_id);
  }else diagnostics.push({attribute:'role',value:h.role,reason:component.category==='unknown'?'SKIPPED_CATEGORY':'SKIPPED_REGION',detail:'Neutral visual evidence retained; category and localised role evidence are required'});
 }
 return {proposal:validateVisual({schema_version:'1.0.0',category_suggestion:category,evidence,observations,requested_views:[]},[assetId],profile),diagnostics};
}
