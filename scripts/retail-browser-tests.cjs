/** Actual local app; APIs are fictional route fixtures. SQL/service evidence is in the separate retail and connected suites. */
const {chromium,expect}=require('@playwright/test');
const assert=require('node:assert/strict'),{mkdirSync,writeFileSync}=require('node:fs'),{randomUUID}=require('node:crypto');
const base=process.env.RETAIL_TEST_URL||'http://localhost:3113',out=process.env.RETAIL_TEST_OUTPUT||'/private/tmp/threadflo-retail-qa';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Local isolated server required');
mkdirSync(out,{recursive:true});let browser;
(async()=>{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
 const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
 await ctx.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:base}]);
 await ctx.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'u-owner',email:'qa@example.test',name:'QA Owner',businessId:'bg-main',role:'owner',source:'development'})));
 const page=await ctx.newPage(),errors=[],records=new Map(),pieces=new Map(),colours=['Black','Blue'];let confirms=0;
 page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(120000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==new URL(base).origin||u.pathname.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Unmocked test request blocked'}});return route.continue();});
 await page.route('**/api/capture/profiles**',r=>r.fulfill({json:{profiles:[]}}));
 await page.route('**/api/sales/customer-balance**',r=>r.fulfill({json:{balance:0}}));
 const customers=[{id:randomUUID(),name:'Meera fixture',phone:'9999999000'},{id:randomUUID(),name:'Anaya fixture',phone:'9999999001'}];
 await page.route('**/api/sales/customers**',r=>r.fulfill({json:{customers}}));
 await page.route('**/api/sales/customer-verification',r=>r.fulfill({status:503,json:{error:'Customer verification is not configured. Continue as a walk-in or use authorised staff lookup.'}}));
 await page.route('**/api/retail/colours**',r=>{if(r.request().method()==='POST'){const b=r.request().postDataJSON();colours.push(b.name);return r.fulfill({json:{id:randomUUID(),name:b.name}});}return r.fulfill({json:{colours:colours.map(name=>({name})),canEdit:true}});});
 await page.route('**/api/sales/pieces**',r=>{const u=new URL(r.request().url()),pid=u.searchParams.get('product');if(!pieces.has(pid))pieces.set(pid,[{id:randomUUID(),barcode:'UF-FIXTURE-'+pieces.size,productId:pid,quantity:1,colour:'',revision:0,unit:'pcs',serialized:true}]);return r.fulfill({json:{pieces:pieces.get(pid),hasMore:false}});});
 await page.route('**/api/sales/visits**',async route=>{
  const req=route.request(),u=new URL(req.url());if(req.method()==='GET'){const id=u.searchParams.get('id');return route.fulfill({status:id&&!records.has(id)?404:200,json:id?(records.get(id)||{error:'Not found'}):{visits:[...records.values()].filter(v=>v.customer_id===u.searchParams.get('customer')&&v.status==='active')}});}
  const b=req.postDataJSON(),old=records.get(b.id);if(old?.events.some(e=>e.id===b.eventId))return route.fulfill({json:old});
  if(old&&b.revision!==old.revision)return route.fulfill({status:409,json:{error:'Revision conflict'}});
  const v=b.document||old.document,record={...old,id:b.id,document:v,company_entity_id:v.document.h.company_entity_id,location_id:v.document.h.godown,customer_id:v.document.h.party||null,revision:(old?.revision||0)+1,status:b.action==='confirm'?'confirmed':old?.status||'active',sale_id:null,total:0,paid:0,returned:0,fulfilled:true,updated_at:new Date().toISOString(),created_at:old?.created_at||new Date().toISOString(),events:[...(old?.events||[]),{id:b.eventId,kind:b.action,created_at:new Date().toISOString()}]};
  if(b.action==='confirm'){confirms++;record.sale_id=randomUUID();record.total=v.document.lines.reduce((n,l)=>n+Number(l.rate)*Number(l.qty),0);record.paid=record.total;record.lines=v.document.lines.map(l=>({id:l.id,snapshot:l,quantity:Number(l.qty),total:Number(l.rate),handed:1,returned:0}));record.receipts=v.payments.map(p=>({...p,status:'staff_recorded'}));}
  records.set(b.id,record);
  if(b.action==='confirm')return route.fulfill({status:503,json:{error:'Simulated lost response after save'}});
  return route.fulfill({json:record});
 });
 await page.goto(base+'/sales',{waitUntil:'domcontentloaded'});await page.locator('.sv-products').waitFor({timeout:60000});await page.evaluate(()=>document.fonts.ready);
 await page.screenshot({path:out+'/sales-inventory-390.png'});
 assert.equal(await page.getByRole('heading',{name:'Sales',exact:true}).count(),1);
 assert.equal(await page.locator('.tf-tabbar .tf-tab').count(),5);
 const primary=await page.getByRole('button',{name:'Cart',exact:true}).evaluate(e=>({background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color}));assert.deepEqual(primary,{background:'rgb(139, 158, 196)',color:'rgb(26, 26, 46)'});
 const card=page.locator('.sv-product').filter({has:page.locator('button[aria-label^="Add "]:enabled')}).first();await card.locator('button[aria-label^="Add "]').click();await page.getByRole('heading',{name:'Select piece or lot',exact:true}).waitFor();
 await page.getByRole('button',{name:/UF-FIXTURE/}).click();await page.getByRole('heading',{name:'Choose colour',exact:true}).waitFor();await page.screenshot({path:out+'/sales-piece-colour-390.png'});
 await page.getByRole('button',{name:'Add colour',exact:true}).click();await page.getByLabel('Name',{exact:true}).fill('Wine');await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Test denial','NotAllowedError');};});await page.getByRole('button',{name:'Add photo',exact:true}).click();await page.getByRole('dialog',{name:'Capture product',exact:true}).waitFor();await page.locator('.gpc').getByRole('button',{name:'Close',exact:true}).click();await expect(page.getByLabel('Name',{exact:true})).toHaveValue('Wine');await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await page.getByRole('button',{name:'Blue',exact:true}).click();assert.equal(await page.getByRole('dialog').count(),0);
 await page.getByRole('button',{name:/^Cart/}).click();await page.locator('.retail-cart-line').waitFor();await page.screenshot({path:out+'/sales-cart-390.png'});await page.waitForURL(url=>url.searchParams.has('visit'));const visitId=new URL(page.url()).searchParams.get('visit');
 await page.getByRole('button',{name:'Save visit',exact:true}).click();await expect.poll(()=>records.get(visitId)?.document.document.lines.length).toBe(1);
 await page.reload();await page.locator('.retail-cart-line').waitFor();assert.equal(await page.locator('.retail-cart-line').count(),1);
 for(const [width,height] of [[360,844],[412,844],[1440,1000],[390,490]]){await page.setViewportSize({width,height});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'page overflow '+width);const f=await page.locator('.sv-footer').boundingBox();assert(f.y+f.height<=height-76+2,'dock hidden behind navigation '+width);await page.screenshot({path:out+`/cart-${width}x${height}.png`});}
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'Customer sign-in',exact:true}).click();assert.equal(await page.getByRole('checkbox').isChecked(),false);await page.getByLabel('Mobile number',{exact:true}).fill('9999999000');await page.getByRole('button',{name:'Send code',exact:true}).click();await page.getByRole('alert').filter({hasText:'not configured'}).waitFor();await page.screenshot({path:out+'/customer-provider-unavailable.png'});
 await page.getByRole('button',{name:'Staff customer lookup',exact:true}).click();await page.getByRole('button',{name:/Meera fixture/}).click();await expect(page.locator('.sv-customer')).toContainText('Meera fixture');assert.equal(await page.locator('.retail-cart-line').count(),1,'guest cart retained');
 await page.getByRole('button',{name:/Meera fixture/}).click();await page.getByRole('button',{name:'Switch customer',exact:true}).click();await page.getByRole('button',{name:'Staff customer lookup',exact:true}).click();await page.getByRole('button',{name:/Anaya fixture/}).click();await expect(page.locator('.sv-customer')).toContainText('Anaya fixture',{timeout:15000}).catch(async e=>{console.error('SWITCH',page.url(),await page.locator('body').innerText());throw e;});assert.equal(await page.locator('.retail-cart-line').count(),0,'customer switch clears cart');assert.equal(records.get(visitId).document.document.lines.length,1,'old shopper cart saved');
 await page.goto(base+'/sales?visit='+visitId);await page.locator('.retail-cart-line').waitFor();await page.getByRole('button',{name:'Checkout',exact:true}).click();await page.getByRole('heading',{name:'Payment',exact:true}).waitFor();await page.screenshot({path:out+'/sales-payment-390.png'});
 await page.getByRole('button',{name:'Confirm and record',exact:true}).click();await page.getByRole('button',{name:'Check saved result',exact:true}).first().waitFor();await page.reload();await page.getByRole('heading',{name:'Sale',exact:true}).waitFor();assert.equal(confirms,1,'lost response did not repost');
 assert.deepEqual(errors,[]);writeFileSync(out+'/results.json',JSON.stringify({result:'PASS',fixtures:true,primary,confirms,visits:records.size,errors,checks:['inventory-first','exact-piece-and-staged-colour','server-backed-reload','360/390/412/desktop/keyboard-height','provider-unavailable','staff-customer-path','guest-attachment','customer-switch-isolation','lost-response-recovery']},null,2));console.log('PASS retail actual-app browser checks: '+out);
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>browser?.close());
