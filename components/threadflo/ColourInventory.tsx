'use client';
import {InventoryShareActions,InventoryShareToolbar,useInventoryShareSelection} from '@/components/share/InventoryShareSelection';
import {PassportSelectButton} from '@/components/os/BulkActionBar';
import {canShare} from '@/lib/share/policy';
import {ItemTaxProfile} from '@/components/master/ItemTaxProfile';
import { useStoreRecordRefresh } from "@/lib/use-store-record-refresh";
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter,useSearchParams} from 'next/navigation';
import dynamic from 'next/dynamic';
import {Camera,ScanLine} from 'lucide-react';
import {useWorkspaceBootstrap} from '@/lib/workspace-bootstrap';
import {captureJSON} from '@/lib/smart-capture/client';
import {seesBuyingPrices} from '@/lib/buying-prices';
import {useCatalogueProfiles} from '@/lib/smart-capture/use-catalogue-profiles';
import {retainProductPhoto,uploadProductPhoto} from '@/lib/passport/photo-upload';
import {type PurchasePhoto} from '@/lib/threadflo/purchase-photo-outbox';
import type {ItemNamingRule} from '@/lib/threadflo/item-naming';
import {itemBusinessCode} from '@/lib/threadflo/item-naming';
import type {CatalogueContext} from '@/lib/item-master-contract';
import {ResolveItemColour} from './ResolveItemColour';
import {Screen,money} from './ui';
import {GuidedProductCamera} from '@/components/vision/GuidedProductCamera';
import './purchase-entry/purchase-entry.css';
import './purchase-entry/purchase-journey.css';
import './colour-inventory.css';
const Scanner=dynamic(()=>import('@/components/os/ProductCodeScannerDialog').then(m=>m.ProductCodeScannerDialog));
type Row={exactMatch?:boolean;id:string;title:string;code:string;photo?:string;available:number;unit:string;price:number|null;colour?:string};
type Directory={rows:Row[];next:number|null;canCreate:boolean;branch:string};
const base='/purchase/inventory-master';
export function ColourInventory(){
 const boot=useWorkspaceBootstrap(),entity=boot.data?.activeEntityId||'',params=useSearchParams(),router=useRouter(),purchase=params.get('purchase')||'';
 const [q,setQ]=useState(''),[data,setData]=useState<Directory>(),[error,setError]=useState(''),[offset,setOffset]=useState(0),[scan,setScan]=useState(false),[attempt,setAttempt]=useState(0),[busy,setBusy]=useState(false);
 const selection=useInventoryShareSelection(entity);
 const [availability,setAvailability]=useState('all'),[sort,setSort]=useState('directory');
 const canSharePhotos=canShare(boot.data?.user.role as import('@/lib/auth-types').AppRole | undefined,'product','photos');
 const visible=(data?.rows||[]).filter(row=>availability==='all'||(availability==='available'?row.available>0:row.available<=0));
 if(sort==='code')visible.sort((a,b)=>(a.code||a.title).localeCompare(b.code||b.title,'en',{numeric:true}));
 if(sort==='stock')visible.sort((a,b)=>b.available-a.available);
 useStoreRecordRefresh(Boolean(entity&&!offset&&!scan),()=>{if(!busy)setAttempt(v=>v+1);});
 const profiles=useCatalogueProfiles(entity,data?.rows.map(r=>r.id)||[]);
 useEffect(()=>{setData(undefined);setOffset(0);},[entity,q,purchase]);
 useEffect(()=>{if(!entity)return;let live=true;const timer=setTimeout(()=>{setBusy(true);void captureJSON(`/api/colour-inventory?${new URLSearchParams({entity,q,offset:String(offset),...(purchase?{purchase}:{})})}`).then(r=>{if(live){const next=r as unknown as Directory;setData(old=>({...next,rows:offset&&old?[...old.rows,...next.rows.filter(r=>!old.rows.some(o=>o.id===r.id))]:next.rows}));setError('');}}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setBusy(false);});},180);return()=>{live=false;clearTimeout(timer);};},[entity,q,purchase,offset,attempt]);
 return <Screen title="Inventory Master" back="/purchase" action={<button aria-label="Scan item" className="tf-button" onClick={()=>setScan(true)}><ScanLine size={20}/></button>}><div className="ci-directory pe-design">
  <input aria-label="Search inventory" placeholder="Search item code or name" value={q} onChange={e=>setQ(e.target.value)}/>
  {purchase?<p>Items from this purchase · <Link href={base}>Show all</Link></p>:null}
  {error||boot.error?<p role="alert">{error||boot.error} <button onClick={()=>setAttempt(v=>v+1)}>Retry</button></p>:null}
  {!data&&busy?<p>Loading inventory…</p>:null}
  <div className="ci-share-filters">
    <label>Stock <select value={availability} onChange={event=>setAvailability(event.target.value)}><option value="all">All stock</option><option value="available">In stock</option><option value="unavailable">Out of stock</option></select></label>
    <label>Sort loaded items <select value={sort} onChange={event=>setSort(event.target.value)}><option value="directory">Default</option><option value="code">Business code</option><option value="stock">Stock quantity</option></select></label>
  </div>
  {canSharePhotos&&<InventoryShareToolbar selection={selection} shown={visible.map(row=>row.id)}/>}
  {visible.map(row=><div className="ci-select-row" key={row.id}>{selection.active&&<PassportSelectButton label={`Select ${row.code||row.title}`} selected={selection.ids.includes(row.id)} onToggle={()=>selection.toggleId(row.id)}/>}<Link className="ci-row" key={row.id} href={`${base}/${row.id}`}><span className="ci-photo">{(profiles.find(p=>p.productId===row.id)?.photoUrl||row.photo)?<img src={profiles.find(p=>p.productId===row.id)?.photoUrl||row.photo} alt=""/>:<Camera/>}</span><span><code>{row.code||row.title}</code><small>{row.available} {row.unit} in stock</small>{row.price===null?<small className="ci-amber">Needs price</small>:null}{row.colour===''?<small>Colour pending</small>:null}</span></Link></div>)}
  {data&&!visible.length?<div className="ci-empty"><p>{q?'No matching item':'No items yet'}</p><Link className="pe-secondary" href="/purchase/purchase-entry?source=photo">Scan invoice</Link>{data.canCreate?<Link className="pe-secondary" href={`${base}/add`}>Add item</Link>:null}</div>:null}
  {data?.next!=null?<button disabled={busy} className="pe-secondary" onClick={()=>setOffset(data.next!)}>Show more</button>:null}
  {data?.canCreate?<footer className="ci-footer"><Link className="pe-primary" href={`${base}/add`}>Add item</Link></footer>:null}
  {canSharePhotos&&<InventoryShareActions selection={selection}/>}
  {scan?<Scanner open onClose={()=>setScan(false)} onScanValue={async value=>{let id='';try{id=new URL(value,window.location.origin).pathname.match(/\/(?:products|inventory-master)\/([0-9a-f-]{36})(?:\/passport)?$/i)?.[1]||'';}catch{}if(id)router.push(`${base}/${id}`);else{const r=await captureJSON(`/api/colour-inventory?${new URLSearchParams({entity,q:value})}`);const rows=(r.rows||[]) as Row[];const exact=rows.filter(r=>r.exactMatch||r.code===value);if(exact.length===1)router.push(`${base}/${exact[0].id}`);else setQ(value);}setScan(false);return true;}}/>:null}
 </div></Screen>;
}
type Detail={canonicalProductId:string;canResolveColour:boolean;members:Array<{id:string;photo?:string}>;context:CatalogueContext;title:string;category:string;photo?:string;colour?:string;available:number;cost:number|null;canSeeCost:boolean;purchases:Array<{id:string;invoice:string;date:string;qty:number;rate:number}>};
export function ColourInventoryItem({id}:{id:string}){
 const boot=useWorkspaceBootstrap(),entity=boot.data?.activeEntityId||'';
 const [data,setData]=useState<Detail>(),[error,setError]=useState(''),[price,setPrice]=useState(''),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[attempt,setAttempt]=useState(0);
 const profiles=useCatalogueProfiles(entity,data?.members?.map(m=>m.id)||[id]);
 const pending=useRef<Record<string,unknown>|null>(null);
 useEffect(()=>{if(!entity)return;let live=true;setData(undefined);void captureJSON(`/api/colour-inventory?entity=${entity}&product=${id}`).then(r=>{if(live){setData(r as unknown as Detail);setError('');}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[id,entity,attempt]);
 async function save(){if(!data)return;setBusy(true);try{pending.current||={action:'price',product:data.canonicalProductId||id,amount:Number(price),revision:data.context.price.revision,operationId:crypto.randomUUID()};await captureJSON('/api/item-master',pending.current);pending.current=null;setEditing(false);setAttempt(v=>v+1);}catch(e){setError(e instanceof Error?e.message:'Could not save.');}finally{setBusy(false);}}
 return <Screen title="Inventory item" back={base}><div className="ci-detail pe-design">{error?<p role="alert">{error} <button onClick={()=>setAttempt(v=>v+1)}>Reload</button></p>:null}{data?<>
  <h1><code>{data.context.code||data.title}</code></h1>{profiles[0]?.photoUrl||data.photo?<img className="ci-hero" src={profiles[0]?.photoUrl||data.photo} alt={data.title}/>:null}
  {data.colour===''?<p className="ci-amber">Colour pending</p>:null}
  {data.canResolveColour?<ResolveItemColour id={id} entity={entity} onResolved={()=>setAttempt(v=>v+1)}/>:null}
  {data.members?.length>1?<section><h2>Item photos</h2><div className="ci-photo-gallery">{data.members.map((m,i)=><Link key={m.id} href={`/more/products/${m.id}`}><span className="ci-photo">{profiles.find(p=>p.productId===m.id)?.photoUrl||m.photo?<img src={profiles.find(p=>p.productId===m.id)?.photoUrl||m.photo} alt={`Photo ${i+1}`}/>:<Camera/>}</span><small>View item {i+1}</small></Link>)}</div></section>:null}
  <div className="ci-values"><div><small>In stock</small><strong>{data.available} {data.context.unit||'pcs'}</strong></div><div><small>Selling price</small><strong>{data.context.price.amount==null?'Not set':money(data.context.price.amount)}</strong></div>{data.canSeeCost?<div><small>Purchase rate</small><strong>{data.cost==null?'Not recorded':money(data.cost)}</strong></div>:null}</div>
  {data.context.price.editable?<button className={data.context.price.amount==null?'pe-primary':'pe-secondary'} onClick={()=>{setPrice(data.context.price.amount==null?'':String(data.context.price.amount));setEditing(true);}}>{data.context.price.amount==null?'Add selling price':'Edit selling price'}</button>:null}
  {editing?<div className="pe-editor"><label>Selling price (GST inclusive)<input type="number" min={0} step="0.01" disabled={busy||Boolean(pending.current)} value={price} onChange={e=>setPrice(e.target.value)}/></label><button className="pe-primary" disabled={busy||price===''||Number(price)<0} onClick={()=>void save()}>{busy?'Saving…':pending.current?'Retry save':'Save price'}</button><button className="pe-link" disabled={busy} onClick={()=>{setEditing(false);pending.current=null;}}>Cancel</button></div>:null}
  <ItemTaxProfile key={data.canonicalProductId||id} productId={data.canonicalProductId||id}/>
  {data.canSeeCost?<section><h2>Purchases</h2>{data.purchases.length?data.purchases.map((p,i)=><Link className="ci-purchase" key={`${p.id}:${i}`} href={`/purchase/purchase-entry?record=${p.id}`}><span>{p.invoice}<small>{p.date}</small></span><span>{p.qty} {data.context.unit||'pcs'} · {money(Number(p.rate))}</span></Link>):<p>No purchases recorded.</p>}</section>:null}
  <Link className="pe-secondary" href={`/more/products/${id}`}>Photos, attributes and movement history</Link>
 </>:!error?<p>Loading item…</p>:null}</div></Screen>;
}
export function AddColourInventoryItem(){
 const boot=useWorkspaceBootstrap(),entity=boot.data?.activeEntityId||'',router=useRouter();
 const [captureId]=useState(()=>crypto.randomUUID()),[row,setRow]=useState<PurchasePhoto>(),[camera,setCamera]=useState(true),[kind,setKind]=useState<'supplier'|'designer'>(),[rule,setRule]=useState<ItemNamingRule>(),[parties,setParties]=useState<Array<{id:string;name:string;party_type:string}>>([]);
 const [who,setWho]=useState(''),[design,setDesign]=useState(''),[category,setCategory]=useState(''),[unit,setUnit]=useState('pcs'),[colour,setColour]=useState(''),[cost,setCost]=useState(''),[price,setPrice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState('');
 const pending=useRef<Record<string,unknown>|null>(null),retained=useRef<PurchasePhoto>();
 const scope=`inventory-add:${boot.data?.business.id}:${boot.data?.user.id}:${entity}:${captureId}`;
 useEffect(()=>{if(!entity)return;let live=true;void Promise.all([captureJSON('/api/item-naming'),captureJSON(`/api/colour-inventory?entity=${entity}&view=parties`)]).then(([n,p])=>{if(live){setRule(n.rule as ItemNamingRule);setParties(p.parties as typeof parties);}}).catch(e=>setError(e.message));return()=>{live=false;};},[entity]);
 useEffect(()=>{if(!row?.asset)return;let live=true,timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{const r=await captureJSON(`/api/colour-inventory?entity=${entity}&photo=${row.asset!.id}`);if(live)setColour(String(r.colour||''));if(live&&!r.colour)timer=setTimeout(()=>void poll(),5000);}catch{if(live)timer=setTimeout(()=>void poll(),10000);}};void poll();return()=>{live=false;clearTimeout(timer);};},[row?.asset?.id,entity]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
 const canPrice=['owner','admin','manager'].includes(boot.data?.user.role||''),canCost=seesBuyingPrices(boot.data?.user.role);
 const party=parties.find(p=>p.name===who&&(kind==='supplier'?['supplier','manufacturer'].includes(p.party_type):p.party_type==='designer'));
 const code=rule?itemBusinessCode(rule,{who:rule.supplierLabels[party?.id||'']||who,product:rule.productLabels[category]||category,design:kind==='designer'?'Auto':design,colour:rule.colourLabels[colour]||colour}):'';
 async function save(){if(!row?.asset)return;setBusy(true);setError('');try{pending.current||={operationId:crypto.randomUUID(),entity,kind,who,whoId:party?.id,design,category,unit,cost:cost===''?null:Number(cost),price:price===''?null:Number(price),asset:row.asset.id};const r=await captureJSON('/api/colour-inventory',pending.current);router.replace(`${base}/${r.id}`);}catch(e){setError(e instanceof Error?e.message:'Could not save item.');if([400,403,404].includes((e as {status?:number}).status||0))pending.current=null;}finally{setBusy(false);}}
 if(camera&&entity)return <GuidedProductCamera context="New inventory item" offerDetail={false} onClose={()=>router.push(base)} onDone={()=>setCamera(false)} onRetain={async(file,purpose,quality)=>{
  if(!retained.current){retained.current=await retainProductPhoto(file,{entity,mode:'product',targetType:'draft',targetId:`item:${captureId}`,lineId:captureId},{category:'unknown',role:'overview',makeMain:true,capturePurpose:purpose,captureQuality:quality},scope);setPreview(URL.createObjectURL(file));}
  const saved=await uploadProductPhoto(retained.current);retained.current=saved;setRow(saved);
 }}/>
 return <Screen title="Add item" back={base}><div className="pe-design pe-editor ci-add">
  {preview?<img className="ci-hero" src={preview} alt="New item"/>:null}{error?<p role="alert">{error}</p>:null}
  {!kind?<><h1>Where is this item from?</h1><button className="pe-secondary" onClick={()=>setKind('supplier')}>Bought from a supplier<small>Uses your business naming rules</small></button><button className="pe-secondary" onClick={()=>setKind('designer')}>Our own design<small>Uses your business naming rules</small></button></>:<>
   <label>{kind==='supplier'?'Supplier':'Designer'}<input list="inventory-parties" value={who} disabled={busy||Boolean(pending.current)} onChange={e=>setWho(e.target.value)}/><datalist id="inventory-parties">{parties.filter(p=>kind==='supplier'?['supplier','manufacturer'].includes(p.party_type):p.party_type==='designer').map(p=><option key={p.id} value={p.name}/>)}</datalist></label>
   {kind==='supplier'?<label>Their item code<input value={design} disabled={busy||Boolean(pending.current)} onChange={e=>setDesign(e.target.value)}/></label>:<p>Design number is generated when you save.</p>}
   <label>Product<select disabled={busy||Boolean(pending.current)} value={category} onChange={e=>setCategory(e.target.value)}><option value="">Choose product</option>{Object.entries(rule?.productLabels||{}).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
   <label>Stock unit<select value={unit} disabled={busy||Boolean(pending.current)} onChange={e=>setUnit(e.target.value)}>{['pcs','set','mtr','kg'].map(u=><option key={u}>{u}</option>)}</select></label>
   <p>Colour: {colour?(rule?.colourLabels[colour]||colour):'Pending'}</p>
   {canCost?<label>Purchase rate (optional)<input type="number" min={0} step="0.01" value={cost} disabled={busy||Boolean(pending.current)} onChange={e=>setCost(e.target.value)}/></label>:null}
   {canPrice?<label>Selling price (optional, GST inclusive)<input type="number" min={0} step="0.01" value={price} disabled={busy||Boolean(pending.current)} onChange={e=>setPrice(e.target.value)}/></label>:null}
   <code>{code}</code><p>Starts with zero stock. Purchases add stock.</p><button className="pe-primary" disabled={busy||!row?.asset||!rule||!who.trim()||!category||kind==='supplier'&&!design.trim()} onClick={()=>void save()}>{busy?'Saving…':pending.current?'Retry item creation':'Save item'}</button>
  </>}
 </div></Screen>;
}
