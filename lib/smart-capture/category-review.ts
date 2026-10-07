import {validateProfile,registry,type ClothingProfile,check} from './validation';
import {appendVisual} from './profile';
import {garmentMapping,GARMENT_MAPPING_VERSION} from './garment-mapping';
import {analysisViews} from './views';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';

/** Unknown → explicitly reviewed category only. Slots express applicability, not visibility. */
export function confirmCategory(profile:ClothingProfile,category:string,views:Record<string,Decomposition>,jobId:string,actor:string,operation:string,at:string,manual=false){
 const key=`category-review:${operation}:${category}`;
 if(profile.evidence.some(e=>e.evidence_id===key))return profile;
 check(!profile.evidence.some(e=>e.evidence_id.startsWith(`category-review:${operation}:`)),'Operation already used');
 check(profile.catalogue_kind==='unknown'&&profile.components.length===1&&profile.components[0].category==='unknown','Only an unclassified single component can use category review');
 check(category!=='unknown'&&Object.hasOwn(registry.category_regions,category),'Unsupported category');
 const active=new Set(analysisViews(profile).map(a=>a.asset_id));
 const sources=Object.entries(views).filter(([id])=>active.has(id));
 check(manual||sources.some(([id,r])=>garmentMapping(r,profile,id).proposal.category_suggestion?.category===category),'Category is not a saved suggestion for these photos');
 let p=structuredClone(profile);const c=p.components[0];
 c.category=category as typeof c.category;p.catalogue_kind=category as typeof p.catalogue_kind;
 // Preserve existing whole-component evidence/observations. No visible-region claim is created.
 check(c.region_slots.length===0,'Existing structure requires manual review');
 c.region_slots=registry.category_regions[c.category].map(kind=>({region_id:`${c.component_id}:${kind}`,kind:kind as typeof c.region_slots[number]['kind'],label:kind.replaceAll('_',' ')}));
 p.evidence.push({evidence_id:key,kind:'staff_note',actor_user_id:actor,note:`Explicit category confirmation: unknown → ${category}; stored analysis ${jobId}. Product identity unchanged. Logical slots do not imply visibility.`,at});
 p.revision++;
 for(const [asset,result] of sources){const proposal=garmentMapping(result,p,asset).proposal;
  // Only newly enabled region/category fields; do not multiply whole-component candidates.
  proposal.observations=proposal.observations.filter(o=>!p.observations.some(old=>old.attribute_key===o.attribute_key&&JSON.stringify(old.target)===JSON.stringify(o.target)&&JSON.stringify(old.value)===JSON.stringify(o.value)));
  if(proposal.observations.length)p=appendVisual(p,proposal,{id:`${jobId}:category:${operation}:${asset}`,model:GARMENT_MAPPING_VERSION,assetIds:[asset],at,trustedGeometry:true,mappingVersion:GARMENT_MAPPING_VERSION});
 }
 p.revision=profile.revision+1;return validateProfile(p);
}
