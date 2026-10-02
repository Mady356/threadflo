export type SelectedDetail={attribute:string;value:unknown;availability:string;basis:string;evidenceIds:string[]};
export type CatalogueProfile={productId:string;profileId:string;selected:SelectedDetail[]};
export function selectedSearchText(profile?:CatalogueProfile){return profile?.selected.filter(s=>s.availability==='value').map(s=>`${s.attribute} ${JSON.stringify(s.value)} ${s.basis}`).join(' ').replaceAll('_',' ')||'';}
export function selectedSummary(profile?:CatalogueProfile){return profile?.selected.filter(s=>s.availability==='value'&&['colour.primary','colour.shade_label','pattern.family','motif.family'].includes(s.attribute)).map(s=>Array.isArray(s.value)?s.value.join(', '):String(s.value)).join(' · ').replaceAll('_',' ')||'';}
