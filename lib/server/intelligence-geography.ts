import gazetteer from '@/lib/intelligence/india-places.json';
import {normalized,UNKNOWN,type Place} from '@/lib/intelligence/explore';
type GeoRow=(typeof gazetteer.places)[number];
const index=new Map<string,GeoRow[]>(),statesByCode=new Map(gazetteer.places.filter(p=>p.level==='state').map(p=>[p.state,p]));
for(const row of gazetteer.places)for(const name of row.aliases){const key=normalized(name);const list=index.get(key)||[];if(!list.some(r=>r.id===row.id))list.push(row);index.set(key,list);}
/** Match only recorded city/state labels. Never geocode addresses or use a shop/precise customer coordinate. */
export function salesPlace(customer:{location?:unknown;metadata?:Record<string,unknown>}|undefined):Place{
 if(!customer)return UNKNOWN;
 const m=customer.metadata||{},address=m.address&&typeof m.address==='object'?m.address as Record<string,unknown>:{},country=normalized(m.country||address.country);
 if(country&&!['in','india','भारत'].includes(country))return UNKNOWN;
 const city=String(m.city||address.city||'').trim(),state=String(m.state||address.state||'').trim();
 let wanted=city||state,recordedState=state;
 if(!wanted){const parts=String(customer.location||'').split(',').map(v=>v.trim()).filter(Boolean);if(parts.length>2)return UNKNOWN;wanted=parts[0]||'';recordedState=parts[1]||'';}
 if(!wanted)return UNKNOWN;
 let rows=index.get(normalized(wanted))||[];
 if(city)rows=rows.filter(r=>r.level==='city');else if(state)rows=rows.filter(r=>r.level==='state');
 if(recordedState&&normalized(recordedState)!==normalized(wanted)){const states=(index.get(normalized(recordedState))||[]).filter(r=>r.level==='state');if(states.length!==1)return UNKNOWN;rows=rows.filter(r=>r.state===states[0].state);}
 if(!city&&rows.length>1&&new Set(rows.map(r=>r.state)).size===1){const states=rows.filter(r=>r.level==='state');if(states.length===1)rows=states;}
 if(rows.length!==1)return UNKNOWN;
 const r=rows[0],parent=statesByCode.get(r.state);
 return {id:`geonames:${r.id}`,name:r.level==='city'&&parent?`${r.name}, ${parent.name}`:r.name,level:r.level as 'city'|'state',lat:r.lat,lng:r.lng};
}
