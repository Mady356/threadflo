import {readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {decomposeImage} from '../lib/visual-decomposition/engine';
import {attachPretrainedModels} from '../lib/visual-decomposition/pretrained';
import {readSemanticAttributes} from '../lib/intelligence/semantic-worker';
import {attachVisualInterpretations} from '../lib/visual-decomposition/visual-only';
import {garmentMapping} from '../lib/smart-capture/garment-mapping';
import {validateProfile} from '../lib/smart-capture/validation';
async function main(){
 const output=await mkdtemp(path.join(tmpdir(),'threadflo-surface-trace-')),bytes=await readFile('fixtures/visual-decomposition/kurta_front.png'),start=performance.now();
 const classical=await decomposeImage(bytes,{name:'input',mime:'image/png',sourceAssetId:'real-photo',runId:'local-real-photo-trace'}),classicalMs=Math.round(performance.now()-start);
 // Match the durable worker's bounded-memory stage order.
 const hybrid=await attachPretrainedModels(classical,bytes);
 const semantic=await readSemanticAttributes(bytes,'png',undefined,classical);
 const result=attachVisualInterpretations({...hybrid,semantic});
 const profile=validateProfile({schema_version:'1.0.0',vocabulary_version:'1.0.0',profile_id:'local-trace',revision:1,subject:{organisation_id:'local',item_id:'fixture-trace',scope:'design',variant_id:null,lot_id:null,piece_id:null},catalogue_kind:'unknown',components:[{component_id:'main',category:'unknown',role:'primary',label:'Unknown',region_slots:[]}],assets:[{asset_id:'real-photo',kind:'image',origin:'store_upload',roles:['overview'],component_ids:['main'],asset_version:'1'}],evidence:[],analysis_runs:[],observations:[],review_events:[]});
 const mapping=garmentMapping(result,profile,'real-photo');
 await writeFile(path.join(output,'trace.json'),JSON.stringify({result,mapping,profile,reviewedValues:[],note:'Existing real garment photograph; isolated profile, no live product mutation or fabricated human review.'},null,2));
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${result.image.width}" height="${result.image.height}" viewBox="0 0 ${result.image.width} ${result.image.height}"><image href="data:image/png;base64,${bytes.toString('base64')}" width="100%" height="100%"/>${result.surfaceAnalysis!.surfaces.map((s,i)=>{const b=result.regions.find(r=>r.id===s.id)!.bboxOriginal;return `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" fill="none" stroke="${['cyan','magenta','yellow','red','blue','orange'][i]}" stroke-width="3"/>`;}).join('')}</svg>`;
 await writeFile(path.join(output,'overlay.svg'),svg);
 console.log(JSON.stringify({output,classicalMs,totalMs:Math.round(performance.now()-start),surfaces:result.surfaceAnalysis!.surfaces.map(s=>({color:s.observedPhotoColor.dominantVisualFamily,coverage:s.coverage,patches:s.visibleRegionIds.length,motifs:s.pattern.measurements.motifCountVisible})),sam:result.runtime?.sam2,dino:result.runtime?.dinov2,semantic:{status:semantic.status,error:semantic.error,device:semantic.device,proposals:semantic.surfaceProposals},embeddingLevels:result.embeddings.filter(e=>e.dimension===384).map(e=>e.level),canonical:mapping.proposal.observations.map(o=>({attribute:o.attribute_key,value:o.value})),category:mapping.proposal.category_suggestion,reviewedValues:[]},null,2));
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
