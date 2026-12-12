import assert from 'node:assert/strict';
import sharp from 'sharp';
import {readFile,writeFile} from 'node:fs/promises';
import {makeTempDir} from './lib/temp-workspace.mjs';
import path from 'node:path';
import {decomposeImage,decomposeLegacyImage} from '../lib/visual-decomposition/engine';
import {visualOnlyRequest,validateSurfaceSemantics,attachVisualInterpretations} from '../lib/visual-decomposition/visual-only';
import {pretrainedPrompts,applyPretrainedPayload} from '../lib/visual-decomposition/pretrained';
import {visualLabelEligible} from '../lib/visual-decomposition/training-evidence';
import {garmentMapping} from '../lib/smart-capture/garment-mapping';
import {appendVisual,reviewCandidate} from '../lib/smart-capture/profile';
import {validateProfile} from '../lib/smart-capture/validation';
import {annotationExport} from '../lib/visual-decomposition/export';
import {evaluateSurfaceTasks} from '../lib/visual-decomposition/evaluation';
import {validateSemanticPayload} from '../lib/intelligence/semantic';
import type {VisualLabel} from '../lib/visual-decomposition/surface-contract';

async function main(){
// Removed after a passing run; on failure its images are kept in .test-diagnostics/.
const output=await makeTempDir('threadflo-surface-tests-');
const motifs=Array.from({length:7},(_,y)=>Array.from({length:5},(_,x)=>`<circle cx="${170+x*23}" cy="${55+y*26}" r="3" fill="#ddd6ac"/>`).join('')).join('');
const svg=(content:string)=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#fff"/>${content}</svg>`);
const base='<rect x="20" y="20" width="360" height="260" fill="#d23a89"/><rect x="150" y="30" width="175" height="230" fill="#095c61"/>'+motifs;
const variants={single_clean_kurta:await readFile('fixtures/visual-decomposition/kurta_front.png'),saree_flat:await sharp(svg('<rect x="20" y="90" width="360" height="140" fill="#d23a89"/>')).png().toBuffer(),folded_unknown:await sharp(svg('<rect x="60" y="70" width="260" height="150" fill="#095c61"/><path d="M80 70L140 220" stroke="#12676c" stroke-width="8"/>')).png().toBuffer(),overlapping:await sharp(svg(base)).png().toBuffer(),correct_caption:await sharp(svg(base+'<rect width="400" height="25" fill="white"/><text x="10" y="20">Fabric</text>')).png().toBuffer(),wrong_caption:await sharp(svg(base+'<rect width="400" height="25" fill="white"/><text x="10" y="20">Blouse Pure Silk</text>')).png().toBuffer(),watermark:await sharp(svg(base+'<text x="130" y="155" opacity="0.3">BRAND</text>')).png().toBuffer(),partial_neckline:await sharp(svg('<path d="M30 40H370V260H30Z" fill="#095c61"/><path d="M120 40Q200 260 280 40" fill="white" stroke="#c5bd89" stroke-width="12"/>')).png().toBuffer(),border_closeup:await sharp(svg('<rect x="10" y="10" width="380" height="280" fill="#095c61"/><rect x="10" y="200" width="380" height="30" fill="#ceb798"/>')).png().toBuffer(),fact_not_visible:await sharp(svg('<rect x="0" y="0" width="400" height="300" fill="#d23a89"/>')).png().toBuffer()};
const results:Record<string,Awaited<ReturnType<typeof decomposeImage>>>={};
for(const [name,bytes] of Object.entries(variants)){const r=await decomposeImage(bytes,{name,mime:'image/png',runId:'test-run',sourceAssetId:'asset'});results[name]=r;assert.equal(r.pipelineRun.version,'surface-v1');assert.ok(!r.regions.some(r=>r.kind==='garment'||r.kind==='component'));assert.equal(r.landmarks.length,0);assert.ok(r.surfaceAnalysis);assert.equal(r.surfaceAnalysis.mode,'VISUAL_ONLY');assert.equal(r.observations.some(o=>o.method.includes('gray_world')),false);assert.ok(r.embeddings.some(e=>e.level==='whole'&&e.subjectType==='image'));for(const s of r.surfaceAnalysis.surfaces){assert.ok(s.coverage>0&&s.coverage<=1);assert.ok(s.embeddingIds.length);assert.equal(s.estimatedCorrectedColor,null);}await writeFile(path.join(output,`${name}.png`),bytes);}
const multi=results.overlapping;
assert.ok(multi.surfaceAnalysis!.surfaces.some(s=>s.observedPhotoColor.dominantVisualFamily==='pink'));
assert.ok(multi.surfaceAnalysis!.surfaces.some(s=>s.observedPhotoColor.dominantVisualFamily==='teal'));
assert.ok(multi.surfaceAnalysis!.surfaces.length<=3,'Folds/motifs must not multiply surfaces');
const normalized=(r:typeof multi)=>JSON.stringify({surfaces:r.surfaceAnalysis!.surfaces.map(({provenance,...s})=>s),regions:r.regions,embeddings:r.embeddings.map(({provenance,...e})=>e)});
// Known synthetic caption geometry, no OCR or caption-derived expected label.
// Originals remain unchanged; obscured derivatives must have identical pixels.
const cover=await sharp({create:{width:400,height:25,channels:3,background:'white'}}).png().toBuffer();
const obscured=await Promise.all([variants.correct_caption,variants.wrong_caption].map(b=>sharp(b).composite([{input:cover,left:0,top:0}]).png().toBuffer()));
assert.deepEqual(obscured[0],obscured[1]);
const masked=await Promise.all(obscured.map(b=>decomposeImage(b,{name:'input',mime:'image/png',runId:'test-run',sourceAssetId:'asset'})));
assert.equal(normalized(masked[0]),normalized(masked[1]));
for(const title of ['Kurta','Saree','Blouse','']){const r=await decomposeImage(variants.overlapping,{name:`/${title}/${title}.png`,mime:'image/png',runId:'test-run',sourceAssetId:'asset'});assert.equal(normalized(r),normalized(multi));assert.deepEqual(visualOnlyRequest(r),visualOnlyRequest(multi));}
assert.deepEqual(validateSurfaceSemantics([{attribute:'category',value:'blouse',targetId:multi.image.id,evidenceBasis:'image_text'}],multi),[]);
assert.deepEqual(validateSurfaceSemantics([{attribute:'fabric',value:'silk',targetId:multi.image.id,evidenceBasis:'visual_appearance'}],multi),[]);
const prompts=pretrainedPrompts(multi);assert.ok(prompts.some(p=>p.level==='surface'));assert.ok(prompts.some(p=>p.level==='whole'));assert.ok(prompts.every(p=>p.label===null));assert.ok(prompts.length<=19);
const s=multi.surfaceAnalysis!.surfaces[0];
const hybrid=applyPretrainedPayload(multi,{sam:{ok:true,masks:[]},dino:{ok:true,embeddings:[{id:s.id,level:'surface',vector:Array.from({length:384},(_,i)=>i?0:1),box:multi.regions[0].bboxOriginal}]}});
assert.ok(hybrid.surfaceAnalysis!.surfaces[0].embeddingIds.some(id=>id.includes('dino')));
let profile=validateProfile({schema_version:'1.0.0',vocabulary_version:'1.0.0',profile_id:'profile',revision:1,subject:{organisation_id:'org',item_id:'item',scope:'design',variant_id:null,lot_id:null,piece_id:null},catalogue_kind:'unknown',components:[{component_id:'main',category:'unknown',role:'primary',label:'Unknown',region_slots:[]}],assets:[{asset_id:'asset',kind:'image',origin:'store_upload',roles:['overview'],component_ids:['main'],asset_version:'1'}],evidence:[],analysis_runs:[],observations:[],review_events:[]});
const semantic=attachVisualInterpretations({...multi,semantic:{...validateSemanticPayload({status:'ready',proposals:[]}),mode:'VISUAL_ONLY',surfaceProposals:[{attribute:'category',value:'blouse',targetId:multi.image.id,relatedId:null,evidenceBasis:'visual_appearance',confidence:.5}]}});
const mapped=garmentMapping(semantic,profile,'asset');assert.equal(mapped.proposal.category_suggestion?.category,'blouse');assert.ok(mapped.proposal.observations.some(o=>o.attribute_key==='colour.secondary'));assert.equal(profile.catalogue_kind,'unknown');
profile=appendVisual(profile,mapped.proposal,{id:'run-a',model:'surface-v1',assetIds:['asset'],at:'2026-10-07T00:00:00Z',trustedGeometry:true,visualEvidence:{run_id:'test-run',asset_id:'asset',pipeline_version:'surface-v1',source_image_id:multi.image.id,surface_ids:multi.surfaceAnalysis!.surfaces.map(s=>s.id)}});
profile=reviewCandidate(profile,{revision:profile.revision,action:'accept',observationId:profile.observations[0].observation_id},'reviewer','review-1','2026-10-07T00:01:00Z');
const again=appendVisual(profile,mapped.proposal,{id:'run-b',model:'surface-v1',assetIds:['asset'],at:'2026-10-07T00:02:00Z'});assert.deepEqual(again.review_events,profile.review_events);
const label:VisualLabel={attribute:'neckline',state:'KNOWN',labelValue:'band_collar',labelSource:'human_visual_review',visualEvidenceAssetId:'asset',visualEvidenceRegionId:s.id,visibilityState:'KNOWN',reviewStatus:'human_verified',reviewer:'reviewer',reviewedAt:'2026-10-07T00:01:00Z'};
assert.equal(visualLabelEligible(label,'asset',[s.id]),true);
for(const state of ['UNKNOWN','NOT_VISIBLE','NOT_APPLICABLE','UNLABELED'] as const)assert.equal(visualLabelEligible({...label,visibilityState:state},'asset',[s.id]),false);
for(const labelSource of ['product_metadata','model','image_text'] as const)assert.equal(visualLabelEligible({...label,labelSource},'asset',[s.id]),false);
assert.equal(visualLabelEligible(label,'other',[s.id]),false);assert.equal(visualLabelEligible(label,'asset',[]),false);
const exported=annotationExport(multi);assert.equal(exported.surfaceAnnotations[0].groundColor.state,'UNLABELED');
const evaluation=evaluateSurfaceTasks({id:'test',group:'MULTI_SURFACE_PARTIAL_GARMENT',productSplitKey:'test',synthetic:true,cases:[{task:'garment_attribute',state:'KNOWN',targetId:'r',expected:'band_collar',source:'human_visual_review',box:{x:0,y:0,width:.2,height:.2}}]},[{task:'garment_attribute',targetId:'r',value:'band_collar',box:{x:.8,y:.8,width:.2,height:.2}}]);assert.equal(evaluation.find(e=>e.task==='garment_attribute')!.localizationFailures,1);assert.equal(evaluation.find(e=>e.task==='garment_attribute')!.correct,0);
const perf=[];for(const key of ['single_clean_kurta','overlapping']){const b=variants[key as keyof typeof variants];let start=performance.now();await decomposeLegacyImage(b,{name:'baseline',mime:'image/png'});const legacyMs=performance.now()-start;start=performance.now();await decomposeImage(b,{name:'input',mime:'image/png'});perf.push({fixture:key,legacyMs:Math.round(legacyMs),surfaceMs:Math.round(performance.now()-start)});}
await writeFile(path.join(output,'results.json'),JSON.stringify({perf,cases:Object.keys(variants),captionComparison:{correct:results.correct_caption.surfaceAnalysis!.surfaces.map(s=>s.observedPhotoColor.dominantVisualFamily),wrong:results.wrong_caption.surfaceAnalysis!.surfaces.map(s=>s.observedPhotoColor.dominantVisualFamily),note:'Synthetic pixel perturbation, not semantic-model accuracy evidence'},realPhotoTrace:{source:'fixtures/visual-decomposition/kurta_front.png',result:results.single_clean_kurta}},null,2));
console.log(JSON.stringify({passed:true,fixtures:Object.keys(variants).length,output,perf,note:'Synthetic contracts/geometry tests and one real photo, no accuracy claim.'}));
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
