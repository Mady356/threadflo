import {mkdir,writeFile,readFile,readdir,access} from 'node:fs/promises';
import path from 'node:path';
import {digest,type Dataset} from './dataset';
export type Metrics={n:number;precision:number|null;recall:number|null;macroF1:number|null;coverage:number;abstention:number;contradictions:number;unsupported:number;inferenceFailures:number;shopN:number;shopF1:number|null;inferenceMs:number};
export type Model={id:string;version:string;datasetVersion:string;datasetChecksum:string;attribute:string;classifier:'logistic-regression'|'linear-svm'|'small-mlp';trainedAt:string;commit:string;artifactChecksum:string;calibrationVersion:string;threshold:number;metrics:Metrics;baseline:Metrics;leakageChecked:boolean;status:'candidate'};
const safe=(s:string)=>{if(!/^[a-zA-Z0-9._-]{1,100}$/.test(s))throw Error('Unsafe artifact identity');return s;};
/** Exclusive creation: versioned artifacts are never silently replaced. */
export async function freezeArtifact(root:string,kind:string,version:string,value:unknown){await mkdir(path.join(root,safe(kind)),{recursive:true,mode:0o700});await writeFile(path.join(root,safe(kind),`${safe(version)}.json`),JSON.stringify(value,null,2),{flag:'wx',mode:0o600});}
export async function freezeTrainingDataset(root:string,d:Dataset<string|string[]>,kind:'datasets'|'multilabel-datasets'='datasets'){
 if(d.checksum!==digest(d.examples))throw Error('Dataset checksum mismatch');
 const identities=(r:Dataset<string|string[]>['examples'][number])=>[`product:${r.businessId}:${r.productId}`,`design:${r.businessId}:${r.designId}`,`image:${r.imageHash}`,`asset:${r.businessId}:${r.assetId}`];
 const historical=new Map<string,string>();
 for(const folder of ['datasets','multilabel-datasets'])for(const file of await readdir(path.join(root,folder)).catch(()=>[])){
  if(!file.endsWith('.json'))continue;const prior=JSON.parse(await readFile(path.join(root,folder,file),'utf8')) as Dataset<string|string[]>;
  for(const r of prior.examples)for(const identity of identities(r)){const split=historical.get(identity);if(split&&split!==r.split)throw Error('Historical split conflict requires dataset quarantine');historical.set(identity,r.split);}
 }
 for(const r of d.examples)for(const identity of identities(r)){const split=historical.get(identity);if(split&&split!==r.split)throw Error('A previously reserved product/image would cross splits');}
 await freezeArtifact(root,kind,d.version,d);
}
export async function registerModel(root:string,m:Model,artifact:Buffer){if(digestArtifact(artifact)!==m.artifactChecksum||m.status!=='candidate')throw Error('Invalid model artifact');await freezeArtifact(root,'models',`${m.id}--${m.version}`,m);}
import {createHash} from 'node:crypto';
export const digestArtifact=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
export function promotionGate(m:Model){const a=m.metrics,b=m.baseline;return Boolean(m.leakageChecked&&m.commit&&m.datasetChecksum&&m.artifactChecksum&&Number.isFinite(m.threshold)&&m.threshold>=0&&m.threshold<=1&&a&&b&&a.n>=30&&a.n===b.n&&a.macroF1!=null&&b.macroF1!=null&&a.macroF1>b.macroF1&&a.precision!=null&&a.precision>=.9&&a.coverage>=b.coverage-.1&&a.contradictions<=b.contradictions&&a.unsupported<=b.unsupported&&a.inferenceFailures===0&&a.shopN>=20&&a.shopN===b.shopN&&a.shopF1!=null&&b.shopF1!=null&&a.shopF1>=b.shopF1&&a.inferenceMs<=100);}
export async function recordApproval(root:string,m:Model,actor:string,reason:string){if(!actor||!reason||!promotionGate(m))throw Error('Promotion requires held-out improvement, shop results, runtime and approval');await freezeArtifact(root,'approvals',`${m.id}--${m.version}`,{model:m.id,version:m.version,actor,reason,at:new Date().toISOString()});}
export async function deployment(root:string,id:string,version:string,previous:string|null,actor:string){
 const m=JSON.parse(await readFile(path.join(root,'models',`${safe(id)}--${safe(version)}.json`),'utf8')) as Model;
 const approval=JSON.parse(await readFile(path.join(root,'approvals',`${safe(id)}--${safe(version)}.json`),'utf8'));
 if(!promotionGate(m)||approval.version!==version||!actor)throw Error('Unapproved deployment');
 const retired=await access(path.join(root,'retired',`${safe(id)}--${safe(version)}.json`)).then(()=>true,()=>false);if(retired)throw Error('Retired model');
 const current=await currentDeployment(root,id);if((current?.current_model_version||null)!==previous)throw Error('Deployment changed; review current version');
 // Append-only deployment history makes rollback another explicit, auditable choice.
 await freezeArtifact(root,'deployments',`${id}--${Date.now()}`,{current_model_version:version,candidate_model_version:null,previous_model_version:previous,actor,at:new Date().toISOString(),reprocess:false});
}
export async function currentDeployment(root:string,id:string):Promise<{current_model_version:string;previous_model_version:string|null}|null>{
 const files=await readdir(path.join(root,'deployments')).catch(()=>[]);const latest=files.filter(f=>f.startsWith(`${safe(id)}--`)).sort().at(-1);return latest?JSON.parse(await readFile(path.join(root,'deployments',latest),'utf8')):null;
}
export async function retireModel(root:string,m:Model,actor:string,reason:string){if(!actor||!reason)throw Error('Retirement needs an actor and reason');await freezeArtifact(root,'retired',`${m.id}--${m.version}`,{actor,reason,at:new Date().toISOString()});}
