"use client";
import {useEffect,useMemo,useState} from "react";
import {createPortal} from "react-dom";
import type {CatalogueItem} from "./useSalesCatalogue";
import {Button,Photo,TaskHeader} from "../ui";
import {filterCatalogueCandidates} from "@/lib/threadflo/catalogue-filters";
import type {SalesVisit} from "@/lib/threadflo/sales-visit";
import {sameSaleVariant} from '@/lib/threadflo/sales-variant';
import {catalogueSelection} from './useSalesCatalogue';
type VariantChoice={item:CatalogueItem;colour:string;size:string;fabric:string};
function productChoices(items:CatalogueItem[],location:string,channel:unknown):VariantChoice[]{
 const choices:VariantChoice[]=[];
 for(const item of items){
  // A design with colourways is chosen through its colourways, which own the stock.
  if(item.line.colourways)continue;
  const facts=item.variants?.length?item.variants:[{colour:String(item.product.colour||item.product.color||""),size:String(item.product.size||""),fabric:String(item.product.fabric||""),category:String(item.product.category||""),price:item.line.priceKnown===false?null:item.line.rate,stock:{[location]:item.stock.here}}];
  for(const fact of facts){
   if(choices.some(c=>c.item.product.id===item.product.id&&c.colour===fact.colour&&c.size===fact.size))continue;
   const chosen=filterCatalogueCandidates([{...item,variants:facts.filter(v=>v.colour===fact.colour&&v.size===fact.size)}],{},location,channel)[0];
   if(chosen)choices.push({item:chosen,colour:fact.colour,size:fact.size,fabric:fact.fabric});
  }
 }
 return choices;
}
/** S11 is a task page over the retained Sell session, never the legacy giant
 * product sheet. Selecting a colour does not substitute another size/godown. */
