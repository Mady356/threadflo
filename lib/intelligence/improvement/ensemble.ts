import {canonical,applicable} from './dataset';
export type SpecialistProposal={value:string;confidence:number;threshold:number;modelId:string;modelVersion:string;datasetVersion:string;classifier:string;calibrationVersion:string;sourceAsset:string;component:string;region:string|null;at:string};
/** Offline/shadow by default. This pure policy never writes a product fact. */
export function chooseSuggestion(input:{attribute:string;category:string;human?:string|null;qwen:string|null;specialist?:SpecialistProposal|null}){
 if(input.human!==undefined)return {value:input.human,source:'human',competing:[] as string[]};
 if(!applicable(input.attribute,input.category))return {value:'unknown',source:'abstained',competing:[]};
 const q=input.qwen?canonical(input.attribute,input.qwen):null;
 const s=input.specialist;
 const v=s&&Number.isFinite(s.confidence)&&s.confidence>=s.threshold&&s.threshold>=0&&s.threshold<=1?canonical(input.attribute,s.value):null;
 const known=(x:string|null)=>x&&!['unknown','not_visible'].includes(x);
 if(known(v)&&known(q)&&v!==q)return {value:'unknown',source:'disagreement',competing:[v!,q!]};
 if(known(v))return {value:v,source:'specialist',competing:[],provenance:s};
 return {value:q||'unknown',source:known(q)?'qwen':'abstained',competing:[]};
}
export async function optionalSpecialist(run:()=>Promise<SpecialistProposal>,timeoutMs=100):Promise<SpecialistProposal|null>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([run(),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs);})]);}catch{return null;}finally{if(timer)clearTimeout(timer);}
}
