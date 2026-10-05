import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {registerModel,recordApproval,deployment,retireModel,digestArtifact,type Model,type Metrics} from '../lib/intelligence/improvement/registry';
const root='.data/model-improvement';
async function main(){
 const [action,file,artifactOrActor,reason]=process.argv.slice(2);
 const input=JSON.parse(await readFile(file,'utf8'));
 if(action==='register'){
  const bytes=await readFile(artifactOrActor);if(digestArtifact(bytes)!==input.artifactChecksum)throw Error('Artifact checksum mismatch');
  const metrics=(s:any):Metrics=>({...s,shopN:s.conditions?.store_background?.n||0,shopF1:s.conditions?.store_background?.macroF1??null});
  const m:Model={id:input.modelId,version:input.version,datasetVersion:input.datasetVersion,datasetChecksum:input.datasetChecksum,attribute:input.attribute,classifier:input.classifier,trainedAt:input.trainedAt,commit:input.commit,artifactChecksum:input.artifactChecksum,calibrationVersion:input.calibrationVersion,threshold:input.threshold,metrics:metrics(input.heldout.specialist),baseline:metrics(input.heldout.qwen),leakageChecked:input.leakageChecked,status:'candidate'};
  await registerModel(root,m,bytes);await mkdir(path.join(root,'artifacts'),{recursive:true,mode:0o700});await writeFile(path.join(root,'artifacts',`${m.id}--${m.version}.json`),bytes,{flag:'wx',mode:0o600});
 }else if(action==='approve')await recordApproval(root,input,artifactOrActor,reason);
 else if(action==='deploy')await deployment(root,input.id,input.version,reason||null,artifactOrActor);
 else if(action==='retire')await retireModel(root,input,artifactOrActor,reason);
 else throw Error('Use register RESULT ARTIFACT, approve MODEL ACTOR REASON, or deploy MODEL ACTOR PREVIOUS_VERSION');
 console.log('Registry event saved. Worker pins must be changed explicitly; historical facts were not modified.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
