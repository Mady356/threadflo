import {canonical,type Label} from './dataset';
/** An import manifest is supplied by a curator, never scraped or inferred from a URL. */
export function normalizePublicLabel(attribute:string,original:string){
 const aliases:Record<string,[string,string]>={'mandarin collar':['collar.type','mandarin'],'band collar':['collar.type','mandarin'],'full sleeve':['sleeve.length','long'],'repeated motif':['motif.layout','regular_repeat']};
 const alias=aliases[original.trim().toLowerCase()];
 if(alias&&alias[0]!==attribute)return {original,attribute,value:null,status:'ambiguous' as const,reason:`Use ${alias[0]}; do not conflate collar, neckline or motif with pattern.`};
 const value=canonical(attribute,alias?.[1]||original);
 return {original,attribute,value,status:value?'mapped' as const:'unsupported' as const,reason:value?'Canonical vocabulary match':'Curator review required'};
}
export function validatePublicImport(rows:Label[]){
 return rows.map(row=>{const s=row.publicSource;if(!s||!s.name||!s.source||!s.license||!s.imageLicense||!s.allowedUse||!s.importedAt||!['commercial_safe','research_only','permission_pending'].includes(s.status))throw Error('Incomplete public license manifest');
  if(!row.businessId.startsWith('public:'))throw Error('Public images must not use a customer namespace');
  const mapping=normalizePublicLabel(row.attribute,s.originalLabel);
  if(mapping.status==='mapped'&&row.value!==mapping.value)throw Error('Public label mapping requires an explicit canonical decision');
  return {...row,value:mapping.value||'unknown',publicSource:{...s,mapping:mapping.status}};
 });
}
