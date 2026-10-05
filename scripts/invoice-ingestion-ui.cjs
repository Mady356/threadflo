const {chromium,expect}=require('@playwright/test');
(async()=>{
 const base=process.env.INGESTION_QA_URL||'http://127.0.0.1:3144',id=n=>'80000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'}),context=await browser.newContext({viewport:{width:390,height:844}});
 await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:base}]);
 await context.addInitScript(({u,b})=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:u,businessId:b,name:'QA',email:'qa@example.invalid',role:'owner',source:'development'})),{u:id(1),b:id(2)});
 const page=await context.newPage(),errors=[],requests=[];let finalized=false,complete=false;
 page.on('pageerror',e=>errors.push(e.message));
 const target={entity:id(4),mode:'invoice',targetType:'draft',targetId:id(10)};
 const pages=[{id:id(12),pageId:id(12),version:1,url:'/api/capture/assets/'+id(12),name:'invoice.jpg',mime:'image/jpeg'}];
 await page.route('**/api/**',async r=>{
  const p=new URL(r.request().url()).pathname;requests.push({p,m:r.request().method()});
  if(p==='/api/operational/query')return r.fulfill({json:{data:{businessGroup:{id:id(3),name:'QA'},companyEntities:[{id:id(4),name:'Main Store'}],locations:[{id:id(5),company_entity_id:id(4),name:'Main Store'}],parties:[],products:[],itemMasters:[],purchases:[],purchaseLines:[]}}});
  if(p==='/api/workspace/bootstrap')return r.fulfill({json:{business:{id:id(3),name:'QA'},entities:[{id:id(4),name:'Main Store'}],activeEntityId:id(4),user:{id:id(1),role:'owner'},locations:[]}});
  if(p==='/api/vision/documents/reserve')return r.fulfill({json:{id:id(11),sessions:[{id:id(12),pageId:id(12),version:1,uploaded:true}]}});
  if(p==='/api/vision/ingestions/'+id(11)){
   if(r.request().method()==='POST'){finalized=true;return r.fulfill({json:{id:id(11),status:'queued',stage:'waiting_for_worker'}});}
   return r.fulfill({json:{id:id(11),uploadStatus:finalized?'ready':'uploading',extractionStatus:finalized?'processing':'waiting_for_source',stage:'extracting',pages}});
  }
  if(p==='/api/capture/runs/'+id(11))return r.fulfill({json:{id:id(11),status:complete?'completed':'processing',stage:'extracting',result:complete?{status:'extracted',document_reference:id(11),supplier_name:'QA Supplier',invoice_number:'QA-1',invoice_date:'2026-10-04',total:100,line_items:[{supplier_code:'CODE-1',raw_description:'CODE-1',quantity:1,rate:100,gst_rate:0}]}:null}});
  if(p==='/api/capture/assets/'+id(12))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="white"/><text x="20" y="40">QA invoice</text></svg>'});
  return r.fulfill({json:{data:{},rows:[],masters:[]}});
 });
 await page.goto(base+'/purchase',{timeout:120000});
 await page.evaluate(async({ids,target})=>{
  const doc={id:ids[10],form:'pe',h:{company_entity_id:ids[4],date:'2026-10-04',purchase_invoice_upload:ids[11],invoice_ingestion:ids[11]},lines:[],conf:{},history:[]};
  localStorage.setItem(`threadflo:draft:v1:${ids[3]}:${ids[1]}:${ids[4]}:pe:${ids[10]}`,JSON.stringify({savedAt:Date.now(),doc}));
  const request=indexedDB.open('threadflo-purchase-photos-v1',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('photos',{keyPath:'id'}).createIndex('scope','scope');
  const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=reject;});
  const tx=db.transaction('photos','readwrite');tx.objectStore('photos').put({id:ids[11],scope:`${ids[3]}:${ids[1]}:${ids[4]}:${ids[10]}`,lineId:'__invoice__',target,createdAt:Date.now(),status:'failed',error:'Acknowledgement interrupted',invoiceIngestion:ids[11],invoiceFiles:[new File(['original'],'invoice.jpg',{type:'image/jpeg'})]});
  await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject;});db.close();
 },{ids:Array.from({length:15},(_,i)=>id(i)),target});
 await page.goto(base+'/purchase/purchase-entry?draft='+id(10),{timeout:120000});
 await expect(page.getByRole('heading',{name:'Reading invoice…',exact:true})).toBeVisible({timeout:30000});
 await expect(page.getByRole('button',{name:'Retry upload',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Retry upload',exact:true}).click();
 await expect.poll(()=>finalized).toBe(true);
 await page.screenshot({path:'/private/tmp/ingestion-reading-mobile.png'});
 complete=true;
 await expect(page.getByRole('button',{name:'Skip item',exact:true})).toBeVisible({timeout:15000});
 await page.getByRole('button',{name:'Skip item',exact:true}).click();
 await expect(page.getByText('QA-1',{exact:false}).first()).toBeVisible({timeout:15000});
 await page.setViewportSize({width:1280,height:900});await page.screenshot({path:'/private/tmp/ingestion-review-desktop.png'});
 expect(requests.some(r=>r.p==='/api/capture/invoices/start'||r.p==='/api/vision/documents/extract')).toBe(false);
 expect(requests.filter(r=>r.p==='/api/vision/ingestions/'+id(11)&&r.m==='GET').length).toBeGreaterThan(0);
 expect(errors).toEqual([]);expect(await page.locator('[data-nextjs-dialog]').count()).toBe(0);
 console.log('PASS rendered retained-source retry -> server finalize -> reading -> invoice review; mobile/desktop; early read-only ingestion polling; no client extract/start call; no page errors. API writes mocked.');
 await browser.close();
})().catch(e=>{console.error(e);process.exitCode=1;});
