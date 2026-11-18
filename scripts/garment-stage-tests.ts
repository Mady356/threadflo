import assert from 'node:assert/strict';
import {mkdtemp,writeFile,chmod,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {decomposeImage} from '../lib/visual-decomposition/engine';
import type {Decomposition} from '../lib/visual-decomposition/contracts';

async function main(){
 const dir=await mkdtemp(path.join(tmpdir(),'threadflo-semantic-stage-'));
 const priorPython=process.env.THREADFLO_VISION_PYTHON,priorPersistent=process.env.THREADFLO_PERSISTENT_MODELS;
 try{
  const stub=path.join(dir,'semantic-stub');
  await writeFile(stub,`#!${process.execPath}\nprocess.stdout.write(JSON.stringify({status:process.env.THREADFLO_STAGE_TEST_STATUS,modelId:'test',modelVersion:'1',surfaceProposals:[],error:process.env.THREADFLO_STAGE_TEST_STATUS==='ready'?null:'invalid output'})+'\\n');\n`);
  await chmod(stub,0o700);process.env.THREADFLO_VISION_PYTHON=stub;process.env.THREADFLO_PERSISTENT_MODELS='0';
  const {analyseGarmentBytes}=await import('../lib/server/garment-worker');
  const bytes=await readFile(path.join(process.cwd(),'fixtures/visual-decomposition/kurta_front.png'));
  const previous=await decomposeImage(bytes,{name:'Test photo',mime:'image/png',runId:'stage-test'});
  previous.runtime={sam2:{error:null},dinov2:{error:null}} as Decomposition['runtime'];
  for(const status of ['ready','invalid']){
   process.env.THREADFLO_STAGE_TEST_STATUS=status;
   const previews:Decomposition[]=[];
   const result=await analyseGarmentBytes(bytes,{name:'Test photo',type:'image/png'},{id:'stage-test'} as never,
    {signal:new AbortController().signal,publish:async()=>{}},structuredClone(previous),async r=>{previews.push(structuredClone(r));});
   const stage=result.pipelineRun.stages.find(s=>s.id==='semantic_attributes')!;
   assert.equal(stage.status,status==='ready'?'ready':'failed');assert.ok(stage.completedAt);
   assert.equal(previews.at(-1)!.pipelineRun.stages.find(s=>s.id===stage.id)!.status,stage.status);
   assert.equal(stage.error,status==='ready'?null:'invalid_model_output');
  }
  const partial=structuredClone(previous);
  partial.runtime!.sam2!.error='SAM unavailable';
  const retry=await analyseGarmentBytes(bytes,{name:'Test photo',type:'image/png'},{id:'stage-test',attempts:2} as never,
   {signal:new AbortController().signal,publish:async()=>{}},partial);
  assert.deepEqual(retry.runtime?.dinov2,previous.runtime?.dinov2,'Failed SAM retry preserves completed DINO metadata');
  assert.equal(retry.visionUsage?.at(-1)?.stages.find(s=>s.stage==='dino')?.status,'reused');
  console.log('PASS semantic stage finalization through actual worker: successful and invalid subprocess output, final published preview.');
 }finally{
  if(priorPython===undefined)delete process.env.THREADFLO_VISION_PYTHON;else process.env.THREADFLO_VISION_PYTHON=priorPython;
  if(priorPersistent===undefined)delete process.env.THREADFLO_PERSISTENT_MODELS;else process.env.THREADFLO_PERSISTENT_MODELS=priorPersistent;
  delete process.env.THREADFLO_STAGE_TEST_STATUS;await rm(dir,{recursive:true,force:true});
 }
}
void main();
