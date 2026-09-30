export type SelectedDetail={attribute:string;value:unknown;availability:string;basis:string;evidenceIds:string[]};
export type CatalogueProfile={productId:string;profileId:string;selected:SelectedDetail[]};
export function selectedSearchText(profile?:CatalogueProfile){return profile?.selected.filter(s=>s.availability==='value').map(s=>`${s.attribute} ${JSON.stringify(s.value)} ${s.basis}`).join(' ').replaceAll('_',' ')||'';}
