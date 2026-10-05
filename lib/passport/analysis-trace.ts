import type {ClothingProfile} from '@/lib/smart-capture/validation';
import type {Decomposition} from '@/lib/visual-decomposition/contracts';
import {garmentMapping} from '@/lib/smart-capture/garment-mapping';
import {resolveProductKnowledge,productUIProjection} from './resolved';
import {detailKey} from './shared';

/** Pure diagnostic comparison. Re-evaluation is labelled, never writes or starts inference. */
export function traceAnalysis(profile:ClothingProfile,views:Record<string,Decomposition>,jobId:string){
 const knowledge=resolveProductKnowledge(profile),projection=productUIProjection(knowledge);
 const mappings=Object.entries(views).filter(([id])=>profile.assets.some(a=>a.asset_id===id)).flatMap(([asset,result])=>garmentMapping(result,profile,asset).diagnostics.map(d=>{
  const field=d.target&&d.canonicalAttribute?knowledge.fields.find(f=>f.key===detailKey(d.target!,d.canonicalAttribute!)):undefined;
  const observations=profile.observations.filter(o=>o.run_id?.startsWith(jobId+':')&&o.attribute_key===d.canonicalAttribute&&(!d.target||detailKey(o.target,o.attribute_key)===detailKey(d.target,d.canonicalAttribute!))&&JSON.stringify(o.value)===JSON.stringify(d.canonicalValue)&&o.evidence_ids.some(e=>profile.evidence.some(p=>p.evidence_id===e&&'asset_id'in p&&p.asset_id===asset)));
  const selected=observations.some(o=>field?.selected?.observation_id===o.observation_id),suggested=observations.some(o=>field?.suggestions.some(s=>s.observation_id===o.observation_id));
  const humanControls=Boolean(field?.selected)||observations.some(o=>profile.review_events.some(e=>e.observation_id===o.observation_id||e.action==='clear'&&detailKey(e.target,e.attribute_key)===detailKey(o.target,o.attribute_key)));
  const category=d.reason==='MAPPED'?(!observations.length?'J':humanControls?'M':suggested?null:'K'):d.reason==='CATEGORY_SUGGESTION'?null:'J';
  return {...d,assetId:asset,observationIds:observations.map(o=>o.observation_id),failureCategory:category,
   explanation:`${d.attribute}: ${String(d.value??'unknown')} → ${d.reason} → ${d.reason==='CATEGORY_SUGGESTION'?'awaiting explicit category confirmation':d.reason!=='MAPPED'?d.detail:!observations.length?'no matching observation from this job (not imported, changed mapping, or import failed)':selected?'reviewed value selected':field?.selected?'another reviewed value wins; inspect review history':suggested?'resolver exposes a pending suggestion':'observation retained in history but not exposed; inspect rejection, clear and active-source history'}`};
 }));
 return {mappingEvaluation:'Re-evaluated against current profile; compare stored mapping snapshot for original-run decisions',mappings,knowledge,projection};
}

/** Never forward private object paths, credentials, host paths or unlimited model text. */
export function diagnosticSafe(value:unknown,depth=0):unknown{
 if(depth>24)return '[depth limited]';
 if(typeof value==='string')return value.replace(/https?:\/\/\S+/g,'[url redacted]').replace(/(?:\/Users\/|\/home\/|\/tmp\/|business\/)[^\s"']+/g,'[path redacted]').replace(/(?:Bearer\s+|sk-)[A-Za-z0-9._-]+/g,'[credential redacted]').slice(0,3000);
 if(Array.isArray(value))return value.slice(0,100000).map(v=>diagnosticSafe(v,depth+1));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!/token|secret|password|storage_key|original_path|signed|authorization|prompt$|prompt_text|sourceUrl/i.test(k)).map(([k,v])=>[k,diagnosticSafe(v,depth+1)]));
 return value;
}
