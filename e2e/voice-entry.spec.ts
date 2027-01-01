import {test,expect,type Page} from '@playwright/test';

// Voice entry (docs/voice-entry.md). Needs the local server started with THREADFLO_VOICE=on. Speech and the model are faked.
test.skip(process.env.THREADFLO_LOCAL_E2E!=='1','Isolated local server only; cloud responses are mocked.');
test.setTimeout(90000);
const WORDS='Sharma Textiles se bees cotton kurta saade char sau ke aur das dupatta';
const entity='11111111-1111-4111-8111-111111111111';
type Voice=(sent:{form:string;words:string;draft:string})=>{status?:number;json:unknown};
async function setup(page:Page,baseURL:string,voice:Voice){
 expect(new URL(baseURL).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL}]);
 await page.addInitScript(words=>{
  localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-voice@example.test',email:'voice@example.test',name:'Voice tester',businessId:'dev-business',businessName:'Development Store',role:'owner',source:'development'}));
  localStorage.setItem('threadflo:purchase-source','server');
  // A recogniser the test drives: __say(words) is heard as one settled phrase, added to what was said before.
  class Fake{lang='';continuous=false;interimResults=false;onresult:any=null;onerror:any=null;onend:any=null;results:any[]=[];
   start(){(window as any).__say=(words:string)=>{this.results.push({isFinal:true,0:{transcript:words}});this.onresult?.({resultIndex:this.results.length-1,results:this.results});};}
   stop(){this.onend?.();}abort(){this.onend?.();}}
  (window as any).SpeechRecognition=Fake;(window as any).webkitSpeechRecognition=Fake;
 },WORDS);
 const sent:{form:string;words:string;draft:string}[]=[];
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.hostname!==new URL(baseURL).hostname)return route.abort();
  if(!url.pathname.startsWith('/api/'))return route.continue();
  const path=url.pathname;
  if(path==='/api/voice/draft'){sent.push(req.postDataJSON());return route.fulfill(voice(sent[sent.length-1]));}
  if(path==='/api/workspace/bootstrap')return route.fulfill({json:{business:{id:'dev-business',name:'Test business'},user:{id:'dev-voice@example.test',role:'owner'},activeEntityId:entity,entities:[{id:entity,name:'Test branch'}],locations:[{id:'local-location',name:'Test stockroom',company_entity_id:entity}]}});
  if(path==='/api/purchase-invoices/source')return route.fulfill({json:{suppliers:[],codes:[]}});
  if(path==='/api/purchase-invoices/worklist')return route.fulfill({json:{drafts:[],receipts:[],discarded:[],cleanup:[]}});
  if(path==='/api/purchase-invoices/lifecycle')return route.fulfill({json:{document:null}});
  if(path==='/api/purchase-invoices/match')return route.fulfill({json:{matches:[],supplier:null}});
  if(path==='/api/visual-decomposition/draft')return route.fulfill({json:req.method()==='PUT'?{stored:'cloud'}:{doc:null}});
  if(path==='/api/visual-decomposition/session'||path==='/api/visual-decomposition/catalog')return route.fulfill({json:{masters:[]}});
  return route.fulfill({status:503,json:{error:'Isolated test: service unavailable'}});
 });
 return sent;
}
const item=(description:string,quantity:number|null,rate:number|null,quote:string)=>({description,quantity,unit:'pcs',rate,quote,unclear:false});
// The faked model: it "understands" more as more is said, and honours a spoken correction.
const understood:Voice=sent=>{
 const words=sent.words.toLowerCase(),items=[] as ReturnType<typeof item>[];
 if(words.includes('kurta'))items.push(item('Cotton kurta',words.includes('pandrah')?15:20,450,'bees cotton kurta'));
 if(words.includes('dupatta'))items.push(item('Dupatta',10,null,'das dupatta'));
 return {json:{form:'pe',summary:'',heard:{party_name:words.includes('sharma')?'Sharma Textiles':null,reference:words.includes('214')?'214':null,date:null,not_understood:null,items}}};
};
const say=(page:Page,words:string)=>page.evaluate(words=>(window as any).__say(words),words);
const draft=(page:Page)=>page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:')&&k.includes(':pe:'));return key?JSON.parse(localStorage.getItem(key)!).doc:null;});

