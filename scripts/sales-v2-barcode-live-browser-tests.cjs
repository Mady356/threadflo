/* Browser -> real Next route -> disposable native PostgreSQL. No fulfilment,
 * catalogue, reservation or invoice endpoint is mocked. Development actor
 * adapter, not a hosted Supabase JWT acceptance test. Browser plugin absent. */
const { chromium, expect: baseExpect } = require('@playwright/test');
const expect = baseExpect.configure({ timeout: 60000 });
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdirSync, writeFileSync } = require('node:fs');
const { Pool } = require('pg');
const { initialStore } = require('./fixtures/design-fidelity.cjs');
const database=process.env.THREADFLO_SALES_TEST_DATABASE_URL||'', parsed=new URL(database), token=process.env.THREADFLO_SALES_TEST_TOKEN;
assert(['127.0.0.1','localhost'].includes(parsed.hostname) && /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(parsed.pathname));assert(token);
const base=process.env.SALES_API_TEST_BASE||'http://localhost:3199',out='/private/tmp/threadflo-sales-v2-qa/barcode-live';
assert(['127.0.0.1','localhost'].includes(new URL(base).hostname));mkdirSync(out,{recursive:true});
const id=n=>`20000000-0000-4000-8000-${String(n).padStart(12,'0')}`,actor=id(1),business=id(2),group=id(3),entity=id(4),location=id(5),customer=id(6),product=id(7);
(async()=>{
 const db=new Pool({connectionString:database});let browser;
 try {
  assert.equal((await db.query('select name from company_entities where id=$1',[entity])).rows[0]?.name,'API fixture shop');
  const orderId=randomUUID(), lineId=randomUUID(), sourceId=randomUUID(), prefix=`BARCODE-QA-${randomUUID()}`;
  await db.query(`insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata)
   select gen_random_uuid(),$1,1,$2,$3,'in_stock',$4||'-'||n,1050,'{"unit":"pcs","physicalIdentityVersion":1,"pieceColour":"Navy","pieceSize":"M","pieceRevision":0}' from generate_series(1,205) n`,[product,entity,location,prefix]);
  const target=(await db.query('select id,barcode from inventory_units where barcode like $1 order by id desc limit 1',[prefix+'%'])).rows[0];
  const headers={'Content-Type':'application/json','x-sales-test-token':token,cookie:'satvaseekr_dev_auth=1'};
  const call=async(path,body,authenticated=true)=>{const response=await fetch(base+path,{method:body?'POST':'GET',headers:authenticated?headers:{},body:body?JSON.stringify(body):undefined});return {status:response.status,body:await response.json()};};
  const demand={id:orderId,entity,revision:0,status:'open',customer:{id:customer,name:'Aditi API fixture',phone:'9999991234'},neededBy:'',lines:[
   {id:lineId,kind:'ready',productId:product,name:'API cotton kurta',code:'API-CK18',colour:'Navy',size:'M',quantity:1,unit:'pcs',estimatedRate:1050,fulfilment:'Ready',instructions:'',instructionVersion:1,invoiced:0,cancelled:0},
   {id:sourceId,kind:'custom',name:'Later sourced kurta',code:'REF',colour:'Maroon',quantity:1,unit:'pcs',estimatedRate:1050,fulfilment:'Source',instructions:'',instructionVersion:1,invoiced:0,cancelled:0},
  ]};
  let response=await call('/api/sales/orders',{entity,operation:randomUUID(),action:'save',order:demand});assert.equal(response.status,200,JSON.stringify(response.body));
  const path=`/api/sales/fulfilment?entity=${entity}&order=${orderId}`;
  const initial=(await call(path)).body;assert(initial.hasMore);assert(!initial.pieces.some(piece=>piece.id===target.id),'Target beyond initial page');
  assert.equal((await call(path+`&line=${lineId}&barcode=${target.barcode}`,undefined,false)).status,401);
  assert.equal((await call(path+`&line=${lineId}&barcode=missing`)).body.status,'not_found');
  const before=Number((await db.query('select count(*) n from sales_order_reservations where order_id=$1',[orderId])).rows[0].n);
  const read=await call(path+`&line=${lineId}&barcode=${target.barcode}`);assert.equal(read.body.piece.id,target.id);assert(!JSON.stringify(read.body).includes('cost_price'));
  assert.equal(Number((await db.query('select count(*) n from sales_order_reservations where order_id=$1',[orderId])).rows[0].n),before);
  const store=structuredClone(initialStore);store.businessGroup={id:'demo-palki-2026',name:'API fixture shop',is_demo:true};
  store.companyEntities=[{id:entity,name:'API fixture shop',business_group_id:group,gstin:'27AAACF1234A1Z3'}];store.locations=[{id:location,name:'API Godown',company_entity_id:entity,location_type:'store'}];store.activeEntityId=entity;store.activeUserId=actor;store.users=[{id:actor,name:'Fictional API owner',role:'owner',default_company_entity_id:entity}];store.products=[{...store.products[0],id:product,title:'API cotton kurta',business_product_code:'API-CK18',current_entity_id:entity,origin_entity_id:entity,price:1050}];store.itemMasters=[];store.inventoryUnits=[];
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});const context=await browser.newContext({viewport:{width:390,height:844},extraHTTPHeaders:{'x-sales-test-token':token},reducedMotion:'reduce'});
  await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:base}]);
  await context.addInitScript(({store,actor,business})=>{localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:actor,businessId:business,name:'Fictional API owner',email:'fixture@example.invalid',role:'owner',source:'development'}));localStorage.setItem('satvaseekr_os_local_data_v1',JSON.stringify(store));},{store,actor,business});
  const page=await context.newPage(),errors=[],consoleErrors=[],httpFailures=[],lookups=[],reserves=[];page.setDefaultTimeout(45000);page.setDefaultNavigationTimeout(120000);page.on('pageerror',e=>errors.push(e.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
  page.on('response',response=>{if(response.status()>=400){const u=new URL(response.url());httpFailures.push({status:response.status(),path:u.pathname});}});
  page.on('request',req=>{if(req.url().includes('/api/sales/fulfilment?')&&req.url().includes('barcode='))lookups.push(req.url());if(req.url().endsWith('/api/sales/fulfilment')&&req.method()==='POST')reserves.push(req.postDataJSON());});
  await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!==base)return route.abort();
   if(u.pathname==='/api/workspace/bootstrap')return route.fulfill({json:{user:{id:actor,role:'owner'},business:store.businessGroup,entities:store.companyEntities,locations:store.locations,activeEntityId:entity}});
   if(u.pathname==='/api/item-naming')return route.fulfill({json:{rule:{version:2,fields:['design'],separator:'-',supplierLabels:{},productLabels:{},colourLabels:{}},revision:0,editable:false}});
   if(u.pathname==='/api/capture/profiles')return route.fulfill({json:{rows:[],next:null}});
   if(u.pathname.startsWith('/api/visual-decomposition/'))return route.fulfill({json:{profiles:[]}});
   if(u.pathname==='/api/bridge/erp/financial-status')return route.fulfill({json:{configured:false,items:[]}});
   return route.continue();});
  const shot=async name=>{await page.screenshot({path:`${out}/${name}.png`,animations:'disabled'});};
  await page.goto(`${base}/sales/orders/fulfilment?id=${orderId}&entity=${entity}`);
  await expect(page.getByRole('heading',{name:'Order fulfillment',exact:true})).toBeVisible();assert.match(page.url(),/orders\/fulfilment/);assert(await page.title());
  await page.getByRole('button',{name:/Reserve 1 ready pieces/}).click();
  await expect(page.getByLabel('Piece barcode',{exact:true})).toBeVisible();
  await page.getByLabel('Piece barcode',{exact:true}).fill('missing');await page.getByRole('button',{name:'Find piece',exact:true}).click();await expect(page.getByText('Barcode not found in this branch.',{exact:true})).toBeVisible();
  const find=async()=>{await page.getByLabel('Piece barcode',{exact:true}).fill(target.barcode);await page.getByRole('button',{name:'Find piece',exact:true}).click();await expect(page.locator('[data-barcode-state="exact_match"]')).toBeVisible();};
  await find();const row=()=>page.locator('.sales-v2-fulfilment-piece').filter({hasText:target.barcode});await expect(row()).toContainText('API cotton kurta');await expect(row()).toContainText('Navy');await expect(row()).toContainText('M');await expect(row()).toContainText('API Godown');await shot('exact-match-390');
  await row().getByRole('checkbox').check();await page.getByRole('button',{name:'Review reservation',exact:true}).click();
  await db.query('update inventory_units set metadata=metadata||\'{"pieceRevision":1}\' where id=$1',[target.id]);
  await page.getByRole('button',{name:'Confirm reservation',exact:true}).click();await expect(page.locator('.sales-v2-warning[role="alert"]')).toContainText('exact piece changed or reserved');await shot('stale-reserve-390');
  assert.equal(Number((await db.query('select count(*) n from sales_order_reservations where order_id=$1',[orderId])).rows[0].n),0);
  await page.getByRole('button',{name:/Reserve 1 ready pieces/}).click();await find();await row().getByRole('checkbox').check();await page.getByRole('button',{name:'Review reservation',exact:true}).click();await page.getByRole('button',{name:'Confirm reservation',exact:true}).click();await expect(page.getByText('1 pieces explicitly reserved.',{exact:false})).toBeVisible();
  assert.equal((await db.query('select stock_id from sales_order_reservations where order_id=$1 and status=\'held\'',[orderId])).rows[0].stock_id,target.id);
  await page.getByRole('button',{name:/DELIVERY PREFERENCE/}).click();await page.getByRole('button',{name:'Allow partial delivery',exact:true}).click();
  await page.getByRole('button',{name:/Invoice 1 ready pieces/}).click();await find();await row().getByRole('checkbox').check();await page.getByRole('button',{name:'Review invoice items',exact:true}).click();await page.getByRole('button',{name:'Continue to invoice checkout',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Checkout',exact:true})).toBeVisible();await page.getByRole('button',{name:'Review invoice',exact:true}).click();await expect(page.getByRole('button',{name:'Finalize invoice',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Finalize invoice',exact:true}).click();await expect(page.locator('.sales-v2-checkout')).toHaveCount(0);await shot('invoiced-390');
  assert.equal(Number((await db.query('select quantity from inventory_units where id=$1',[target.id])).rows[0].quantity),0);
  assert.equal(Number((await db.query('select quantity from sales_order_invoice_allocations where order_id=$1 and line_id=$2',[orderId,lineId])).rows[0].quantity),1);
  assert.equal((await db.query('select status from sales_order_reservations where order_id=$1',[orderId])).rows[0].status,'invoiced');
  await page.setViewportSize({width:1280,height:900});await page.goto(`${base}/sales/orders/fulfilment?id=${orderId}&entity=${entity}`);await expect(page.getByRole('heading',{name:'Order fulfillment',exact:true})).toBeVisible();await shot('fulfilment-1280');
  assert.equal(await page.locator('nextjs-portal [data-nextjs-dialog-overlay]').count(),0,'No framework error overlay');assert.deepEqual(errors,[]);assert(httpFailures.every(item=>(item.status===409&&item.path==='/api/sales/fulfilment')||(item.status===404&&item.path==='/api/sales/visits')),JSON.stringify(httpFailures));assert(consoleErrors.every(message=>/status of (409|404) /.test(message)),JSON.stringify(consoleErrors));assert(lookups.length>=4);assert.equal(reserves.filter(item=>item.request.action==='reserve').length,2);
  const evidence={result:'PASS',base,viewports:['390x844','1280x900'],auth:'Development token actor adapter, not Supabase JWT',backend:'Native disposable PostgreSQL; real Next barcode/reserve/catalogue/invoice routes',checks:['Meaningful fulfilment screen/title','Barcode beyond first page exact match, product/colour/size/quantity/location','Unknown barcode and unauthenticated API denial','Read-only lookup','Stale revision explicit refusal, zero partial reservations','Successful existing reserve command','Existing invoice checkout, one allocation and deduction','No page errors or framework overlay; expected stale409 and new-local-checkout draft404 only'],expectedHttpFailures:httpFailures,consoleErrors,screenshots:['exact-match-390','stale-reserve-390','invoiced-390','fulfilment-1280']};
  writeFileSync(`${out}/evidence.json`,JSON.stringify(evidence,null,2));console.log('PASS real barcode API/browser: beyond first 200 pieces -> exact lookup -> stale reserve refused -> refreshed reserve -> existing invoice checkout -> authoritative allocation and one deduction.');
 }finally {await browser?.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
