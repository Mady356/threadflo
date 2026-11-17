import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildDataset,canonical,trainingGate,type Label} from '../lib/intelligence/improvement/dataset';
import {freezeTrainingDataset,freezeArtifact,promotionGate,type Model} from '../lib/intelligence/improvement/registry';
import {chooseSuggestion,optionalSpecialist} from '../lib/intelligence/improvement/ensemble';
import {normalizePublicLabel} from '../lib/intelligence/improvement/public-data';
import {inferArtifact,type Artifact} from '../lib/intelligence/improvement/inference';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
const base:Label={id:'1',businessId:'b',productId:'p',designId:'d',assetId:'a',imageHash:'h',componentId:'c',regionId:null,category:'kurta',attribute:'category',value:'kurta',reviewed:true,reviewer:'human',reviewedAt:'2026-10-05',decision:'accepted',evidenceType:'staff_observed',revision:1,modelId:null,modelVersion:null,consent:'business_improvement',consentRevision:'2026-10-05',accessible:true,relationshipValid:true,deleted:false,synthetic:false,conditions:['store_background'],embedding:Array(384).fill(.1),embeddingVersion:'threadflo.dinov2-vits14-384@1.0.0'};
function grounded(row:Label):Label{
 return {...row,visualLabel:{attribute:row.attribute,state:'KNOWN',labelValue:row.value,labelSource:'human_visual_review',
  visualEvidenceAssetId:row.assetId,visualEvidenceRegionId:'visible-region',visibilityState:'KNOWN',
  reviewStatus:'human_verified',reviewer:'human',reviewedAt:'2026-10-05'},validVisualRegionIds:['visible-region']};
}
async function main(){
 for(const patch of [{reviewed:false},{reviewer:null},{consent:'withheld' as const},{accessible:false},{relationshipValid:false},{deleted:true},{synthetic:true},{attribute:'materials.fibre_composition',value:'cotton'}])assert.equal(buildDataset([grounded({...base,...patch})],'test').examples.length,0);
 assert.equal(buildDataset([base],'unbound').examples.length,0);
 const d=buildDataset([base,{...base,id:'2',assetId:'b',imageHash:'h2'},{...base,id:'3',productId:'p2',designId:'d2',assetId:'c'}].map(grounded),'test');
 assert.equal(d.examples.length,3);
 assert.equal(new Set(d.examples.map(r=>r.split)).size,1,'Design and duplicate image stay together');
 assert.equal(buildDataset([base,{...base,id:'4',value:'saree'}].map(grounded),'conflict').examples.length,0);
 const pub={name:'test',source:'curator',url:null,license:'research',imageLicense:'research',allowedUse:'research',attribution:'author',status:'research_only' as const,originalLabel:'kurta',mapping:'mapped' as const,importedAt:'2026-10-05'};
 assert.equal(buildDataset([grounded({...base,publicSource:pub})],'public').examples.length,0);
 assert.equal(canonical('category','unknown'),'unknown');assert.equal(canonical('neckline.shape','not visible'),'not_visible');
 assert.equal(normalizePublicLabel('neckline.shape','mandarin collar').status,'ambiguous');
 assert.equal(normalizePublicLabel('collar.type','mandarin collar').value,'mandarin');
 assert.equal(trainingGate(d,'category').ready,false);
 assert.equal(promotionGate({} as Model),false);
 assert.equal(chooseSuggestion({attribute:'category',category:'kurta',human:'saree',qwen:'kurta'}).value,'saree');
 assert.equal(chooseSuggestion({attribute:'category',category:'kurta',human:'unknown',qwen:'kurta'}).value,'unknown');
 const failed=await optionalSpecialist(async()=>{throw Error('model unavailable');});
 assert.equal(chooseSuggestion({attribute:'category',category:'kurta',qwen:'kurta',specialist:failed}).value,'kurta');
 assert.equal(await optionalSpecialist(()=>new Promise(()=>{}),5),null);
 const artifact:Artifact={classifier:'logistic-regression',classes:['kurta','saree'],mean:Array(384).fill(0),scale:Array(384).fill(1),weights:[Array(384).fill(0)],bias:[0],calibration:{classes:['kurta','saree'],weights:[[1]],bias:[0]},threshold:.9};
 assert.equal(inferArtifact(artifact,Array(384).fill(0)).value,'unknown');
 artifact.bias=[10];assert.equal(inferArtifact(artifact,Array(384).fill(0)).value,'saree');
 assert.throws(()=>inferArtifact(artifact,[1]));
 const dir=await mkdtemp(join(tmpdir(),'threadflo-improvement-test-'));
 try{await freezeTrainingDataset(dir,d);await assert.rejects(freezeTrainingDataset(dir,d));await freezeArtifact(dir,'models','one',{version:'one'});await assert.rejects(freezeArtifact(dir,'models','one',{version:'two'}));}finally{await rm(dir,{recursive:true,force:true});}
 const db=new PGlite();try{
  await db.exec('create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create table public.businesses(id uuid primary key);');
  const sql=await readFile('supabase/migrations/052_model_improvement_registry.sql','utf8');await db.exec(sql);await db.exec(sql);
  await db.exec("insert into businesses values('00000000-0000-4000-8000-000000000001'); insert into model_improvement_experiments(business_id,version,dataset_checksum,report) values('00000000-0000-4000-8000-000000000001','v1','checksum','{}');");
  await assert.rejects(db.exec("update model_improvement_experiments set version='v2'"));
  await assert.rejects(db.exec("delete from model_improvement_experiments"));
  const consent=await db.query('select * from intelligence_data_permissions');assert.equal(consent.rows.length,0,'Migration never opts a business in');
 }finally{await db.close();}
 console.log('PASS consent, verification, identity, leakage, conflicts, licensing, immutable versions, promotion, human priority, abstention and failure fallback. Synthetic test inputs are NOT accuracy evidence.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