test('speak into the purchase form: fields fill after each pause, yellow until looked at, and typed beats spoken',async({page,baseURL})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const all=await setup(page,baseURL!,understood);
 await page.setViewportSize({width:390,height:844});
 await page.goto('/purchase');
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 await expect(page).toHaveURL(/\/purchase\/purchase-entry\?source=manual&draft=[0-9a-f-]+&voice=1/,{timeout:60000});
 const strip=page.getByRole('region',{name:'Speak this purchase'});
 await expect(strip.getByRole('button',{name:'Pause listening'})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Invoice number'})).toHaveValue('');
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/live-1-listening.png`,animations:'disabled'});
 // The same approved form: nothing is renamed or moved.
 await expect(page.getByRole('button',{name:'Add invoice item'})).toBeVisible();await expect(page.getByRole('button',{name:'Save draft',exact:true})).toBeVisible();
 await say(page,'Sharma Textiles bill number 214');
 await expect(page.getByRole('textbox',{name:'Invoice number'})).toHaveValue('214');
 await expect(page.getByRole('textbox',{name:'Invoice number'})).toHaveAttribute('data-voice-heard','true');
 await expect(page.getByRole('button',{name:'Choose supplier'})).toContainText('Sharma Textiles');
 await expect(strip.getByLabel('Last words heard')).toHaveText('Sharma Textiles bill number 214');
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/live-2-supplier.png`,animations:'disabled'});
 // Looking at a field clears its yellow; typing over it makes it the person's.
 await page.getByRole('textbox',{name:'Invoice number'}).fill('TYPED-9');
 await expect(page.getByRole('textbox',{name:'Invoice number'})).not.toHaveAttribute('data-voice-heard','true');
 await say(page,'bees cotton kurta saade char sau ke aur das dupatta');
 await expect.poll(async()=>(await draft(page))?.lines?.length||0).toBe(2);
 await expect(page.getByText('Review purchase',{exact:true})).toBeVisible();
 await expect(strip).toBeVisible();
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/live-3-items.png`,animations:'disabled'});
 await say(page,'nahi pandrah kurta');
 await expect.poll(async()=>(await draft(page))?.lines?.map((l:any)=>[l.name,l.qty,l.rate,Boolean(l.ocrUnresolved)])).toEqual([['Cotton kurta',15,450,false],['Dupatta',10,0,true]]);
 const doc=await draft(page);
 expect(doc.h.bill_no,'typed beats spoken').toBe('TYPED-9');expect(doc.h.supplier_name).toBe('Sharma Textiles');expect(doc.h.purchase_voice_entry).toBe(true);expect(doc.h.purchase_manual_entry).toBe(true);
 expect(all.at(-1)!.words).toBe('Sharma Textiles bill number 214 bees cotton kurta saade char sau ke aur das dupatta nahi pandrah kurta');
 await strip.getByRole('button',{name:'Pause listening'}).click();await expect(strip.getByRole('button',{name:'Start listening'})).toBeVisible();
 expect(errors).toEqual([]);
});
test('a fill that fails says so on the strip and keeps the form as it was',async({page,baseURL})=>{
 await setup(page,baseURL!,()=>({status:503,json:{error:'Voice entry is not set up yet. Enter this by hand.'}}));
 await page.goto('/purchase');
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 const strip=page.getByRole('region',{name:'Speak this purchase'});
 await expect(strip.getByRole('button',{name:'Pause listening'})).toBeVisible({timeout:60000});
 await say(page,'Sharma Textiles bill number 214');
 await expect(strip.getByRole('alert')).toContainText('not set up yet');
 await expect(page.getByRole('textbox',{name:'Invoice number'})).toHaveValue('');
});
test('a purchase opened the usual way has no strip',async({page,baseURL})=>{
 const all=await setup(page,baseURL!,understood);
 await page.goto('/purchase');
 await page.getByRole('button',{name:'New purchase',exact:true}).click();
 await expect(page).toHaveURL(/purchase-entry/,{timeout:60000});
 await expect(page.getByRole('region',{name:'Speak this purchase'})).toHaveCount(0);expect(all).toHaveLength(0);
});

// Sales: speech never adds anything by itself. Each thing heard is shown with matching stock, and a tap adds it.
test('speak a sale: what was heard is listed with matching stock, and a tap adds it to the bill',async({page,baseURL})=>{
 const {initialStore,id,entity:branch,location}=require('../scripts/fixtures/design-fidelity.cjs');
 const store=structuredClone(initialStore),product=store.products[0],visitId=id(9460);
 Object.assign(product,{title:'Fictional cotton kurta',business_product_code:'FIC-K-01',barcode:'FIC-K-01'});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
 await page.addInitScript(({store,words})=>{
  localStorage.setItem('satvaseekr_os_local_data_v1',JSON.stringify(store));
  localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'u-owner',businessId:store.businessGroup.id,source:'development',role:'owner',email:'voice-fixture@example.invalid',name:'Voice fixture'}));
  class Fake{lang='';continuous=false;interimResults=false;onresult:any=null;onerror:any=null;onend:any=null;
   start(){setTimeout(()=>this.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:words}}]}),200);}
   stop(){this.onend?.();}abort(){this.onend?.();}}
  (window as any).SpeechRecognition=Fake;(window as any).webkitSpeechRecognition=Fake;
 },{store,words:'do cotton kurta aur ek silk saree'});
 const searched:string[]=[];let saved:any=null;
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),q=url.searchParams;
  if(url.hostname!==new URL(baseURL!).hostname)return route.abort();
  if(!url.pathname.startsWith('/api/'))return route.continue();
  const send=(json:unknown,status=200)=>route.fulfill({status,json});
  switch(url.pathname){
   case '/api/workspace/bootstrap':return send({user:store.users[0],business:store.businessGroup,entities:store.companyEntities,locations:store.locations,activeEntityId:branch});
   case '/api/sales/drafts':return send({count:0,hasDrafts:false,drafts:[],retained:[],next:null});
   case '/api/capture/profiles':case '/api/visual-decomposition/profiles':return send({profiles:[]});
   case '/api/voice/draft':return send({form:'si',summary:'2 items',reading:null,heard:{party_name:null,reference:null,date:null,not_understood:null,items:[
    {description:'Cotton kurta',quantity:2,unit:'pcs',rate:null,quote:'do cotton kurta',unclear:false},{description:'Silk saree',quantity:1,unit:'pcs',rate:null,quote:'ek silk saree',unclear:false}]}});
   case '/api/sales/catalogue':{
    const words=(q.get('q')||'').toLowerCase();if(words)searched.push(words);
    const item={product,line:{name:'Fictional cotton kurta',code:'FIC-K-01',unit:'pcs',rate:1050,retailRate:1050,priceKnown:true,taxReviewRequired:true,hsn:''},stock:{here:8,elsewhere:0,reserved:0},variants:[{colour:'Navy',size:'M',price:1050,stock:{[location]:8}}]};
    const items=!words||words.includes('kurta')?[item]:[];
    return send({items,total:items.length,catalogueSize:1,categories:[],next:null});}
   case '/api/sales/visits':{
    if(req.method()==='GET')return q.get('id')===visitId&&saved?send(saved):q.has('id')?send({error:'Visit not found'},404):send({visits:[]});
    const data=req.postDataJSON(),now=new Date().toISOString();
    saved={id:data.id,document:data.document,company_entity_id:branch,revision:data.revision+1,status:'active',sale_id:null,total:0,paid:0,fulfilled:false,returned:0,updated_at:now,created_at:saved?.created_at||now,events:[]};
    return send(saved);}
   default:return send({error:'Outside the voice fixture'},404);
  }
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/sales?visit='+visitId);
 await page.getByRole('button',{name:'Speak a sale',exact:true}).click();
 const strip=page.getByRole('region',{name:'Speak this sale'}),waiting=page.getByLabel('Heard items');
 await expect(strip.getByRole('button',{name:'Pause listening'})).toBeVisible();
 // The bill screen stays as it is; what was heard waits as yellow rows above the strip.
 await expect(waiting.getByRole('button',{name:/Cotton kurta · 2 pcs/})).toBeVisible();await expect(waiting.getByRole('button',{name:/Silk saree · 1 pcs/})).toBeVisible();
 expect(saved?.document?.document?.lines?.length||0,'nothing is added before a tap').toBe(0);
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/live-sales-waiting.png`,animations:'disabled'});
 await waiting.getByRole('button',{name:/Silk saree/}).click();
 const list=page.getByRole('dialog',{name:'Choose the stock'});
 await expect(list.getByRole('region',{name:'Silk saree'}).getByText('No matching stock found.')).toBeVisible();
 await list.getByRole('button',{name:/^Done/}).click();
 await waiting.getByRole('button',{name:/Cotton kurta/}).click();
 await list.getByRole('button',{name:'Add to bill Fictional cotton kurta',exact:true}).click();
 await expect(list).toHaveCount(0);
 await expect(waiting.getByText('Added: Fictional cotton kurta')).toBeVisible();
 expect(searched).toEqual(expect.arrayContaining(['cotton kurta','silk saree','saree']));
 await expect.poll(()=>saved?.document?.document?.lines?.map((l:any)=>[l.pid,Number(l.qty)])).toEqual([[product.id,2]]);
 expect(errors).toEqual([]);
});