export function SalesProductDetails({item,variants,location,locationName,visit,busy,loading,error,retry,photo,close,use,more,canReviewPrice=false}: {
 item:CatalogueItem;variants:CatalogueItem[];location:string;locationName:string;visit:SalesVisit;
 busy:boolean;loading:boolean;error:string;retry:()=>void;photo?:string;close:()=>void;use:(item:CatalogueItem)=>boolean;canReviewPrice?:boolean;
 /** Find from a photo, for a business that has it: the closest pieces to the colour and size chosen here. */
 more?:(product:string,name:string)=>void;
}){
 const [host,setHost]=useState<Element|null>(null);
 useEffect(()=>{setHost(document.querySelector('.tf-app'));},[]);
 const choices=useMemo(()=>productChoices(variants.some(v=>v.product.id===item.product.id)?variants:[item,...variants],location,visit.document.h.sale_type),[item,variants,location,visit.document.h.sale_type]);
 const clicked=item.variants?.[0],initial=choices.find(c=>c.item.product.id===item.product.id&&(!clicked||c.colour===clicked.colour&&c.size===clicked.size))||choices[0],
  [colour,setColour]=useState(initial?.colour||""),[size,setSize]=useState(initial?.size||""),
  [images,setImages]=useState<string[]>([]),[imageIndex,setImageIndex]=useState(0);
 const selected=choices.find(c=>c.colour===colour&&c.size===size),current=selected?.item||item;
 const colours=[...new Set(choices.map(c=>c.colour))],sizes=[...new Set(choices.filter(c=>c.colour===colour).map(c=>c.size))];
 const selectedQty=selected?visit.document.lines.filter(l=>!l.service&&!l.reference&&sameSaleVariant(l,catalogueSelection(selected.item))).reduce((n,l)=>n+Number(l.qty||0),0):0,
  quantity=selectedQty||1,unknownPrice=current.line.priceKnown===false;
 useEffect(()=>{
  const controller=new AbortController();setImages([]);setImageIndex(0);
  void fetch(`/api/products/${encodeURIComponent(current.product.id)}/passport`,{cache:"no-store",signal:controller.signal}).then(async r=>{
   if(!r.ok)return;
   const body=await r.json(),gallery=Array.isArray(body.gallery)?body.gallery:[];
   const photos=gallery.map((a:{display?:unknown})=>a.display).filter((src:unknown):src is string=>typeof src==="string"&&src.startsWith(`/api/products/${encodeURIComponent(current.product.id)}/passport/`));
   if(!controller.signal.aborted)setImages([...new Set<string>(photos)]);
  }).catch(()=>{/* A retained primary photo remains usable if extra views are unavailable. */});
  return()=>controller.abort();
 },[current.product.id]);
 const gallery=images.length?images:[(current.product.id===item.product.id?photo:undefined)||current.line.photo].filter((src):src is string=>Boolean(src));
 const src=gallery[imageIndex]||gallery[0];
 if(!host)return null;
 return createPortal(<section className="sales-v2-product-details" aria-label="Product details" data-figma-node="2440:6893">
  <TaskHeader title={current.product.title} backIcon="invoice" backLabel="Back to Sell" onBack={close}/>
  <div className="sales-v2-product-scroll">
   <button type="button" className="sales-v2-product-photo" aria-label={gallery.length>1?`Photo ${imageIndex+1} of ${gallery.length}; next photo`:src?"Product photo":"No product photo"} onClick={()=>{if(gallery.length>1)setImageIndex((imageIndex+1)%gallery.length);}} onKeyDown={event=>{if(gallery.length<2)return;if(event.key==="ArrowRight"||event.key==="ArrowLeft"){event.preventDefault();setImageIndex((imageIndex+(event.key==="ArrowRight"?1:gallery.length-1))%gallery.length);}}}><Photo src={src} icon={<span>No photo</span>}/></button>
   <div className="sales-v2-product-gallery"><small>{gallery.length?`${imageIndex+1} of ${gallery.length} ${gallery.length===1?"photo":"photos"}`:"No photos added"}</small><span aria-hidden="true">{gallery.map((_,n)=><i key={n} data-current={n===imageIndex}/>)}</span></div>
   <h2>{current.product.title}</h2>
   <p className="sales-v2-product-meta">{[current.line.code,selected?.fabric||current.product.fabric,current.product.occasion].filter(Boolean).join(" · ")||"Item details not set"}</p>
   <div className="sales-v2-product-variants"><h3>Choose colour and size</h3><div>
    <label>Colour<select aria-label="Product colour" value={colour} disabled={busy} onChange={event=>{setColour(event.target.value);const candidate=choices.find(c=>c.colour===event.target.value&&c.size===size);if(!candidate)setSize("__choose_size__");}}>{colours.includes(colour)?null:<option value={colour}>Choose colour</option>}{colours.map(value=><option key={value} value={value}>{value||"Not set"}</option>)}</select></label>
    <label>Size<select aria-label="Product size" value={size} disabled={busy} onChange={event=>setSize(event.target.value)}>{size==="__choose_size__"?<option value="__choose_size__">Choose size</option>:null}{sizes.map(value=><option key={value} value={value}>{value||"Not set"}</option>)}</select></label>
   </div><small>{selected?`${current.stock.here} ${current.line.unit} available · ${locationName||"Selling location"}`:"Choose a real colour and size combination"}</small></div>
   {item.line.colourways&&!loading?<p className="sales-v2-colourway-stock" data-testid="design-colourway-stock">{[...choices.map(c=>`${c.colour||"Not set"} ${c.item.stock.here}`),`${item.stock.here} ${item.line.unit} total here`].join(" · ")}</p>:null}
   {loading?<p role="status">Checking other variants…</p>:null}
   {error?<p role="alert">{error}<Button onClick={retry}>Retry variants</Button></p>:null}
   {unknownPrice?<p role="status">{canReviewPrice?"Price pending. Add it to the retained cart, then select its exact stock and set an invoice price before issuing. Item Master prices will not change.":"Selling price is not set. Have an authorised manager review this item before adding it."}</p>:!current.stock.here?<p role="status">{current.stock.label}. The selling location has not changed.</p>:null}
   {more?<Button className="sales-v2-product-more" disabled={busy} onClick={()=>more(current.product.id,current.product.title)}>More like this</Button>:null}
  </div>
  <footer className="sales-v2-product-footer"><Button variant="primary" disabled={busy||!selected||unknownPrice&&!canReviewPrice||current.stock.here<quantity} onClick={()=>{if(selected&&use(selected.item))close();}}>{unknownPrice?(canReviewPrice?"Add to cart · price pending":"Price not set"):`Add to cart · ${quantity} pcs`}</Button></footer>
 </section>,host);
}
