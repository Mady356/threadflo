import { branchTimezone } from "@/lib/threadflo/business-calendar";
import {AuthError} from './auth';
import {canAccessFunction} from '@/lib/function-access';
import type {OperationalActor} from './operational/authz';
import {intelligenceDB} from './intelligence-database';
import {scope,checked} from './intelligence-workspace';
import {allRows} from './intelligence-reports';
import {resolvePeriod,reportDefinition,cents} from '@/lib/intelligence/reports';
import {exploreResults,type ExploreFilter,type ExploreProduct,type ExploreResult,type Facet} from '@/lib/intelligence/explore';
import {salesPlace} from './intelligence-geography';
import {resolveProductKnowledge} from '@/lib/passport/resolved';
import {validateProfile} from '@/lib/smart-capture/validation';
type Row=Record<string,any>;
function grouped(rows:Row[],key:string){const result=new Map<string,Row[]>();for(const row of rows){const k=String(row[key]);const list=result.get(k)||[];list.push(row);result.set(k,list);}return result;}
async function chunked(table:string,columns:string,key:string,ids:string[],scopeKey:string,scopeValue:string){const db=intelligenceDB(),out:Row[]=[];for(let i=0;i<ids.length;i+=200){const rows=checked(await db.from(table).select(columns).eq(scopeKey,scopeValue).in(key,ids.slice(i,i+200)).limit(1000));if(rows.length===1000)throw new AuthError('Too many related product records. Narrow the store scope.',422);out.push(...rows);}return out;}
export async function exploreShop(actor:OperationalActor,entity:string,filter:ExploreFilter,now=new Date()):Promise<ExploreResult>{
 await Promise.all([scope(actor,entity,'sales'),scope(actor,entity,'inventory')]);
 if(!canAccessFunction(actor.role,'view_product_passport'))throw new AuthError('Product catalogue viewing is not available for your role.',403);
 const db=intelligenceDB();
 const catalogueGrants=checked(await db.from('entity_access').select('permissions').eq('user_id',actor.userId).eq('company_entity_id',entity));
 if(catalogueGrants.some(g=>g.permissions?.view_product_passport===false))throw new AuthError('Product catalogue viewing is restricted in this store.',403);
 const branch=checked(await db.from('company_entities').select('id,reporting_timezone').eq('id',entity).eq('business_group_id',actor.businessGroupId).maybeSingle());
 if(!branch)throw new AuthError('Store is unavailable.',403);
 const timezone=branchTimezone(branch),bounds=resolvePeriod(reportDefinition({kind:'sales',period:filter.period,compare:true}),now,timezone),warnings:string[]=[];
 if(!branch.reporting_timezone)warnings.push('Reporting timezone is not configured; date bounds use India time (Asia/Kolkata).');
 const source=await db.rpc('intelligence_report_source',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_family:'sales',p_from:bounds.previousFrom,p_to:bounds.to});
 if(source.error)throw new AuthError('Sales could not be read completely. Retry or choose a shorter period.',503);
 const {sales,lines}=source.data as {sales:Row[];lines:Row[]};
 const [allProducts,stock]=await Promise.all([
  allRows(()=>db.from('products').select('*').eq('business_group_id',actor.businessGroupId).order('id')),
  allRows(()=>db.from('inventory_units').select('product_id,selling_price,status').eq('company_entity_id',entity).order('id')),
 ]);
 if(allProducts.length>10000)throw new AuthError('This catalogue exceeds the safe exploration limit. No incomplete ranking was returned.',422);
 const lineIds=new Set(lines.map(l=>l.product_id)),stockIds=new Set(stock.filter(s=>['in_stock','reserved'].includes(s.status)).map(s=>s.product_id)),products=allProducts.filter(p=>lineIds.has(p.id)||stockIds.has(p.id)||p.current_entity_id===entity);
 const ids=products.map(p=>p.id),masterIds=[...new Set(products.map(p=>p.item_master_id).filter(Boolean))] as string[],customerIds=[...new Set(sales.map(s=>s.customer_id).filter(Boolean))] as string[];
 const [masters,links,profiles,customers]=await Promise.all([
  chunked('item_masters','*','id',masterIds,'business_group_id',actor.businessGroupId),
  chunked('media_links','media_id,linked_entity_id','linked_entity_id',ids,'linked_entity_type','product'),
  chunked('clothing_profiles','target_id,document,entity_id,target_type','target_id',ids,'business_id',actor.businessId),
  chunked('customers','id,location,metadata','id',customerIds,'business_group_id',actor.businessGroupId),
 ]);
 const media=await chunked('media_assets','id,media_type,purpose,storage_url,thumbnail_url','id',[...new Set(links.map(l=>l.media_id))],'business_group_id',actor.businessGroupId);
 const stockByProduct=grouped(stock,'product_id'),profilesByProduct=grouped(profiles,'target_id'),linksByProduct=grouped(links,'linked_entity_id'),assetsById=new Map(media.map(m=>[m.id,m]));
 const byMaster=new Map(masters.map(m=>[m.id,m])),byCustomer=new Map(customers.map(c=>[c.id,c])),byProduct=new Map<string,ExploreProduct>(),byVisit=new Map<string,Row[]>();
 for(const line of lines){const group=byVisit.get(line.visit_id)||[];group.push(line);byVisit.set(line.visit_id,group);}
 const text=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim():'';
 for(const p of products){const m=byMaster.get(p.item_master_id),attributes:Record<Facet,string[]>={category:[text(m?.category)||text(p.category)].filter(Boolean),colour:[text(m?.colour)||text(p.metadata?.colour)].filter(Boolean),pattern:[text(m?.print_design_type)||text(p.metadata?.print_design_type)].filter(Boolean),fabric:[text(m?.fabric)||text(p.metadata?.fabric)].filter(Boolean)};
  const scoped=(profilesByProduct.get(p.id)||[]).filter(row=>row.entity_id===entity&&row.target_type==='product'&&['design','variant'].includes(row.document?.subject?.scope));
  if(scoped.length===1)try{const knowledge=resolveProductKnowledge(validateProfile(scoped[0].document));for(const f of knowledge.fields){if(!f.selected||f.selected.availability!=='value')continue;const key:Facet|null=/^(colour|color)(_|$)/.test(f.attribute)?'colour':/pattern|print_design/.test(f.attribute)?'pattern':/^(fabric|fibre|fiber)(_|$)/.test(f.attribute)?'fabric':null;if(!key)continue;const values=Array.isArray(f.selected.value)?f.selected.value:[f.selected.value];for(const v of values){const label=text(v).replaceAll('_',' ');if(label&&!attributes[key].includes(label))attributes[key].push(label);}}}catch{warnings.push('Some accepted product attributes could not be read and were omitted.');}
  const linked=(linksByProduct.get(p.id)||[]).flatMap(l=>{const asset=assetsById.get(l.media_id);return asset?[asset]:[];}),asset=linked.find(r=>r.media_type==='image'&&['product_photo','catalog','inward_photo','finished_product'].includes(r.purpose)),photo=asset?.storage_url||p.image_url||null,thumbnail=asset?.thumbnail_url||null;
  const stockPrices=[...new Set((stockByProduct.get(p.id)||[]).filter(u=>['in_stock','reserved'].includes(u.status)&&u.selling_price!==null).map(u=>Number(u.selling_price)))];const price=p.item_master_id?(m?.gst_inclusive_retail_rate??null):stockPrices.length?(stockPrices.length===1?stockPrices[0]:null):(p.metadata?.gst_inclusive_retail_rate??p.price);
  byProduct.set(p.id,{id:p.id,masterId:p.item_master_id||null,name:text(m?.item_name)||p.title||'Unnamed product',code:text(p.metadata?.business_product_code)||p.internal_code||p.barcode||p.id,photo,thumbnail,price:price!==null&&price!==undefined&&Number.isFinite(Number(price))?Number(price):null,attributes,sales:[]});
 }
 let excluded=0;
 for(const sale of sales){if(!['confirmed','returned'].includes(sale.status))continue;const settled=byVisit.get(sale.sales_visit_id)||[];if(!settled.length||settled.reduce((n,l)=>n+cents(l.total),0)!==cents(sale.total)){excluded++;continue;}
  const place=salesPlace(byCustomer.get(sale.customer_id));
  for(const line of settled){const p=byProduct.get(line.product_id);if(!p){excluded++;continue;}const quantity=Number(line.quantity),amount=Number(line.total);if(!Number.isFinite(quantity)||quantity<0||!Number.isFinite(amount))throw new AuthError('Some settled sale lines have invalid values. No partial total was returned.',422);p.sales.push({date:sale.sale_date,quantity,amount,place,unit:String(line.snapshot?.unit||'pcs')});}
 }
 if(excluded)warnings.push(`${excluded} bill or custom-line allocations lack reconciled product links and are excluded. Explore is limited to linked product sales.`);
 return {...exploreResults([...byProduct.values()],filter,bounds),bounds:{from:bounds.from,to:bounds.to,previousFrom:bounds.previousFrom,previousTo:bounds.previousTo},timezone,warnings:[...new Set(warnings)],salesCount:sales.filter(s=>s.sale_date>=bounds.from&&s.sale_date<=bounds.to).length,scope:entity,how:'Confirmed and returned issued bills; cancelled and draft bills excluded. Original settled product quantities and tax-inclusive line values, including recorded discounts. Returns are not netted, matching Sales reports. Only reconciled product-linked lines are counted. Mixed units are kept separate in product details. Locations use currently saved customer city/state labels at public geographic centroids; no historical delivery address is asserted; never individual addresses or the store address.'};
}
