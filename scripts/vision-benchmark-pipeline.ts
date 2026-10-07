/** Offline evaluator of existing pure components. No queue/database/Passport writes. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {decomposeImage} from '../lib/visual-decomposition/engine';
import {attachPretrainedModels,pretrainedPrompts} from '../lib/visual-decomposition/pretrained';
import {readSemanticAttributes} from '../lib/intelligence/semantic-worker';
import {attachVisualInterpretations} from '../lib/visual-decomposition/visual-only';
import {garmentMapping} from '../lib/smart-capture/garment-mapping';
import {appendVisual} from '../lib/smart-capture/profile';
import {validateProfile} from '../lib/smart-capture/validation';
import {resolveProductKnowledge,productUIProjection} from '../lib/passport/resolved';
import {stopModelProcesses} from '../lib/server/model-process';
async function main(){
 const requests=JSON.parse(await readFile(process.argv[2],'utf8')) as {id:string;input:string;output:string;qwen:boolean}[];
 for(const request of requests){
  const destination=path.resolve(request.output),cache=path.resolve('benchmarks');
  if(!destination.startsWith(cache+path.sep))throw Error('Benchmark output must stay isolated');
  await mkdir(destination,{recursive:true});
  const timings:Record<string,number>={},failures:string[]=[];
  try{
   const bytes=await readFile(request.input);let t=performance.now();
   const classical=await decomposeImage(bytes,{name:'input',mime:'image/png',sourceAssetId:'input',runId:request.id});timings.CLASSICAL=performance.now()-t;
   const componentPrompts=pretrainedPrompts(classical);
   t=performance.now();let result=await attachPretrainedModels(classical,bytes);timings.SAM_DINO_WALL=performance.now()-t;
   if(result.runtime?.sam2?.error)failures.push('SAM_FAILURE');if(result.runtime?.dinov2?.error)failures.push('DINO_FAILURE');
   let qwenStatus='NOT_EVALUATED';
   if(request.qwen){t=performance.now();const semantic=await readSemanticAttributes(bytes,'png',undefined,classical);timings.QWEN=performance.now()-t;result=attachVisualInterpretations({...result,semantic});qwenStatus=semantic.status;if(semantic.status!=='ready')failures.push('QWEN_TIMEOUT');}
   let profile=validateProfile({schema_version:'1.0.0',vocabulary_version:'1.0.0',profile_id:'benchmark',revision:1,subject:{organisation_id:'benchmark',item_id:'benchmark',scope:'design',variant_id:null,lot_id:null,piece_id:null},catalogue_kind:'unknown',components:[{component_id:'main',category:'unknown',role:'primary',label:'Unknown',region_slots:[]}],assets:[{asset_id:'input',kind:'image',origin:'store_upload',roles:['overview'],component_ids:['main'],asset_version:'1'}],evidence:[],analysis_runs:[],observations:[],review_events:[]});
   t=performance.now();const mapping=garmentMapping(result,profile,'input');timings.CANONICAL_MAPPER=performance.now()-t;
   t=performance.now();profile=appendVisual(profile,mapping.proposal,{id:request.id,model:'surface-v1',assetIds:['input'],at:new Date().toISOString(),trustedGeometry:true});const resolver=productUIProjection(resolveProductKnowledge(profile));timings.RESOLVER=performance.now()-t;
   const overlay=(kinds:string[])=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${result.image.width} ${result.image.height}"><image href="data:image/png;base64,${bytes.toString('base64')}" width="${result.image.width}" height="${result.image.height}"/>${result.regions.filter(r=>kinds.includes(r.kind)&&!r.model.id.includes('sam2')).map((r,i)=>`<path d="${r.mask?.runs.map(([y,x1,x2])=>`M${x1} ${y}H${x2+1}`).join('')||''}" fill="none" stroke="${['#00c7ef','#f018b8','#e6b422','#6655ff'][i%4]}" opacity=".5"/>`).join('')}</svg>`;
   await writeFile(path.join(destination,'input.png'),bytes);
   await writeFile(path.join(destination,'surface.svg'),overlay(['surface']));await writeFile(path.join(destination,'decoration.svg'),overlay(['motif','decorative_region','border_band']));
   await writeFile(path.join(destination,'trace.json'),JSON.stringify({id:request.id,result,mapping,resolver,timings,failures,qwenStatus,componentPrompts,unsupportedClaims:null,foregroundMask:'No verified foreground mask; SAM and classical proposals only',production:false}));
   console.log(JSON.stringify({id:request.id,timings,failures,qwenStatus}));
  }catch(e){await writeFile(path.join(destination,'trace.json'),JSON.stringify({id:request.id,timings,failures:[...failures,'PIPELINE_FAILURE'],error:e instanceof Error?e.message:'failed',production:false}));}
 }
}
void main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>stopModelProcesses());
