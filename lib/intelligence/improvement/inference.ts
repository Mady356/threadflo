import {readFile,access} from 'node:fs/promises';
import path from 'node:path';
import {digestArtifact,promotionGate,currentDeployment,type Model} from './registry';
import {canonical} from './dataset';
import type {SpecialistProposal} from './ensemble';
type Linear={classes:string[];weights:number[][];bias:number[]};
export type Artifact={classifier:Model['classifier'];classes:string[];mean:number[];scale:number[];weights:number[][]|number[][][];bias:number[]|number[][];calibration:Linear;threshold:number};
const dot=(x:number[],w:number[])=>x.reduce((n,v,i)=>n+v*w[i],0);
const sigmoid=(x:number)=>1/(1+Math.exp(-x));
function probabilities(logits:number[]){if(logits.length===1){const p=sigmoid(logits[0]);return [1-p,p];}const hi=Math.max(...logits),exp=logits.map(x=>Math.exp(x-hi)),sum=exp.reduce((a,b)=>a+b,0);return exp.map(v=>v/sum);}
/** Portable JSON coefficients, not executable pickle files. */
export function inferArtifact(a:Artifact,vector:number[]){
 if(vector.length!==384||a.mean.length!==384||a.scale.length!==384||vector.some(v=>!Number.isFinite(v)))throw Error('Invalid embedding');
 let x=vector.map((v,i)=>(v-a.mean[i])/a.scale[i]);
 if(a.classifier==='small-mlp'){
  const weights=a.weights as number[][][],bias=a.bias as number[][];
  if(weights.length!==2||weights[0].length!==384||weights[0][0].length>64)throw Error('Unexpected MLP architecture');
  weights.forEach((layer,i)=>{x=bias[i].map((b,j)=>b+dot(x,layer.map(row=>row[j])));if(i===0)x=x.map(v=>Math.max(v,0));});
  x=probabilities(x).map(v=>Math.log(Math.max(v,1e-8)));
 }else{x=(a.weights as number[][]).map((w,i)=>dot(x,w)+(a.bias as number[])[i]);}
 const p=probabilities(a.calibration.weights.map((w,i)=>dot(x,w)+a.calibration.bias[i]));
 if(p.some(v=>!Number.isFinite(v)))throw Error('Invalid classifier output');
 const index=p.indexOf(Math.max(...p));return {value:p[index]>=a.threshold?a.calibration.classes[index]:'unknown',confidence:p[index],probabilities:p};
}
export async function approvedInference(pin:{id:string;version:string},vector:number[],context:{asset:string;component:string;region:string|null},expectedAttribute?:string):Promise<SpecialistProposal>{
 if(!/^[\w.-]+$/.test(pin.id)||!/^[\w.-]+$/.test(pin.version))throw Error('Invalid specialist pin');
 const root=path.join(process.cwd(),'.data/model-improvement');const key=`${pin.id}--${pin.version}`;
 const current=await currentDeployment(root,pin.id);
 if(current?.current_model_version!==pin.version||await access(path.join(root,'retired',`${key}.json`)).then(()=>true,()=>false))throw Error('Specialist pin is not active');
 const [meta,approval,bytes]=await Promise.all([readFile(path.join(root,'models',`${key}.json`),'utf8'),readFile(path.join(root,'approvals',`${key}.json`),'utf8'),readFile(path.join(root,'artifacts',`${key}.json`))]);
 const m=JSON.parse(meta) as Model;
 if((expectedAttribute&&m.attribute!==expectedAttribute)||m.id!==pin.id||m.version!==pin.version||JSON.parse(approval).version!==m.version||!promotionGate(m)||digestArtifact(bytes)!==m.artifactChecksum||bytes.length>2000000)throw Error('Unapproved or invalid specialist');
 const a=JSON.parse(bytes.toString()) as Artifact;if(a.threshold!==m.threshold)throw Error('Threshold mismatch');
 const result=inferArtifact(a,vector);
 if(!canonical(m.attribute,result.value))throw Error('Noncanonical classifier output');
 return {...result,threshold:m.threshold,modelId:m.id,modelVersion:m.version,datasetVersion:m.datasetVersion,classifier:m.classifier,calibrationVersion:m.calibrationVersion,sourceAsset:context.asset,component:context.component,region:context.region,at:new Date().toISOString()};
}
