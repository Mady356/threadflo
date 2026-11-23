/* Actual operational routes at 390x844. Fictional HTTP fixtures test UI state,
 * not database safety (the companion SQL/native-API suites own that proof).
 * Browser plugin/skill not available; use the existing Playwright installation. */
const {chromium,expect}=require('@playwright/test');
const assert=require('node:assert/strict');
const {mkdirSync,writeFileSync}=require('node:fs');
const {id,entity,location,initialStore,locations}=require('./fixtures/design-fidelity.cjs');
const base=process.env.FINAL_TEST_BASE||'http://localhost:3198',out=process.env.DESIGN_TEST_OUT||'/private/tmp/threadflo-sales-v2-qa/worklist-states';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));mkdirSync(out,{recursive:true});
const active=id(1000),meera=id(1001),walkin=id(1002),customer=id(950),scope=`demo-palki-2026:u-owner:${entity}`;
const results=[],errors=[],consoleErrors=[],expectedConsole=[],writes=[],measures={};let outageTest=false;
const store=structuredClone(initialStore);
store.media=[{id:id(900),product_id:store.products[0].id,media_type:'image',purpose:'product_photo',media_url:'/visual-decomposition/kurta_front.png'}];
function line(index,qty=1){const p=store.products[index];return{id:id(1100+index),pid:p.id,name:p.title,code:p.business_product_code,itemMasterId:p.item_master_id,photo:index===0?'/visual-decomposition/kurta_front.png':undefined,qty,rate:p.price,unit:'pcs',disc:0,variant:`${p.colour} · ${p.metadata.size}`,requestedColour:p.colour,requestedSize:p.metadata.size,handover:'Take now',handoverExplicit:false};}
function visit(key,lines=[],name='',parked=false){return{id:key,revision:1,status:'active',createdAt:'2026-11-20T05:45:00Z',updatedAt:'2026-11-20T05:45:00Z',operator:'Fictional operator',document:{id:key,form:'si',h:{retail_workflow_version:1,company_entity_id:entity,godown:location,from:location,party:name?customer:'',customer_name:name,mobile:'',date:'2026-11-23',acc_date:'2026-11-23',sale_type:'Retail',tax_inclusive:true,draft_state:parked?'parked':'active'},lines,conf:{},history:[]},context:{buyingFor:'',age:'',occasion:'',budget:'',note:''},reactions:{},requests:[],filters:{query:'',category:'',occasion:'',liked:false,maxPrice:''},view:'items',scroll:0,payments:[],noPurchaseReason:''};}
const total=v=>v.document.lines.reduce((n,l)=>n+l.qty*l.rate,0),record=v=>({id:v.id,revision:v.revision,status:v.status,company_entity_id:entity,document:structuredClone(v),updated_at:v.updatedAt,total:total(v),paid:0,returned:0,events:[]});
let visits,orderFailure=false,draftFailure=0,visitFailure=0,holdDrafts=null;
const order=(n,name,qty,fulfilment='Ready')=>({id:id(1200+n),entity,reference:`SO-205${n}`,revision:1,status:'open',customer:{id:customer,name,phone:''},neededBy:'2026-11-28',lines:[{id:id(1300+n),kind:fulfilment==='Ready'?'ready':'custom',productId:store.products[0].id,name:'Cotton kurta',code:'CK18',colour:'Navy',size:'M',quantity:qty,unit:'pcs',estimatedRate:1050,fulfilment,invoiced:0,cancelled:0}]});
const orders=[order(6,'Meera Textiles',6),order(7,'Kavya Shah',10,'Make'),order(8,'Riya Sen',2,'Source')];
const summaries=Object.fromEntries(orders.map((o,i)=>[o.id,{ordered:o.lines[0].quantity,invoiced:0,remaining:o.lines[0].quantity,quantities:{pcs:o.lines[0].quantity},needsProduction:i===1?10:0,needsPurchase:i===2?2:0,readyToInvoice:i===0,awaitingFulfilment:i!==0,planned:i===1?6:0,unplanned:i===1?4:0}]));
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});try{
 const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
 await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:base}]);
 await context.addInitScript(({store})=>{localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'u-owner',businessId:'demo-palki-2026',name:'Fictional operator',email:'fixture@example.invalid',role:'owner',source:'development'}));localStorage.setItem('satvaseekr_os_local_data_v1',JSON.stringify(store));},{store});
 const page=await context.newPage();page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(120000);
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(['error','warning'].includes(m.type()))(outageTest?expectedConsole:consoleErrors).push(m.text());});
 await page.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());if(url.origin!==base)return route.abort();if(!url.pathname.startsWith('/api/'))return route.continue();const respond=(json,status=200)=>route.fulfill({json,status});
  if(request.method()!=='GET')writes.push({url:url.pathname,body:request.postDataJSON()});
  if(url.pathname==='/api/workspace/bootstrap')return respond({user:{id:'u-owner',role:'owner'},business:store.businessGroup,entities:store.companyEntities,locations,activeEntityId:entity});
  if(url.pathname==='/api/sales/visits'){
   if(visitFailure&&request.method()==='GET')return respond({error:'Fictional scope denial'},visitFailure);
   if(request.method()==='GET'){const key=url.searchParams.get('id');if(!visits.has(key))visits.set(key,record(visit(key)));return respond(visits.get(key));}
   const b=request.postDataJSON(),old=visits.get(b.id),v=structuredClone(b.document);assert.equal(b.action,'save','Browsing/draft flows must never issue invoices or money');v.revision=(old?.revision||0)+1;v.updatedAt=new Date().toISOString();const next={...record(v),events:[...(old?.events||[]),{id:b.eventId,kind:'save'}]};visits.set(v.id,next);return respond(next);
  }
  if(url.pathname==='/api/sales/drafts'){
   if(holdDrafts)await holdDrafts;
   if(draftFailure)return respond({error:'Fictional draft service unavailable'},draftFailure);
   if(request.method()==='POST'){const b=request.postDataJSON(),r=visits.get(b.id);assert.equal(b.action,'rename');assert(r);const actualCustomer=r.document.document.h.customer_name;r.document.document.h.draft_name=b.name;r.revision++;r.document.revision=r.revision;r.updated_at=new Date().toISOString();assert.equal(r.document.document.h.customer_name,actualCustomer);return respond({draft:r});}
   const q=(url.searchParams.get('q')||'').toLowerCase(),exclude=url.searchParams.get('exclude'),discarded=url.searchParams.get('discarded')==='1';
   const rows=[...visits.values()].filter(r=>r.id!==exclude&&r.status===(discarded?'discarded':'active')&&(discarded||r.document.document.h.draft_state==='parked')&&(!q||`${r.document.document.h.draft_name||''} ${r.document.document.h.customer_name||''}`.toLowerCase().includes(q))).sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
   const retained=(url.searchParams.get('retained')||'').split(',').flatMap(key=>{const r=visits.get(key);return r?[{id:r.id,status:r.status,revision:r.revision,updated_at:r.updated_at,draft_state:r.document.document.h.draft_state}]:[];});
   return respond({drafts:url.searchParams.get('counts')==='1'?[]:rows,count:rows.length,hasDrafts:rows.length>0,next:null,retained});
  }
  if(url.pathname==='/api/sales/orders'){
   if(orderFailure)return respond({error:'Fictional worklist unavailable'},503);
   if(url.searchParams.has('id'))return respond({order:orders.find(o=>o.id===url.searchParams.get('id')),revisions:[]});
   const f=JSON.parse(url.searchParams.get('filters')||'{}'),q=(url.searchParams.get('q')||'').toLowerCase();
   let rows=orders.filter(o=>!q||`${o.reference} ${o.customer.name}`.toLowerCase().includes(q));
   if(f.work?.length)rows=rows.filter(o=>f.work.some(w=>w==='production'?summaries[o.id].needsProduction>0:w==='purchase'?summaries[o.id].needsPurchase>0:w==='ready'?summaries[o.id].readyToInvoice:summaries[o.id].awaitingFulfilment));
   if(f.customer)rows=rows.filter(o=>o.customer.name.toLowerCase().includes(f.customer.toLowerCase()));
   if(f.sort==='customer')rows.sort((a,b)=>a.customer.name.localeCompare(b.customer.name));else if(f.sort==='oldest')rows.reverse();
   return respond({orders:rows,summaries,total:rows.length,next:null});
  }
  if(url.pathname.match(/^\/api\/products\/[^/]+\/passport\/views\//))return route.fulfill({path:process.cwd()+'/public/visual-decomposition/kurta_front.png',contentType:'image/png'});
  if(url.pathname.match(/^\/api\/products\/[^/]+\/passport$/))return respond({gallery:[1,2,3].map(n=>({display:`${url.pathname}/views/${n}`}))});
  return respond({});
 });
 async function reset(lines=[],name='',parkedCount=2){
  visits=new Map([[active,record(visit(active,lines,name))]]);if(parkedCount){visits.set(meera,record(visit(meera,[line(0,2),line(2)],'Meera Textiles',true)));if(parkedCount>1)visits.set(walkin,record(visit(walkin,[line(0,2)],'',true)));}
  orderFailure=false;draftFailure=0;visitFailure=0;await page.goto(base+'/sales?visit='+active);await page.evaluate(()=>{for(const key of Object.keys(localStorage))if(key.startsWith('threadflo:sales:')||key.startsWith('threadflo:sales-draft'))localStorage.removeItem(key);sessionStorage.clear();});await page.reload();await expect(page.getByRole('button',{name:'Add Cotton kurta',exact:true})).toBeVisible();
 }
 async function shot(node){await expect(page).toHaveTitle(/Threadflo/i);await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();return document.fonts.ready;});await page.locator('.tf-app img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode().catch(()=>{}))));
  assert.equal(await page.locator('nextjs-portal [data-nextjs-dialog-overlay]').count(),0,'No framework error overlay (the development indicator itself is not an error)');assert(await page.title());assert(new URL(page.url()).pathname.startsWith('/sales'));assert((await page.locator('.tf-app').innerText()).trim().length>20);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth?[...document.querySelectorAll('.tf-app *')].flatMap(e=>{const r=e.getBoundingClientRect();return r.right>innerWidth+1?[{tag:e.tagName,cls:e.className,x:r.x,w:r.width,text:e.textContent?.slice(0,80)}]:[];}):[]);assert.deepEqual(overflow,[],'No horizontal overflow: '+node);
  measures[node]=await page.evaluate(()=>Object.fromEntries(['.tf-home-header','.tf-task-header','.sales-v2-draft-row','.sales-v2-order-options .tf-sheet','.sales-v2-sale-guard .tf-sheet','.sales-v2-product-photo','.wf-catalogue-card','.sv-footer','.sv-footer > .tf-button','.sales-v2-draft-rename .tf-sheet'].flatMap(s=>{const e=document.querySelector(s);if(!e)return[];const r=e.getBoundingClientRect(),c=getComputedStyle(e);return[[s,{x:r.x,y:r.y,w:r.width,h:r.height,font:c.fontFamily,size:c.fontSize,padding:c.padding}]];})));
  await page.screenshot({path:`${out}/${node.replace(':','-')}.png`,animations:'disabled'});results.push({node,url:page.url(),viewport:page.viewportSize()});
 }
 // Independent native states share real components rather than cloned pages.
 await reset();await expect(page.getByRole('button',{name:'Drafts (2)',exact:true})).toBeVisible();await shot('2440:7389');await shot('2445:6759');
 await reset([line(0,2)]);await shot('2440:6171');
 await page.getByRole('button',{name:/View cart/}).click();await expect(page.getByRole('heading',{name:'Cart',exact:true})).toBeVisible();await shot('2441:6563');await page.getByRole('button',{name:'Close cart',exact:true}).click();
 await page.getByRole('button',{name:'New sale',exact:true}).click();await expect(page.getByRole('heading',{name:'Start a new sale?',exact:true})).toBeVisible();await shot('2440:7809');await page.getByRole('button',{name:'Keep current sale',exact:true}).click();await expect(page.getByRole('button',{name:/View cart/})).toContainText('2');
 await page.getByRole('button',{name:'Drafts (2)',exact:true}).click();await expect(page.getByRole('heading',{name:'Draft Sales',exact:true})).toBeVisible();await shot('2445:6854');
 await page.getByRole('button',{name:'Resume Meera Textiles',exact:true}).click();await expect(page.getByRole('heading',{name:'Resume Meera Textiles’s draft?',exact:true})).toBeVisible();await shot('2445:6643');await page.getByRole('button',{name:'Keep current sale',exact:true}).click();assert(new URL(page.url()).searchParams.get('visit')===active);
 await reset([line(0,2)],'Aditi Sharma');await shot('2440:7494');
 await reset([line(0,2),line(2)],'Meera Textiles',1);await shot('2440:7599');
 await reset([], '',0);await page.getByLabel('Search sales inventory',{exact:true}).fill('lehenga');await expect(page.getByText('No matching products',{exact:true})).toBeVisible();await shot('2440:7704');await page.getByRole('button',{name:/Clear search/}).click();await expect(page.getByRole('button',{name:'Add Cotton kurta',exact:true})).toBeVisible();
 await reset();await page.getByRole('button',{name:'Drafts (2)',exact:true}).click();await expect(page.getByText('2 saved drafts',{exact:true})).toBeVisible();await shot('2440:6615');
 await page.getByRole('button',{name:'Rename Meera Textiles',exact:true}).click();await shot('2445:6604');await page.getByLabel('Draft name',{exact:true}).fill('Meera — wedding');await page.getByRole('button',{name:'Save name',exact:true}).click();await expect(page.getByRole('button',{name:'Resume Meera — wedding',exact:true})).toBeVisible();await shot('2446:6930');assert.equal(visits.get(meera).document.document.h.customer_name,'Meera Textiles');
 await page.getByLabel('Search draft or customer',{exact:true}).fill('Meera');await expect(page.getByText('1 matching draft',{exact:true})).toBeVisible();await shot('2445:6617');
 await reset([], '',0);await page.goto(base+'/sales/drafts');await expect(page.getByText('No saved drafts yet',{exact:true})).toBeVisible();await shot('2445:6630');
 await reset();await page.getByRole('button',{name:'Drafts (2)',exact:true}).click();await page.getByRole('button',{name:'Resume Meera Textiles',exact:true}).click();await expect(page.getByRole('button',{name:/View cart/})).toContainText('3');await expect(page.getByRole('button',{name:'Drafts (1)',exact:true})).toBeVisible();assert.equal(await page.getByRole('heading',{name:/Resume .*draft/}).count(),0);await shot('2441:6767');await shot('2445:6867');
 await reset();await page.getByRole('button',{name:'Drafts (2)',exact:true}).click();await page.getByRole('button',{name:/Resume Walk-in/}).click();await expect(page.getByRole('button',{name:'Drafts (1)',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:/View cart/})).toContainText('2');await shot('2448:6894');
 await reset([line(0,2)]);await page.getByRole('button',{name:'New sale',exact:true}).click();await page.getByRole('button',{name:'Save draft & start new sale',exact:true}).click();await expect(page.getByRole('button',{name:'Drafts (3)',exact:true})).toBeVisible();assert.equal(visits.get(active).document.document.h.draft_state,'parked');await shot('2448:7022');await page.getByRole('button',{name:'Drafts (3)',exact:true}).click();await expect(page.getByText('3 saved drafts',{exact:true})).toBeVisible();await shot('2448:7118');
 await reset([line(0,2)]);await page.getByRole('button',{name:'View Cotton kurta',exact:true}).click();await expect(page.getByRole('region',{name:'Product details',exact:true})).toBeVisible();await expect(page.getByText('1 of 3 photos',{exact:true})).toBeVisible();await shot('2440:6893');await page.getByRole('button',{name:'Photo 1 of 3; next photo',exact:true}).click();await expect(page.getByText('2 of 3 photos',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Use 2 in cart',exact:true}).click();await expect(page.getByRole('button',{name:/View cart/})).toContainText('2');
 await page.goto(base+'/sales/orders');await expect(page.getByText('SO-2056 ›',{exact:true})).toBeVisible();await shot('2440:6579');await page.getByRole('button',{name:'Filter Sales Orders',exact:true}).click();await shot('2446:6874');await page.getByRole('button',{name:'Needs production',exact:true}).click();await shot('2445:6581');await page.getByRole('button',{name:'Show matching orders',exact:true}).click();await expect(page.getByText('10 needed · 6 planned · 4 unplanned',{exact:true})).toBeVisible();await shot('2440:6597');
 await page.getByRole('button',{name:'Sort Sales Orders',exact:true}).click();await shot('2448:6999');await page.getByRole('button',{name:'Customer name A–Z',exact:true}).click();await page.keyboard.press('Escape');assert.equal(JSON.parse(await page.evaluate(key=>sessionStorage.getItem(key),`threadflo:sales-worklist:v1:${scope}`)).sort,'newest');await page.getByRole('button',{name:'Sort Sales Orders',exact:true}).click();await page.getByRole('button',{name:'Oldest first',exact:true}).click();await page.getByRole('button',{name:'Apply sort',exact:true}).click();
 await page.getByRole('button',{name:'Filter Sales Orders',exact:true}).click();await page.getByRole('button',{name:/Any date/}).click();await page.getByLabel('Order date from',{exact:true}).fill('2026-11-23');await page.getByLabel('Order date to',{exact:true}).fill('2026-11-01');await expect(page.getByRole('button',{name:'Show matching orders',exact:true})).toBeDisabled();await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Remove Needs production filter',exact:true}).click();await expect(page.getByText('SO-2056 ›',{exact:true})).toBeVisible();
 await page.setViewportSize({width:320,height:720});await shot('orders-320');await page.getByRole('button',{name:'Filter Sales Orders',exact:true}).click();await shot('orders-filter-320');await page.keyboard.press('Escape');
 assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[],'No console errors or warnings in successful journeys');
 await page.setViewportSize({width:390,height:844});
 // Failure states use the same operational pages, with explicit expected HTTP
 // failures. Retained data is visible during outages, never on scope denial.
 await reset();outageTest=true;let release;holdDrafts=new Promise(resolve=>{release=resolve;});
 await page.goto(base+'/sales/drafts');await expect(page.getByText('Loading draft sales…',{exact:true})).toBeVisible();await shot('drafts-loading');holdDrafts=null;release();await expect(page.getByText('2 saved drafts',{exact:true})).toBeVisible();
 await page.evaluate(({scope,v})=>localStorage.setItem(`threadflo:sales:v3:${scope}:${v.id}`,JSON.stringify(v)),{scope,v:visit(meera,[line(0,2)],'Meera Textiles',true)});
 draftFailure=503;await page.reload();await expect(page.getByRole('alert').filter({hasText:'Fictional draft service unavailable'})).toBeVisible();await expect(page.getByRole('button',{name:'Resume Meera Textiles',exact:true})).toBeVisible();await shot('drafts-outage-retained');draftFailure=0;await page.getByRole('button',{name:'Reload drafts',exact:true}).click();await expect(page.getByText('2 saved drafts',{exact:true})).toBeVisible();
 draftFailure=403;await page.reload();await expect(page.getByRole('alert').filter({hasText:'Fictional draft service unavailable'})).toBeVisible();assert.equal(await page.getByRole('button',{name:'Resume Meera Textiles',exact:true}).count(),0);await shot('drafts-scope-denied');draftFailure=0;
 await page.evaluate(({scope,v})=>localStorage.setItem(`threadflo:sales:v3:${scope}:${v.id}`,JSON.stringify(v)),{scope,v:visit(active,[line(0,2)],'Secret retained customer')});visitFailure=403;await page.goto(base+'/sales?visit='+active);await expect(page.getByText('Sale unavailable',{exact:true})).toBeVisible();await expect(page.getByText('Secret retained customer',{exact:true})).toHaveCount(0);assert.equal(await page.getByRole('button',{name:/View cart/}).count(),0);await shot('visit-scope-denied');visitFailure=0;
 orderFailure=true;await page.goto(base+'/sales/orders');await expect(page.getByRole('alert').filter({hasText:'Fictional worklist unavailable'})).toBeVisible();await shot('orders-error');orderFailure=false;await page.getByRole('button',{name:'Retry',exact:true}).click();await expect(page.getByText('SO-2056 ›',{exact:true})).toBeVisible();
 await page.getByLabel('Search Sales Orders',{exact:true}).fill('no such order');await expect(page.getByText('No matching Sales Orders.',{exact:true})).toBeVisible();await shot('orders-no-results');
 assert.deepEqual(errors,[],'Handled HTTP failures never cause uncaught app errors');assert(expectedConsole.every(message=>/Failed to load resource: the server responded with a status of (403|503)/.test(message)),'Only the deliberately injected HTTP errors are expected: '+expectedConsole.join('\n'));
 assert.equal(new Set(results.filter(r=>r.node.includes(':')).map(r=>r.node)).size,26,'Every Section 1 native frame has a captured operational state');
 writeFileSync(out+'/results.json',JSON.stringify({scope:'actual-route fictional HTTP fixtures; SQL tested separately',results,measures,errors,consoleErrors,expectedConsole,writes:writes.map(w=>({url:w.url,action:w.body.action}))},null,2));
 console.log('PASS 26 native Section 1 state captures, cart preservation, save-first guards, direct empty-cart resume, parked counts, customer-safe rename, search, gallery, staged filters/sort/date guard and 320px overflow. '+out);
 await context.close();
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
