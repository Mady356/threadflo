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
  // A recogniser that "hears" the test sentence in two parts, the way a phone does.
  class Fake{lang='';continuous=false;interimResults=false;onresult:any=null;onerror:any=null;onend:any=null;
   start(){const [a,b]=[words.slice(0,30),words.slice(30)];setTimeout(()=>this.onresult?.({resultIndex:0,results:[{isFinal:false,0:{transcript:a}}]}),150);setTimeout(()=>this.onresult?.({resultIndex:0,results:[{isFinal:true,0:{transcript:a+b}}]}),400);}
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
const heardPurchase:Voice=sent=>({json:{form:'pe',summary:'Sharma Textiles · 2 items',heard:{party_name:'Sharma Textiles',reference:null,date:null,not_understood:null,items:[]},
 reading:{voice:true,status:'extracted',document_reference:`voice:${sent.draft}`,confidence:.6,voice_words:sent.words,supplier_name:'Sharma Textiles',invoice_number:'',invoice_date:'',
  line_items:[{raw_description:'Cotton kurta',supplier_code:'',quantity:20,unit:'pcs',rate:450,voice_unclear:false},{raw_description:'Dupatta',supplier_code:'',quantity:10,unit:'pcs',rate:null,voice_unclear:false}]}}});
test('speak a purchase: the mic opens the speaking screen and a draft to check appears',async({page,baseURL})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const all=await setup(page,baseURL!,heardPurchase);
 await page.setViewportSize({width:390,height:844});
 await page.goto('/purchase');
 await expect(page.getByRole('button',{name:'Speak a purchase',exact:true})).toBeVisible();
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-home.png`,animations:'disabled'});
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 const screen=page.getByRole('dialog',{name:'Speak a purchase'});
 await expect(screen.getByLabel('What you said')).toHaveValue(WORDS);
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-speaking.png`,animations:'disabled'});
 await screen.getByRole('button',{name:'Create draft',exact:true}).click();
 await expect(page).toHaveURL(/\/purchase\/purchase-entry\?source=manual&draft=/,{timeout:60000});
 const sent=all[0];expect(all).toHaveLength(1);expect(sent.form).toBe('pe');expect(sent.words).toBe(WORDS);expect(page.url()).toContain(sent.draft);
 await expect.poll(()=>page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:')&&k.includes(':pe:'));const doc=key?JSON.parse(localStorage.getItem(key)!).doc:null;return doc?.lines?.length||0;})).toBe(2);
 const doc=await page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:')&&k.includes(':pe:'))!;return JSON.parse(localStorage.getItem(key)!).doc;});
 expect(doc.h.supplier_name).toBe('Sharma Textiles');expect(doc.h.purchase_voice_entry).toBe(true);expect(doc.h.voice_words).toBe(WORDS);expect(doc.h.purchase_manual_entry).toBe(true);
 expect(doc.lines.map((l:any)=>[l.name,l.qty,l.rate,Boolean(l.ocrUnresolved)])).toEqual([['Cotton kurta',20,450,false],['Dupatta',10,0,true]]);
 expect(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('threadflo:voice:'))),'the hand-off is used once').toBe(false);
 await expect(page.getByText('Sharma Textiles',{exact:true})).toBeVisible();await expect(page.getByText(/· spoken/)).toBeVisible();
 await page.getByText('What you said',{exact:true}).click();await expect(page.getByText(WORDS,{exact:true})).toBeVisible();
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-draft.png`,animations:'disabled'});
 expect(errors).toEqual([]);
});
test('search instead puts the words in the search bar and makes no draft',async({page,baseURL})=>{
 const all=await setup(page,baseURL!,()=>({status:500,json:{}}));
 await page.goto('/purchase');
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 await expect(page.getByLabel('What you said')).toHaveValue(WORDS);
 await page.getByRole('button',{name:'Search instead',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Speak a purchase'})).toHaveCount(0);
 await expect(page.getByPlaceholder('Search supplier or invoice')).toHaveValue(WORDS);
 expect(all).toHaveLength(0);
});
test('a failed draft keeps the words on screen',async({page,baseURL})=>{
 await setup(page,baseURL!,()=>({status:503,json:{error:'Voice entry is not set up yet. Enter this by hand.'}}));
 await page.goto('/purchase');
 await page.getByRole('button',{name:'Speak a purchase',exact:true}).click();
 await expect(page.getByLabel('What you said')).toHaveValue(WORDS);
 await page.getByRole('button',{name:'Create draft',exact:true}).click();
 await expect(page.getByRole('alert').filter({hasText:'not set up yet'})).toBeVisible();
 await expect(page.getByLabel('What you said')).toHaveValue(WORDS);
 await expect(page).toHaveURL(/\/purchase$/);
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
 await expect(page.getByLabel('What you said')).toHaveValue('do cotton kurta aur ek silk saree');
 await page.getByRole('button',{name:'Create draft',exact:true}).click();
 const list=page.getByRole('dialog',{name:'What you said'});
 await expect(list.getByRole('button',{name:'Add to bill Fictional cotton kurta',exact:true})).toBeVisible();
 await expect(list.getByRole('region',{name:'Silk saree'}).getByText('No matching stock found.')).toBeVisible();
 expect(searched).toEqual(expect.arrayContaining(['cotton kurta','silk saree','saree']));
 expect(saved?.document?.document?.lines?.length||0,'nothing is added before a tap').toBe(0);
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-sales-heard.png`,animations:'disabled'});
 await list.getByRole('button',{name:'Add to bill Fictional cotton kurta',exact:true}).click();
 await expect(list.getByText('Added: Fictional cotton kurta')).toBeVisible();
 await list.getByRole('button',{name:'Done · 1 added',exact:true}).click();
 await expect(list).toHaveCount(0);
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
 await expect(page.getByLabel('What you said')).toHaveValue('Ramesh ko do piece dena hai');
 await page.getByRole('button',{name:'Create draft',exact:true}).click();
 const list=page.getByRole('dialog',{name:'What you said'});
 await expect(list.getByText('Heard for Ramesh.')).toBeVisible();
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-production-heard.png`,animations:'disabled'});
 await list.getByRole('button',{name:`Choose ${material}`,exact:true}).first().click();
 const sheet=page.getByRole('dialog',{name:'Add material',exact:true});
 await expect(sheet.getByRole('spinbutton',{name:'Send material quantity',exact:true})).toHaveValue('1');
 if(await sheet.getByRole('combobox',{name:'For planned item',exact:true}).count())await sheet.getByRole('combobox',{name:'For planned item',exact:true}).selectOption(plans[0].items[0].id);
 if(process.env.VOICE_QA_SCREENSHOTS)await page.screenshot({path:`${process.env.VOICE_QA_SCREENSHOTS}/voice-production-sheet.png`,animations:'disabled'});
 await sheet.getByRole('button',{name:'Add to Job Issue',exact:true}).click();
 await expect(list.getByText(`Added: ${material}`)).toBeVisible();
 await list.getByRole('button',{name:'Done · 1 added',exact:true}).click();
 await expect(task.getByText(material).first()).toBeVisible();
 expect(writes,'speaking and tapping save nothing by themselves').toEqual([]);
 expect(errors).toEqual([]);
});
