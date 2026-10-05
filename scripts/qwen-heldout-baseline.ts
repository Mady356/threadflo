import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createHash} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {type Dataset,trainingGate,digest} from '../lib/intelligence/improvement/dataset';
import {freezeArtifact} from '../lib/intelligence/improvement/registry';
import {collectVerified} from '../lib/intelligence/improvement/collect';
import {garmentMapping} from '../lib/smart-capture/garment-mapping';
import {validateProfile} from '../lib/smart-capture/validation';
import type {Decomposition} from '../lib/visual-decomposition/contracts';

async function main(){
 const file=process.argv[2];if(!file)throw Error('Usage: qwen-heldout-baseline.ts DATASET.json');
 const d=JSON.parse(readFileSync(file,'utf8')) as Dataset;
 if(d.checksum!==digest(d.examples)||!['category','neckline.shape'].some(a=>trainingGate(d,a).ready))throw Error('Insufficient verified training data or invalid checksum');
 const env=parseEnv(readFileSync('.env.worker-production.local','utf8'));
 const db=createClient(env.NEXT_PUBLIC_SUPABASE_URL!,env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
 const fresh=await collectVerified(db,d.version);
 if(fresh.dataset.checksum!==d.checksum)throw Error('Consent, source or labels changed; create a new dataset before evaluation');
 process.env.HF_HUB_OFFLINE='1';process.env.TRANSFORMERS_OFFLINE='1';process.env.THREADFLO_VISION_DEVICE='mps';
 const {readSemanticAttributes}=await import('../lib/intelligence/semantic-worker');
 const predictions:Record<string,{value:string|null;status:string}>={};const cache=new Map<string,Awaited<ReturnType<typeof readSemanticAttributes>>>();
 for(const r of d.examples.filter(r=>r.split==='holdout')){
  const assets=await db.from('capture_assets').select('original_path').eq('id',r.assetId).eq('business_id',r.businessId).single();if(assets.error)throw Error('Source no longer available');
  if(!cache.has(r.assetId)){const bytes=await db.storage.from('satvaseekr-evidence').download(assets.data.original_path);if(bytes.error)throw Error('Source no longer accessible');cache.set(r.assetId,await readSemanticAttributes(Buffer.from(await bytes.data.arrayBuffer()),'jpg'));}
  const semantic=cache.get(r.assetId)!;
  if(semantic.status!=='ready'){predictions[r.id]={value:null,status:'inference_failure'};continue;}
  const profiles=await db.from('clothing_profiles').select('document').eq('business_id',r.businessId).eq('target_type','product').eq('target_id',r.productId);
  if(profiles.error)throw Error('Profile query failed');const p=profiles.data.map(x=>validateProfile(x.document)).find(p=>p.assets.some(a=>a.asset_id===r.assetId)&&p.components.some(c=>c.component_id===r.componentId));if(!p)throw Error('Profile binding changed');
  // Empty classical observations prevent a measured colour from being credited to Qwen.
  const raw={semantic,regions:[],observations:[],summary:{garmentRegionId:''},image:{sha256:r.imageHash,exif:{}},pipelineRun:{id:'heldout'}} as unknown as Decomposition;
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
