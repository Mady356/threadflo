import type {ClothingProfile} from './generated/clothing-profile';
/** A new view of the same role replaces its selection, not its evidence history. */
export function currentViews(profile:ClothingProfile){if(profile.photo_selection){const byId=new Map(profile.assets.map(a=>[a.asset_id,a]));return profile.photo_selection.active_ids.map(id=>byId.get(id)).filter((a):a is ClothingProfile['assets'][number]=>Boolean(a));}const latest=new Map<string,string>();for(const a of profile.assets)for(const role of a.roles)latest.set(`${a.component_ids.join(',')}:${role}`,a.asset_id);const ids=new Set(latest.values());return profile.assets.filter(a=>ids.has(a.asset_id));}
export function mainPhoto(profile:ClothingProfile){const views=currentViews(profile).filter(a=>a.kind==='image');return views.find(a=>a.asset_id===profile.photo_selection?.main_id)||views.find(a=>a.roles.some(r=>r==='front'||r==='overview'))||views[0];}
/** Analysis is a bounded input snapshot, not the gallery. All photos remain
 * available; each new upload is analysed with up to seven recent context views. */
export function analysisViews(profile:ClothingProfile){return currentViews(profile).filter(a=>a.kind==='image').slice(-8);}
/** Exact identity, not role: adding never retires another view. */
export function selectPhoto(profile:ClothingProfile,assetId:string,replaceId?:string,makeMain=false){
 const prior=profile.photo_selection?profile:{...profile,assets:profile.assets.filter(a=>a.asset_id!==assetId)};
 const next=structuredClone(profile),ids=currentViews(prior).filter(a=>a.kind==='image').map(a=>a.asset_id),previous=mainPhoto(prior)?.asset_id;
 if(!next.assets.some(a=>a.asset_id===assetId&&a.kind==='image'))throw Error('Photo not in this profile.');
 if(replaceId&&!ids.includes(replaceId))throw Error('Selected photo changed. Reopen it before replacing.');
 const active=ids.filter(id=>id!==replaceId);if(!active.includes(assetId))active.push(assetId);
 next.photo_selection={active_ids:active,main_id:makeMain||!previous||previous===replaceId?assetId:previous};return next;
}
export function sameIds(a:string[],b:string[]){return a.length===b.length&&a.every((id,i)=>id===b[i]);}
/** JSONB may reorder object keys. Arrays retain their semantic order. */
export function stableJSON(value:unknown):string{if(Array.isArray(value))return '['+value.map(stableJSON).join(',')+']';if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>JSON.stringify(key)+':'+stableJSON(v)).join(',')+'}';return JSON.stringify(value)??'null';}
