import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createHash} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {type Dataset,trainingGate,digest,hasDinoFeature,SINGLE_LABEL_ATTRIBUTES} from '../lib/intelligence/improvement/dataset';
import {freezeArtifact} from '../lib/intelligence/improvement/registry';
import {collectVerified} from '../lib/intelligence/improvement/collect';
import {garmentMapping} from '../lib/smart-capture/garment-mapping';
import {validateProfile} from '../lib/smart-capture/validation';
import {decomposeImage} from '../lib/visual-decomposition/engine';
import {attachVisualInterpretations} from '../lib/visual-decomposition/visual-only';
import {prepareCaptureImage} from '../lib/visual-decomposition/capture-image';
import {databaseKeyBindingProblems} from '../lib/server/environment';
import type {Decomposition} from '../lib/visual-decomposition/contracts';

async function main(){
 const file=process.argv[2];if(!file)throw Error('Usage: qwen-heldout-baseline.ts DATASET.json');
 const d=JSON.parse(readFileSync(file,'utf8')) as Dataset;
 const ready=new Set(SINGLE_LABEL_ATTRIBUTES.filter(a=>trainingGate(d,a).ready));
 if(d.checksum!==digest(d.examples)||!ready.size)throw Error('Insufficient verified training data or invalid checksum');
 const env=parseEnv(readFileSync('.env.worker-production.local','utf8'));
 if(databaseKeyBindingProblems({declaredEnv:'production',nodeEnv:'production',url:env.NEXT_PUBLIC_SUPABASE_URL,anonKey:env.NEXT_PUBLIC_SUPABASE_ANON_KEY,serviceKey:env.SUPABASE_SERVICE_ROLE_KEY,operationalBackend:'supabase',requireServiceKey:true}).length)throw Error('Production credential binding failed');
 const db=createClient(env.NEXT_PUBLIC_SUPABASE_URL!,env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
 const scopedBusiness=process.argv[3];
 if(scopedBusiness&&!/^[0-9a-f-]{36}$/i.test(scopedBusiness))throw Error('Invalid business ID');
 const fresh=await collectVerified(db,d.version,scopedBusiness);
 if(fresh.dataset.checksum!==d.checksum)throw Error('Consent, source or labels changed; create a new dataset before evaluation');
 process.env.HF_HUB_OFFLINE='1';process.env.TRANSFORMERS_OFFLINE='1';process.env.THREADFLO_VISION_DEVICE='mps';
 const {readSemanticAttributes}=await import('../lib/intelligence/semantic-worker');
 const predictions:Record<string,{value:string|null;status:string}>={};
 const cache=new Map<string,Decomposition>();
 for(const r of d.examples.filter(r=>r.split==='holdout'&&ready.has(r.attribute)&&hasDinoFeature(r))){
  const key=JSON.stringify([r.businessId,r.assetId,r.imageHash]);
  let raw=cache.get(key);
  if(!raw){
   const assets=await db.from('capture_assets').select('original_path').eq('id',r.assetId).eq('business_id',r.businessId).eq('status','stored').single();
   if(assets.error)throw Error('Source no longer available');
   const object=await db.storage.from('satvaseekr-evidence').download(assets.data.original_path);
   if(object.error)throw Error('Source no longer accessible');
   const {bytes}=await prepareCaptureImage(Buffer.from(await object.data.arrayBuffer()),r.imageHash);
   const surface=await decomposeImage(bytes,{name:'Held-out product photo',mime:'image/jpeg',sourceAssetId:r.assetId});
   raw=attachVisualInterpretations({...surface,semantic:await readSemanticAttributes(bytes,'jpg',undefined,surface)});
   cache.set(key,raw);
  }
  if(raw.semantic?.status!=='ready'){predictions[r.id]={value:null,status:'inference_failure'};continue;}
  const profiles=await db.from('clothing_profiles').select('document').eq('business_id',r.businessId).eq('target_type','product').eq('target_id',r.productId);
  if(profiles.error)throw Error('Profile query failed');const p=profiles.data.map(x=>validateProfile(x.document)).find(p=>p.assets.some(a=>a.asset_id===r.assetId)&&p.components.some(c=>c.component_id===r.componentId));if(!p)throw Error('Profile binding changed');
  const m=garmentMapping(raw,p,r.assetId);
  const o=m.proposal.observations.find(o=>o.attribute_key===r.attribute&&o.target.component_id===r.componentId&&o.target.region_id===r.regionId);
  const value=r.attribute==='category'?m.proposal.category_suggestion?.category:o?.value;
  const v=Array.isArray(value)&&value.length===1?value[0]:value;
  const legacy:Record<string,string>={'neckline.shape':'neckline','collar.type':'neckline','sleeve.length':'sleeve_length','sleeve.style':'sleeve_type','work.appearance':'decorative_style'};
  const diagnostic=m.diagnostics.find(x=>x.canonicalAttribute===r.attribute||x.attribute===(legacy[r.attribute]||r.attribute));
  predictions[r.id]={value:typeof v==='string'?v:null,status:v?'ready':diagnostic?.reason==='SKIPPED_CONTRADICTION'?'contradiction':diagnostic?.reason==='SKIPPED_UNSUPPORTED_MAPPING'?'unsupported':'unknown'};
 }
 await freezeArtifact('.data/model-improvement','baselines',d.version,{model:'Qwen/Qwen2-VL-2B-Instruct',datasetChecksum:d.checksum,datasetFileChecksum:createHash('sha256').update(readFileSync(file)).digest('hex'),predictions,at:new Date().toISOString()});
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