// Production: a tap opens the usual Add material sheet with that stock chosen, so the planned item and amount are still confirmed there.
test('speak a job issue: tapping heard material opens the usual material sheet with it chosen',async({page,baseURL})=>{
 const fixture=require('../scripts/fixtures/design-fidelity.cjs');
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const plans=fixture.jobs.map((job:any,index:number)=>({...job.orderGroups[0].snapshot,items:job.inputs.map((input:any,i:number)=>({id:fixture.id(600+index*10+i),description:input.name,quantity:input.quantity,unit:input.unit,instructions:{text:'Original approved instruction',version:2,attachmentIds:[]}}))}));
 const stocks=fixture.jobs.flatMap((job:any)=>job.inputs.map((input:any)=>({id:input.stockId,product_id:input.productId,company_entity_id:fixture.entity,location_id:fixture.location,quantity:input.quantity,status:'in_stock',sku:input.code,barcode:input.code,metadata:{unit:input.unit},cost_price:100})));
 const material=fixture.products[0].title as string,permissions={issue:true,receive:true,createWorker:true,account:true,move:true,approveRate:true};
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
 await page.addInitScript(({store})=>{
  localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'u-owner',email:'fixture@example.invalid',name:'Fixture owner',businessId:'demo-palki-2026',role:'owner',source:'development'}));
  if(!localStorage.getItem('satvaseekr_os_local_data_v1'))localStorage.setItem('satvaseekr_os_local_data_v1',JSON.stringify(store));
  class Fake{lang='';continuous=false;interimResults=false;onresult:any=null;onerror:any=null;onend:any=null;
   start(){setTimeout(()=>this.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:'Ramesh ko do piece dena hai'}}]}),200);}
   stop(){this.onend?.();}abort(){this.onend?.();}}
  (window as any).SpeechRecognition=Fake;(window as any).webkitSpeechRecognition=Fake;
 },{store:fixture.initialStore});
 const writes:unknown[]=[];
 await page.route('**/api/**',route=>route.fulfill({json:{}}));
 await page.route('**/api/workspace/bootstrap',route=>route.fulfill({json:{user:{id:'u-owner',role:'owner'},business:fixture.initialStore.businessGroup,entities:fixture.initialStore.companyEntities,locations:fixture.locations,activeEntityId:fixture.entity}}));
 await page.route('**/api/voice/draft',route=>route.fulfill({json:{form:'ji',summary:'Ramesh · 1 item',reading:null,heard:{party_name:'Ramesh',reference:null,date:null,not_understood:null,items:[{description:material,quantity:1,unit:'pcs',rate:null,quote:'do piece',unclear:false}]}}}));
 await page.route('**/api/production/**',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.pathname==='/api/production/home')return route.fulfill({json:{...fixture.production,permissions,jobs:[],stocks,today:'2026-11-18'}});
  if(url.pathname==='/api/production/orders')return route.fulfill({json:{orders:plans,next:null}});
  if(url.pathname==='/api/production/workers/search')return route.fulfill({json:{workers:fixture.workers,next:null}});
  if(url.pathname==='/api/production/stock/search')return route.fulfill({json:{stocks,products:fixture.products,next:null}});
  if(request.method()!=='GET')writes.push(url.pathname);
  return route.fulfill({json:{}});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto(`/production?entity=${fixture.entity}`);
 await page.getByRole('button',{name:'New Job Issue',exact:true}).click();
 const task=page.getByRole('dialog',{name:'Job Issue',exact:true});
 await task.getByRole('textbox',{name:'Find Production Order',exact:true}).click();
 const orders=page.getByRole('dialog',{name:'Select Production Orders',exact:true});
 await orders.getByRole('button',{name:/Cotton kurta.*PRD-101/}).click();
 await orders.getByRole('button',{name:'Add selected orders',exact:true}).click();
 await task.getByRole('button',{name:'Speak a job issue',exact:true}).click();
 const waiting=page.getByLabel('Heard items');
 await expect(page.getByRole('region',{name:'Speak this job issue'}).getByRole('button',{name:'Pause listening'})).toBeVisible();
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/live-production-waiting.png`,animations:'disabled'});
 await waiting.getByRole('button',{name:new RegExp(material)}).click();
 const list=page.getByRole('dialog',{name:'Choose the stock'});
 await expect(list.getByText('Heard for Ramesh.')).toBeVisible();
 await list.getByRole('button',{name:`Choose ${material}`,exact:true}).first().click();
 const sheet=page.getByRole('dialog',{name:'Add material',exact:true});
 await expect(sheet.getByRole('spinbutton',{name:'Send material quantity',exact:true})).toHaveValue('1');
 if(await sheet.getByRole('combobox',{name:'For planned item',exact:true}).count())await sheet.getByRole('combobox',{name:'For planned item',exact:true}).selectOption(plans[0].items[0].id);
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-production-sheet.png`,animations:'disabled'});
 await sheet.getByRole('button',{name:'Add to Job Issue',exact:true}).click();
 await expect(list.getByText(`Added: ${material}`)).toBeVisible();
 await list.getByRole('button',{name:/^Done/}).click();
 await expect(waiting.getByText(`Added: ${material}`)).toBeVisible();
 await expect(task.getByText(material).first()).toBeVisible();
 expect(writes,'speaking and tapping save nothing by themselves').toEqual([]);
 expect(errors).toEqual([]);
});
