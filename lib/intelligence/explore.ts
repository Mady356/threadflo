/** Shared read-only Explore / Map contract. Counts use issued sales, matching recorded-v2.1 reports. */
export type Facet = 'category'|'colour'|'pattern'|'fabric';
export type Place = {id:string;name:string;level:'city'|'state'|'unknown';lat:number|null;lng:number|null};
export type Sold = {date:string;quantity:number;amount:number;place:Place;unit:string};
export type ExploreProduct = {id:string;masterId:string|null;name:string;code:string;photo:string|null;thumbnail?:string|null;price:number|null;attributes:Record<Facet,string[]>;sales:Sold[]};
export type ExploreFilter = {period:'last7'|'last30'|'last60'|'month'|'lastMonth';query:string;category:string;colour:string;pattern:string;fabric:string;geo:string;min:number|null;max:number|null;sort:'units'|'revenue'|'name';offset:number;item:string};
export type Bounds = {from:string;to:string;previousFrom:string;previousTo:string};
export type ProductResult = Omit<ExploreProduct,'sales'> & {units:number;unit:string;quantities:Record<string,number>;revenue:number;trend:number|null;locations:PlaceResult[]};
export type PlaceResult = Place & {units:number;quantities:Record<string,number>;revenue:number;products:Array<{id:string;name:string;photo:string|null;units:number;unit:string;revenue:number}>};
export type ExploreResult = {items:ProductResult[];total:number;hasMore:boolean;places:PlaceResult[];facets:Record<Facet,string[]>;bounds:Bounds;timezone:string;how:string;warnings:string[];salesCount:number;scope:string};
export const UNKNOWN:Place={id:'unknown',name:'Unknown location',level:'unknown',lat:null,lng:null};
export const normalized=(v:unknown)=>String(v??'').trim().normalize('NFKC').toLocaleLowerCase();
export function exploreFilter(q:URLSearchParams):ExploreFilter{
 const numeric=(key:string)=>{const raw=q.get(key);if(raw===null||raw==='')return null;const n=Number(raw);if(!Number.isFinite(n)||n<0)throw Error('Choose a valid price range.');return n;};
 const period=q.get('period')||'last30',sort=q.get('sort')||'units',offset=Number(q.get('offset')||0),min=numeric('min'),max=numeric('max');
 if(!['last7','last30','last60','month','lastMonth'].includes(period)||!['units','revenue','name'].includes(sort)||!Number.isInteger(offset)||offset<0||offset>20000||min!==null&&max!==null&&min>max)throw Error('Check the period, price range or page.');
 return {period:period as ExploreFilter['period'],sort:sort as ExploreFilter['sort'],offset,min,max,query:(q.get('q')||'').trim().slice(0,160),category:(q.get('category')||'').slice(0,160),colour:(q.get('colour')||'').slice(0,160),pattern:(q.get('pattern')||'').slice(0,160),fabric:(q.get('fabric')||'').slice(0,160),geo:(q.get('geo')||'').slice(0,100),item:(q.get('item')||'').slice(0,100)};
}
function placeRows(products:ExploreProduct[],from:string,to:string,geo=''):PlaceResult[]{
 const places=new Map<string,PlaceResult>();
 for(const p of products)for(const s of p.sales){if(s.date<from||s.date>to||geo&&s.place.id!==geo)continue;const row=places.get(s.place.id)||{...s.place,units:0,quantities:{},revenue:0,products:[]};row.units+=s.quantity;row.quantities[s.unit]=(row.quantities[s.unit]||0)+s.quantity;row.revenue+=s.amount;let item=row.products.find(v=>v.id===p.id&&v.unit===s.unit);if(!item){item={id:p.id,name:p.name,photo:p.photo,units:0,unit:s.unit,revenue:0};row.products.push(item);}item.units+=s.quantity;item.revenue+=s.amount;places.set(row.id,row);}
 return [...places.values()].map(p=>({...p,revenue:Math.round(p.revenue*100)/100,products:p.products.sort((a,b)=>b.units-a.units||a.name.localeCompare(b.name))})).sort((a,b)=>b.units-a.units||a.name.localeCompare(b.name));
}
export function exploreResults(products:ExploreProduct[],filter:ExploreFilter,bounds:Bounds):Pick<ExploreResult,'items'|'total'|'hasMore'|'places'|'facets'>{
 const facets=Object.fromEntries((['category','colour','pattern','fabric'] as Facet[]).map(k=>[k,[...new Set(products.flatMap(p=>p.attributes[k]))].filter(Boolean).sort((a,b)=>a.localeCompare(b))])) as Record<Facet,string[]>;
 const matching=products.filter(p=>{
  if(filter.query&&!normalized([p.name,p.code,...Object.values(p.attributes).flat()].join(' ')).includes(normalized(filter.query)))return false;
  if((['category','colour','pattern','fabric'] as Facet[]).some(k=>filter[k]&&!p.attributes[k].some(v=>normalized(v)===normalized(filter[k]))))return false;
  if(filter.min!==null&&(p.price===null||p.price<filter.min)||filter.max!==null&&(p.price===null||p.price>filter.max))return false;
  return !filter.geo||p.sales.some(s=>s.place.id===filter.geo&&s.date>=bounds.from&&s.date<=bounds.to);
 });
 const results=matching.map(p=>{
  const current=p.sales.filter(s=>s.date>=bounds.from&&s.date<=bounds.to&&(!filter.geo||s.place.id===filter.geo)),previous=p.sales.filter(s=>s.date>=bounds.previousFrom&&s.date<=bounds.previousTo&&(!filter.geo||s.place.id===filter.geo));
  const units=current.reduce((n,s)=>n+s.quantity,0),before=previous.reduce((n,s)=>n+s.quantity,0),unitNames=[...new Set(current.map(s=>s.unit))];
  const quantities:Record<string,number>={};for(const s of current)quantities[s.unit]=(quantities[s.unit]||0)+s.quantity;const sameUnit=unitNames.length===1&&previous.every(s=>s.unit===unitNames[0]);const {sales:_,...item}=p;
  return {...item,units,quantities,unit:unitNames.length===1?unitNames[0]:unitNames.length?'mixed units':'pcs',revenue:Math.round(current.reduce((n,s)=>n+s.amount,0)*100)/100,trend:before>0&&sameUnit?Math.round((units-before)/before*100):null,locations:placeRows([p],bounds.from,bounds.to,filter.geo)};
 });
 results.sort((a,b)=>filter.sort==='name'?a.name.localeCompare(b.name):filter.sort==='revenue'?b.revenue-a.revenue||a.name.localeCompare(b.name):b.units-a.units||a.name.localeCompare(b.name));
 const selected=filter.item?results.filter(p=>p.id===filter.item):results.slice(filter.offset,filter.offset+24);
 return {items:selected,total:results.length,hasMore:!filter.item&&filter.offset+24<results.length,places:placeRows(matching,bounds.from,bounds.to,filter.geo),facets};
}
