import {createHash} from 'node:crypto';
import vocabulary from '@/lib/smart-capture/contracts/clothing-vocabulary.v1.json';
import {visualLabelEligible} from '@/lib/visual-decomposition/training-evidence';
import type {VisualLabel} from '@/lib/visual-decomposition/surface-contract';

export const SPLIT_VERSION='design-sha256-v1';
export const SPLIT_SEED='threadflo-garment-1';
export const GATES:Record<string,number>={category:500,'neckline.shape':300,'collar.type':300,'sleeve.length':300,'sleeve.style':300,'pattern.family':500,'work.appearance':500};
export const MULTI_LABEL_ATTRIBUTES = ['pattern.family','motif.family','motif.layout','work.appearance'] as const;
const multiAttributes: ReadonlySet<string> = new Set([...MULTI_LABEL_ATTRIBUTES,'colour.secondary']);
export type Split='train'|'validation'|'holdout';
export type Label<Value extends string | string[] = string>={
 visualLabel?:VisualLabel; validVisualRegionIds?:string[];
 id:string; businessId:string; productId:string; designId:string; assetId:string; imageHash:string;
 componentId:string; regionId:string|null; category:string; attribute:string; value:Value;
 reviewed:boolean; reviewer:string|null; reviewedAt:string|null; decision:'accepted'|'corrected'|'declared';
 evidenceType:string; revision:number; modelId:string|null; modelVersion:string|null;
 consent:'business_improvement'|'withheld'; consentRevision:string|null;
 accessible:boolean; relationshipValid:boolean; deleted:boolean; synthetic:boolean;
 conditions:string[]; embedding:number[]|null; embeddingVersion:string|null;
 publicSource?:{name:string;source:string;url:string|null;license:string;imageLicense:string;allowedUse:string;attribution:string;status:'commercial_safe'|'research_only'|'permission_pending';originalLabel:string;mapping:'mapped'|'ambiguous'|'unsupported';importedAt:string};
};
export type Example<Value extends string | string[] = string>=Label<Value>&{split:Split;group:string};
export type Dataset<Value extends string | string[] = string>={version:string;createdAt:string;splitVersion:string;seed:string;checksum:string;purpose:'production'|'research';examples:Example<Value>[];excluded:Record<string,number>;counts:{products:number;images:number;labels:Record<string,number>;splits:Record<Split,number>}};
export function digest(value:unknown){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
export function canonical(attribute:string,value:string):string|null{
 const v=value.trim().toLowerCase().replaceAll(' ','_');
 if(['unknown','not_visible'].includes(v))return v;
 if(attribute==='category')return (vocabulary.component_categories as string[]).includes(v)?v:null;
 const def=vocabulary.attributes.find(a=>a.key===attribute);
 return def&&'values'in def&&(def.values as string[]).includes(v)?v:null;
}
export function applicable(attribute:string,category:string){
 return attribute==='category'||Boolean(vocabulary.attributes.find(a=>a.key===attribute)?.categories.includes(category));
}
/** Stable design groups, plus image-hash connected components, prevent duplicate-photo leakage. */
export function buildDataset(labels:Label[],version:string,purpose?:Dataset['purpose']):Dataset;
export function buildDataset(labels:Label<string[]>[],version:string,purpose:Dataset['purpose'],task:'multi_label'):Dataset<string[]>;
export function buildDataset(labels:Label<string|string[]>[],version:string,purpose:Dataset['purpose']='production',task:'single_label'|'multi_label'='single_label'):Dataset<string|string[]> {
 if(!/^[a-zA-Z0-9._-]{1,100}$/.test(version))throw Error('Invalid dataset version');
 const excluded:Record<string,number>={};const reject=(reason:string)=>{excluded[reason]=(excluded[reason]||0)+1;};
 const eligible:Label<string|string[]>[]=[];
 const isMulti=task==='multi_label';
 for(const row of labels){
  let reason='';
  const values = Array.isArray(row.value) ? row.value : [row.value];
  const normalized = values.map(value=>typeof value==='string'?canonical(row.attribute,value):null);
  if(!row.reviewed||!row.reviewer||!row.reviewedAt)reason='unreviewed';
  else if(!visualLabelEligible(row.visualLabel,row.assetId,row.validVisualRegionIds||[]))reason='not_visually_grounded';
  else if(row.visualLabel?.attribute!==row.attribute||JSON.stringify(row.visualLabel.labelValue)!==JSON.stringify(row.value))reason='label_evidence_mismatch';
  else if(row.synthetic)reason='synthetic';
  else if(!row.businessId||!row.productId||!row.designId||!row.assetId||!row.imageHash||!row.relationshipValid)reason='ambiguous_identity';
  else if(row.deleted||!row.accessible)reason='invalid_source';
  else if(row.publicSource?(row.publicSource.mapping!=='mapped'||!row.publicSource.license||!row.publicSource.imageLicense||!row.publicSource.allowedUse||row.publicSource.status==='permission_pending'||(purpose==='production'&&row.publicSource.status!=='commercial_safe')):row.consent!=='business_improvement'||!row.consentRevision)reason='data_use';
  else if(multiAttributes.has(row.attribute)!==isMulti||Array.isArray(row.value)!==isMulti)reason='wrong_label_task';
  else if(!isMulti&&!Object.hasOwn(GATES,row.attribute)&&row.attribute!=='colour.primary')reason='unsupported_attribute';
  else if(!normalized.length||normalized.some(v=>!v||(isMulti&&['unknown','not_visible'].includes(v)))||!applicable(row.attribute,row.category))reason='unsupported_label';
  if(reason){reject(reason);continue;}
  eligible.push({...row,value:isMulti?[...new Set(normalized as string[])].sort():normalized[0]!});
 }
 const identity=(r:Label<string|string[]>)=>JSON.stringify([r.businessId,r.productId,r.componentId,r.regionId,r.attribute,
   ...(task==='multi_label'?[r.assetId,r.visualLabel?.visualEvidenceRegionId]:[])]);
 const values=new Map<string,Set<string>>();for(const r of eligible){const s=values.get(identity(r))||new Set<string>();s.add(JSON.stringify(r.value));values.set(identity(r),s);}
 const rows=eligible.filter(r=>{if(values.get(identity(r))!.size>1){reject('conflict');return false;}return true;});
 const seen=new Set<string>();const examples:Example<string|string[]>[]=[];
 for(const r of rows.sort((a,b)=>a.id.localeCompare(b.id))){
  const key=JSON.stringify([identity(r),r.assetId]);if(seen.has(key)){reject('duplicate_label');continue;}seen.add(key);
  examples.push({...r,group:'',split:'train'});
 }
 const dataset={version,createdAt:new Date().toISOString(),splitVersion:SPLIT_VERSION,seed:SPLIT_SEED,purpose,examples,excluded,counts:{products:0,images:0,labels:{},splits:{train:0,validation:0,holdout:0}},checksum:''};
 assignDesignSplits(dataset);
 return dataset;
}

/** A duplicate can bridge two designs even when it was labelled for different tasks. */
export function assignDesignSplits(...datasets:Dataset<string|string[]>[]){
 const rows=datasets.flatMap(dataset=>dataset.examples);
 const parent=new Map<string,string>();
 const find=(x:string):string=>{const p=parent.get(x);if(!p){parent.set(x,x);return x;}if(p===x)return x;const root=find(p);parent.set(x,root);return root;};
 const join=(a:string,b:string)=>{a=find(a);b=find(b);if(a!==b)parent.set(a<b?b:a,a<b?a:b);};
 const design=(r:Label<string|string[]>)=>`${r.businessId}:${r.designId}`;
 const hashes=new Map<string,string>();const products=new Map<string,string>();
 for(const r of rows){const d=design(r);find(d);const p=`${r.businessId}:${r.productId}`;if(products.has(p))join(d,products.get(p)!);products.set(p,d);if(hashes.has(r.imageHash))join(d,hashes.get(r.imageHash)!);hashes.set(r.imageHash,d);}
 for(const r of rows){
  r.group=find(design(r));
  const bucket=parseInt(digest([SPLIT_VERSION,SPLIT_SEED,r.group]).slice(0,8),16)%100;
  r.split=bucket<70?'train':bucket<85?'validation':'holdout';
 }
 for(const dataset of datasets){
  const examples=dataset.examples;
  const counts={products:new Set(examples.map(r=>`${r.businessId}:${r.productId}`)).size,images:new Set(examples.map(r=>`${r.businessId}:${r.assetId}`)).size,labels:{} as Record<string,number>,splits:{train:0,validation:0,holdout:0}};
  for(const r of examples){counts.labels[r.attribute]=(counts.labels[r.attribute]||0)+1;counts.splits[r.split]++;}
  dataset.counts=counts;dataset.checksum=digest(examples);
 }
}

export const SINGLE_LABEL_ATTRIBUTES=Object.keys(GATES).filter(attribute=>!multiAttributes.has(attribute));
export function hasDinoFeature(row:Label<string|string[]>){
 return row.embedding?.length===384&&row.embedding.every(Number.isFinite)&&Math.hypot(...row.embedding)>0&&row.embeddingVersion==='threadflo.dinov2-vits14-384@1.0.0';
}
export function trainingGate(dataset:Dataset,attribute:string){
 const rows=dataset.examples.filter(r=>r.attribute===attribute&&hasDinoFeature(r));
 const positive=rows.filter(r=>!['unknown','not_visible'].includes(r.value));
 const unique=new Set(positive.map(r=>`${r.businessId}:${r.productId}`)).size;
 const classes=Array.from(new Set(positive.map(r=>r.value)));
 const enough=SINGLE_LABEL_ATTRIBUTES.includes(attribute)&&unique>=(GATES[attribute]||Infinity)&&classes.length>=2&&classes.every(c=>['train','validation','holdout'].every(s=>new Set(positive.filter(r=>r.value===c&&r.split===s).map(r=>r.group)).size>=5));
 return {attribute,labeled:rows.length,products:unique,minimum:GATES[attribute]||null,classes,ready:enough,reason:multiAttributes.has(attribute)?'Requires a dedicated multi-label region dataset and protocol.':enough?'Verified data gates passed.':'Insufficient verified training data.'};
}
