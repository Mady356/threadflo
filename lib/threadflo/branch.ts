import type { Store } from './data';
export function locationName(s:Store,id:unknown){const l=s.locations.find(l=>l.id===id);return l?`${s.companyEntities.find(e=>e.id===l.company_entity_id)?.name||s.businessGroup.name} · ${l.name}`:'Choose location';}
export function branchName(s:Store){return s.companyEntities.find(e=>e.id===s.activeEntityId)?.name||s.businessGroup.name;}
