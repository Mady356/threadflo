import {build} from 'esbuild';
import {chromium} from '@playwright/test';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
const root=process.cwd(),out=process.env.THREADFLO_TEST_ARTIFACTS||'/tmp/threadflo-colour-browser';
await mkdir(out,{recursive:true});
const fixture=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {ColourInventory,ColourInventoryItem} from './components/threadflo/ColourInventory';
import {ItemNamingSettings} from './components/threadflo/ItemNamingSettings';
import {ColourCount} from './components/threadflo/purchase-entry/ColourCount';
import {PurchaseReview} from './components/threadflo/purchase-entry/PurchaseReview';
import {splitLineByColours} from './lib/threadflo/purchase-colours';
import {purchaseEntryErrors} from './lib/threadflo/purchase-entry';
import {preparePurchaseShare} from './lib/threadflo/purchase-share';
import {stampPurchasePhoto} from './lib/threadflo/purchase-share-photo';
import {calculate} from './lib/threadflo/voucher-config';
import './components/threadflo/purchase-entry/purchase-entry.css';import './components/threadflo/purchase-entry/purchase-journey.css';
const original={id:'line1',name:'SINGLE IKAT SAREE / RTS10',supplierCode:'RTS10',category:'saree',pid:'',code:'Kalpana/Saree/RTS10',qty:11,unit:'pcs',rate:9900,disc:0,gst:5,hsn:'500790'};
const initial={id:'71000000-0000-4000-8000-000000000008',form:'pe',h:{party:'supplier',supplier_name:'Kalpana',company_entity_id:'branch',godown:'location',bill_no:'INV-2026-42',date:'2026-10-12',item_identity_version:2,reverse:false,freight:1100,freight_gst:5,tax_treatment:'igst',supplier_address:'Surat, Gujarat',buyer_name:'Threadflo store',buyer_address:'Mumbai, Maharashtra',payment_terms:'30 days',due_date:'2026-11-11',transporter:'Road transport',lr_no:'LR-25',remarks:'Review test invoice'},lines:[original],conf:{},history:[]};
initial.sourceTotal=calculate(initial,true).net;
const source={locations:[{id:'location',name:'Main store',company_entity_id:'branch'}],supplier:()=>({name:'Kalpana'}),mapItems:()=>{}};
function App(){const [doc,setDoc]=useState(initial),[step,setStep]=useState('count');window.fixtureDocument=doc;
 return <main className='pe-design' style={{maxWidth:540,margin:'auto'}}>{step==='count'?<ColourCount line={original} index={0} total={1} remaining={150} onChoose={n=>{setDoc(d=>({...d,lines:splitLineByColours(original,n).map(l=>({...l,code:'Kalpana/Saree/RTS10',photoUploadId:'retained-'+l.id}))}));setStep('review');}} onBack={()=>{}}/>:<PurchaseReview doc={doc} source={source} errors={purchaseEntryErrors(doc)} busy={false} photoFor={()=>undefined} update={fn=>setDoc(d=>{const next=structuredClone(d);fn(next);return next;})} onEdit={()=>{}} onPhoto={()=>{}} onRetryPhoto={()=>{}} onRemove={()=>{}} onPost={()=>{window.didPost=true;}} onClose={()=>{}}/>}</main>;
}
window.makeShare=async()=>{
 const canvas=document.createElement('canvas');canvas.width=600;canvas.height=800;const ctx=canvas.getContext('2d');ctx.fillStyle='#a92639';ctx.fillRect(0,0,600,800);ctx.fillStyle='#d4a84c';ctx.fillRect(0,660,600,50);
 const original=await new Promise(r=>canvas.toBlob(r,'image/png')),file=new File([original],'source.png',{type:'image/png'}),before=await file.arrayBuffer();
 const doc=structuredClone(window.fixtureDocument);doc.confirmed=true;doc.lines=Array.from({length:18},(_,i)=>({...doc.lines[i%3],id:'pdf-'+i,code:['Kalpana/Saree/RTS10/Red','Kalpana/Saree/RTS10/Blue','Kalpana/Saree/RTS10'][i%3],name:i===0?'साड़ी / SINGLE IKAT SAREE':'SINGLE IKAT SAREE / RTS10'}));
 const photos=new Map(doc.lines.map(l=>[l.id,file]));const share=await preparePurchaseShare(doc,true,photos);
 const stamped=await stampPurchasePhoto(file,'Kalpana/Saree/RTS10/Red');const after=await file.arrayBuffer();
 const encode=async blob=>{const bytes=new Uint8Array(await blob.arrayBuffer());let str='';for(const b of bytes)str+=String.fromCharCode(b);return btoa(str);};
 return {pdf:await encode(share.invoice),stamp:await encode(stamped),original:await encode(file),photos:share.photos.length,unchanged:before.byteLength===after.byteLength&&new Uint8Array(before).every((v,i)=>v===new Uint8Array(after)[i])};
};const screen=new URLSearchParams(location.search).get('screen');createRoot(document.getElementById('root')).render(screen==='inventory'?<ColourInventory/>:screen==='detail'?<ColourInventoryItem id='product-red'/>:screen==='naming'?<ItemNamingSettings/>:<App/>);
`;
await build({stdin:{contents:fixture,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:join(out,'fixture.js'),define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},logLevel:'silent',plugins:[{name:'browser-workspace-fixture',setup(b){
 b.onResolve({filter:/^(@\/lib\/workspace-bootstrap|@\/lib\/smart-capture\/use-catalogue-profiles|next\/navigation)$/},args=>({path:args.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.includes('workspace-bootstrap')?`export const useWorkspaceBootstrap=()=>({data:{activeEntityId:'branch',business:{id:'business'},user:{id:'operator',role:new URLSearchParams(location.search).get('role')||'owner'}},error:''});`:args.path.includes('use-catalogue-profiles')?`export const useCatalogueProfiles=()=>[];`:`export const useSearchParams=()=>new URLSearchParams(location.search);export const usePathname=()=>location.pathname;export const useRouter=()=>({push:p=>window.lastNavigation=p,replace:p=>window.lastNavigation=p});`,loader:'js'}));
 }}]});
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>');return;}const file=url.pathname.startsWith('/fonts/')?join(root,'public',url.pathname):join(out,url.pathname);if(!resolve(file).startsWith(root+'/public/')&&!resolve(file).startsWith(out+'/')){res.writeHead(403).end();return;}res.setHeader('content-type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'application/octet-stream');res.end(await readFile(file));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.getByRole('button',{name:'6+',exact:true}).click();await page.getByLabel('Exact number of colours').fill('9');assert.ok(await page.getByRole('button',{name:'Take 9 photos',exact:true}).isEnabled());
 await page.getByRole('button',{name:'3',exact:true}).click();await page.screenshot({path:join(out,'colour-count.png'),fullPage:true});await page.getByRole('button',{name:'Take 3 photos',exact:true}).click();
 const qty=page.getByLabel('Quantity',{exact:true});assert.equal(await qty.count(),3);for(let i=0;i<3;i++)assert.equal(await qty.nth(i).inputValue(),'');assert.ok(await page.getByRole('button',{name:'Post purchase',exact:true}).isDisabled());assert.equal(await page.getByRole('combobox',{name:/colour/i}).count(),0);
 for(const [i,q] of ['4','4','2'].entries())await qty.nth(i).fill(q);assert.ok(await page.getByRole('button',{name:'Post purchase',exact:true}).isDisabled());await qty.nth(2).fill('3');assert.ok(await page.getByRole('button',{name:'Post purchase',exact:true}).isEnabled());
 assert.equal(await page.locator('input[value="Kalpana/Saree/RTS10"]').count(),0);await page.screenshot({path:join(out,'purchase-review.png'),fullPage:true});
 const share=await page.evaluate(()=>window.makeShare());assert.equal(share.photos,18);assert.ok(share.unchanged);const pdf=Buffer.from(share.pdf,'base64');await writeFile(join(out,'purchase.pdf'),pdf);await writeFile(join(out,'stamped-photo.jpg'),Buffer.from(share.stamp,'base64'));await writeFile(join(out,'original-photo.png'),Buffer.from(share.original,'base64'));assert.ok((await PDFDocument.load(pdf)).getPageCount()>1);assert.deepEqual(errors,[]);
 const origin=`http://127.0.0.1:${server.address().port}`;
 let selling=null,savedPrice,namingSaved,resolved=false,resolutionRequests=[];
 const rule={version:2,fields:['who','product','design','colour'],separator:'/',supplierLabels:{},productLabels:{saree:'Saree'},colourLabels:{red:'Red'}};
 await page.route('**/api/**',async route=>{const request=route.request(),url=new URL(request.url());let data={};
  if(url.pathname==='/api/item-naming'){if(request.method()==='POST'){namingSaved=request.postDataJSON();data={revision:1};}else data=url.searchParams.has('parties')?{records:[{id:'supplier',name:'Kalpana'}]}:{rule,revision:0,editable:true};}
  if(url.pathname==='/api/colour-inventory')data=url.searchParams.has('product')?{canonicalProductId:resolved?'known-red':'product-red',canResolveColour:!resolved&&!new URL(page.url()).searchParams.has('role'),colour:resolved?'red':'',members:[],context:{code:'Kalpana/Saree/RTS10'+(resolved?'/Red':''),unit:'pcs',price:{amount:selling,editable:true,revision:selling===null?0:1}},title:'Saree',category:'saree',available:4,cost:9900,canSeeCost:true,purchases:[{id:'purchase1',invoice:'INV-1',date:'2026-10-12',qty:4,rate:9900}]}:{rows:[{id:'unknown1',code:'Kalpana/Saree/RTS10',available:4,unit:'pcs',price:null,colour:''},{id:'unknown2',code:'Kalpana/Saree/RTS10',available:3,unit:'pcs',price:null,colour:''}],next:null,canCreate:true,branch:'Main'};
  if(url.pathname==='/api/colour-inventory/product-red/colour'){
   if(request.method()==='POST'){
    resolutionRequests.push(request.postDataJSON());
    if(resolutionRequests.length===1){await route.fulfill({status:503,json:{error:'Connection interrupted. Retry the same save.'}});return;}
    resolved=true;data={canonicalProductId:'known-red',resolved:true};
   }else data=url.searchParams.get('colour')?{nextCode:'Kalpana/Saree/RTS10/Red',canonicalProductId:'known-red',linksExisting:true,revision:0}:{choices:{red:'Red',blue:'Blue'},revision:0};
  }
  if(url.pathname==='/api/item-master'){savedPrice=request.postDataJSON();selling=savedPrice.amount;}
  await route.fulfill({json:data});
 });
 await page.goto(origin+'/?screen=inventory');await page.getByText('Needs price').first().waitFor();assert.equal(await page.locator('.ci-row').count(),2);assert.notEqual(await page.locator('.ci-row').nth(0).getAttribute('href'),await page.locator('.ci-row').nth(1).getAttribute('href'));await page.screenshot({path:join(out,'inventory.png'),fullPage:true});
 await page.goto(origin+'/?screen=detail');await page.getByRole('button',{name:'Add selling price',exact:true}).click();await page.getByLabel('Selling price (GST inclusive)').fill('12500');await page.getByRole('button',{name:'Save price',exact:true}).click();await page.getByRole('button',{name:'Edit selling price',exact:true}).waitFor();assert.equal(savedPrice.amount,12500);assert.equal(savedPrice.revision,0);assert.ok(savedPrice.operationId);await page.screenshot({path:join(out,'inventory-item.png'),fullPage:true});
 await page.getByRole('button',{name:'Resolve colour',exact:true}).click();await page.getByLabel('Item colour',{exact:true}).waitFor();assert.ok(await page.getByRole('button',{name:'Confirm colour',exact:true}).isDisabled());
 await page.getByLabel('Item colour',{exact:true}).selectOption('red');await page.getByText('This colour already exists for this design.',{exact:false}).waitFor();await page.screenshot({path:join(out,'resolve-colour.png'),fullPage:true});
 await page.getByRole('button',{name:'Confirm colour',exact:true}).click();await page.getByRole('button',{name:'Retry colour save',exact:true}).waitFor();assert.ok(await page.getByLabel('Item colour',{exact:true}).isDisabled());
 await page.getByRole('button',{name:'Retry colour save',exact:true}).click();await page.getByRole('heading',{name:'Kalpana/Saree/RTS10/Red',exact:true}).waitFor();assert.deepEqual(resolutionRequests[0],resolutionRequests[1]);assert.equal(resolutionRequests[0].expectedTarget,'known-red');assert.equal(resolutionRequests[0].expectedCode,'Kalpana/Saree/RTS10/Red');assert.equal(await page.getByText('Colour pending',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Resolve colour',exact:true}).count(),0);
 await page.getByRole('button',{name:'Edit selling price',exact:true}).click();await page.getByLabel('Selling price (GST inclusive)').fill('13000');await page.getByRole('button',{name:'Save price',exact:true}).click();await page.getByRole('button',{name:'Edit selling price',exact:true}).waitFor();assert.equal(savedPrice.product,'known-red');
 resolved=false;await page.goto(origin+'/?screen=detail&role=purchase');await page.getByText('Colour pending',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Resolve colour',exact:true}).count(),0);assert.equal(await page.getByLabel('Item colour',{exact:true}).count(),0);
 await page.goto(origin+'/?screen=naming');await page.getByRole('combobox',{name:/Separator/}).selectOption('-');await page.getByRole('button',{name:'Save naming rules'}).click();await page.getByText('Naming rules saved. Existing item codes are unchanged.').waitFor();assert.equal(namingSaved.rule.separator,'-');assert.equal(namingSaved.revision,0);assert.deepEqual(errors,[]);
 console.log('PASS browser: exact 6+ count, blank quantities, shortage blocking, unread-colour posting eligibility, derived code, distinct inventory rows, selling-price save, owner colour preview and retry, canonical price edit, no staff colour picker, naming-rule save, multi-page A4 PDF and stamped copies preserving original bytes. Artifacts: '+out);
}finally{await browser.close();server.close();}
