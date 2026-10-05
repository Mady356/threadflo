import {readFileSync} from 'node:fs';
import {freezeArtifact} from '../lib/intelligence/improvement/registry';
import {type Dataset,digest} from '../lib/intelligence/improvement/dataset';

async function main(){
 const file=process.argv[2];if(!file)throw Error('Usage: prepare-qwen-lora.ts DATASET.json');
 const d=JSON.parse(readFileSync(file,'utf8')) as Dataset;
 if(d.checksum!==digest(d.examples)||d.purpose!=='production')throw Error('Invalid dataset');
 const groups=new Map<string,typeof d.examples>();
 // Do not collapse regional labels into whole-photo targets. Crop/region materialization is a separate prerequisite.
 for(const r of d.examples){if(r.regionId!==null)continue;const key=[r.businessId,r.assetId,r.componentId,r.split].join(':');const rows=groups.get(key)||[];rows.push(r);groups.set(key,rows);}
 const examples=Array.from(groups.values()).map(rows=>({split:rows[0].split,assetId:rows[0].assetId,businessId:rows[0].businessId,group:rows[0].group,messages:[{role:'user',content:[{type:'image',assetId:rows[0].assetId},{type:'text',text:'Identify only the visible Threadflo product attributes. Return structured JSON; use null when unknown or not visible. Do not infer material composition or package inclusion.'}]},{role:'assistant',content:JSON.stringify({...Object.fromEntries(rows.map(r=>[r.attribute,['unknown','not_visible'].includes(r.value)?null:r.value])),material:null})}]}));
 const products=new Set(d.examples.map(r=>`${r.businessId}:${r.productId}`)).size;
 const unknown=d.examples.filter(r=>['unknown','not_visible'].includes(r.value)).length;
 const shop=d.examples.filter(r=>r.conditions.includes('store_background')).length;
 const dataGate=products>=2000&&unknown>=100&&shop>=200&&['train','validation','holdout'].every(s=>examples.filter(r=>r.split===s).length>=100);
 await freezeArtifact('.data/model-improvement','lora-preparation',d.version,{datasetVersion:d.version,datasetChecksum:d.checksum,dataGate,readyToTrain:false,reason:dataGate?'Data minimum passed; licensed image materialization, specialist comparison and explicit training approval still required.':'Insufficient verified training data.',examples,recipe:{baseModel:'Qwen/Qwen2-VL-2B-Instruct',method:'LoRA',rank:8,alpha:16,dropout:.05,freezeVisionEncoder:true,structuredOutputOnly:true,epochs:2,autoLaunch:false}});
 console.log(JSON.stringify({products,unknown,shop,dataGate,readyToTrain:false,trainingLaunched:false}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
