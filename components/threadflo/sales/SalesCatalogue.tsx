'use client';
import {retailVisitEvent} from '@/lib/threadflo/sales-visit';
import {useMemo} from 'react';
import {useCatalogueProfiles} from '@/lib/smart-capture/use-catalogue-profiles';
import {Heart,Plus,ScanLine,SlidersHorizontal} from 'lucide-react';
import type {SalesVisit} from '@/lib/threadflo/sales-visit';
import type {CatalogueItem,useSalesCatalogue} from './useSalesCatalogue';
import {Photo,Button,Empty,SearchInput,money} from '../ui';
export function SalesCatalogue({catalogue,ready,entity,visit,update,add,details,scan,filters,request,saveForCustomer}:{
 catalogue:ReturnType<typeof useSalesCatalogue>;ready:boolean;entity:string;locationName:string;visit:SalesVisit;update:(fn:(v:SalesVisit)=>void)=>void;add:(item:CatalogueItem)=>void;details:(item:CatalogueItem)=>void;scan:()=>void;filters:()=>void;request:()=>void;saveForCustomer?:(id:string)=>void;
}){
 const profiles=useCatalogueProfiles(entity,catalogue.items.map(item=>item.product.id)),byId=useMemo(()=>new Map(profiles.map(p=>[p.productId,p])),[profiles]);
 return <section className="sv-catalogue" aria-label="Inventory">
 <div className="sv-search-row"><SearchInput placeholder="Search or scan item" value={visit.filters.query} onChange={query=>update(v=>{v.filters.query=query;})}/><Button aria-label="Scan item" onClick={scan}><ScanLine/></Button></div>
 <div className="sv-catalog-caption"><span>Available</span><button onClick={filters}><SlidersHorizontal size={16}/>Filter</button></div>
 {catalogue.error?<p className="retail-error" role="alert">{catalogue.error}<Button onClick={catalogue.retry}>Retry</Button></p>:null}
 {catalogue.loading?<Empty title="Loading inventory…"/>:!catalogue.items.length&&!catalogue.error?<Empty title={catalogue.catalogueSize?'No matching items':'No stock available here'}><Button onClick={request}>Save customer request</Button><Button onClick={()=>update(v=>{v.filters={query:'',category:'',occasion:'',liked:false,maxPrice:''};})}>Clear filters</Button></Empty>:<div className="sv-products">
 {catalogue.items.map(item=><article key={item.product.id} className="sv-product"><div className="sv-product-media"><button className="sv-product-image" onClick={()=>details(item)} aria-label={`View ${item.product.title}`}><Photo src={byId.get(item.product.id)?.photoUrl||item.line.photo}/></button><button className="sv-save-product" aria-label={`Save ${item.product.title} for customer`} aria-pressed={visit.reactions[item.product.id]==='like'} onClick={()=>{if(!visit.document.h.party){saveForCustomer?.(item.product.id);return;}update(v=>{if(v.reactions[item.product.id]==='like'){delete v.reactions[item.product.id];retailVisitEvent(v,'unsaved',item.product.id);}else{v.reactions[item.product.id]='like';retailVisitEvent(v,'saved',item.product.id);}});}}><Heart size={20}/></button></div>
 <button className="sv-name-button" onClick={()=>details(item)}>{item.product.title}</button><small>{item.line.code||'Code not set'}</small><div className="sv-product-price"><strong>{money(Number(item.line.rate))}</strong><button aria-label={`Add ${item.product.title}`} disabled={!item.stock.here||!ready} onClick={()=>add(item)}><Plus size={20}/></button></div>{!item.stock.here?<small>{item.stock.label}</small>:null}</article>)}
 {catalogue.hasMore?<Button disabled={catalogue.loadingMore} onClick={()=>void catalogue.loadMore()}>Show more items</Button>:null}
 </div>}
 </section>;
}
