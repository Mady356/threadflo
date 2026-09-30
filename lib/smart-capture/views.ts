import type {ClothingProfile} from './generated/clothing-profile';
/** A new view of the same role replaces its selection, not its evidence history. */
export function currentViews(profile:ClothingProfile){const latest=new Map<string,string>();for(const a of profile.assets)for(const role of a.roles)latest.set(`${a.component_ids.join(',')}:${role}`,a.asset_id);const ids=new Set(latest.values());return profile.assets.filter(a=>ids.has(a.asset_id));}
export function sameIds(a:string[],b:string[]){return a.length===b.length&&a.every((id,i)=>id===b[i]);}
/** JSONB may reorder object keys. Arrays retain their semantic order. */
export function stableJSON(value:unknown):string{if(Array.isArray(value))return '['+value.map(stableJSON).join(',')+']';if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>JSON.stringify(key)+':'+stableJSON(v)).join(',')+'}';return JSON.stringify(value)??'null';}
