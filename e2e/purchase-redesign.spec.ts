import { test, expect, type Page } from '@playwright/test';
import type { VoucherDocument } from '../lib/threadflo/voucher-config';

test.skip(process.env.THREADFLO_LOCAL_E2E !== '1', 'Only an isolated local server with all API calls mocked.');
test.use({viewport:{width:390,height:844},launchOptions:{executablePath:process.env.THREADFLO_CHROMIUM_PATH||'/usr/bin/chromium',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']}});
test.setTimeout(60000);
const entity='11111111-1111-4111-8111-111111111111', id='22222222-2222-4222-8222-222222222222';
const key=`threadflo:draft:v1:dev-business:dev-ux@example.test:${entity}:pe:${id}`;
const href=`/purchase/purchase-entry?draft=${id}`;
const blank:VoucherDocument={id,form:'pe',h:{company_entity_id:entity,godown:'local-location',date:'2026-10-12',party:'',supplier_name:'Example Textiles',purchase_supplier_state:'new',bill_no:'UX-001'},conf:{},history:[],lines:[1,2,3].map(n=>({id:`item-${n}`,pid:'',name:`Test saree ${n}`,code:`UX-${n}`,supplierCode:`S-${n}`,qty:2,rate:100,unit:'pcs',gst:0,purchaseNewItem:true})),sourceTotal:600};

async function setup(page:Page,baseURL:string,doc?:VoucherDocument){
  expect(new URL(baseURL).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
  await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL}]);
  await page.addInitScript(({doc,key})=>{
    localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-ux@example.test',email:'ux@example.test',name:'UX tester',businessId:'dev-business',businessName:'Development Store',role:'owner',source:'development'}));
    localStorage.setItem('threadflo:purchase-source','server');
    if(doc&&!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({savedAt:Date.now(),doc}));
  },{doc,key});
  const writes:{path:string;body:any}[]=[];
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.hostname!==new URL(baseURL).hostname)return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(req.method()!=='GET')writes.push({path:url.pathname,body:req.postData()?.startsWith('{')?req.postDataJSON():null});
    const path=url.pathname;
    if(path==='/api/workspace/bootstrap')return route.fulfill({json:{business:{id:'dev-business',name:'Test business'},user:{id:'dev-ux@example.test',role:'owner'},activeEntityId:entity,entities:[{id:entity,name:'Test branch'}],locations:[{id:'local-location',name:'Test stockroom',company_entity_id:entity}]}});
    if(path==='/api/purchase-invoices/source')return route.fulfill({json:{suppliers:[],codes:[]}});
    if(path==='/api/purchase-invoices/worklist')return route.fulfill({json:{drafts:[],receipts:[],discarded:[],cleanup:[]}});
    if(path==='/api/purchase-invoices/lifecycle')return route.fulfill({json:{document:null}});
    if(path==='/api/purchase-invoices/match')return route.fulfill({json:{matches:[],supplier:null}});
    if(path==='/api/visual-decomposition/draft')return route.fulfill({json:req.method()==='PUT'?{stored:'cloud'}:{doc:null}});
    if(path==='/api/visual-decomposition/session'||path==='/api/visual-decomposition/catalog')return route.fulfill({json:{masters:[]}});
    return route.fulfill({status:503,json:{error:'Isolated test: upload service unavailable'}});
  });
  return writes;
}

test('home → camera → close and untouched manual entry create no draft',async({page,baseURL})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const writes=await setup(page,baseURL!);
  await page.goto('/purchase');
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  await expect(nav.getByRole('link',{name:'Purchase',exact:true})).toHaveAttribute('aria-current','page');
  await expect(page.getByRole('button',{name:'Scan invoice',exact:true})).toBeVisible();
  await page.screenshot({path:'/tmp/threadflo-home-local.png'});
  await page.getByRole('button',{name:'Scan invoice',exact:true}).click();
  await expect(page.getByText('Purchase · Scan invoice')).toBeVisible();
  await expect(nav).toBeHidden();
  await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeEnabled();
  await page.screenshot({path:'/tmp/threadflo-camera-local.png'});
  await page.waitForTimeout(700);
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(page).toHaveURL(/\/purchase$/);
  await page.getByRole('button',{name:'Enter manually',exact:true}).click();
  await expect(page.getByText('Review purchase',{exact:true})).toBeVisible();
  await expect(nav.getByRole('link',{name:'Purchase',exact:true})).toHaveAttribute('aria-current','page');
  await page.waitForTimeout(700);
  expect(writes.filter(w=>w.path==='/api/visual-decomposition/draft')).toHaveLength(0);
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('threadflo:draft:')))).toEqual([]);
  await page.getByLabel('Supplier name',{exact:true}).pressSequentially('First real edit');
  await expect(page.getByLabel('Supplier name',{exact:true})).toHaveValue('First real edit');
  await expect.poll(()=>writes.filter(w=>w.path==='/api/visual-decomposition/draft').length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('one review, inline correction, mismatch block, post once and separate share',async({page,baseURL})=>{
  const writes=await setup(page,baseURL!,{...blank,sourceTotal:650});
  await page.route('**/api/purchase-invoices/share-post',async route=>{
    const body=route.request().postDataJSON();writes.push({path:'/post',body});
    await new Promise(resolve=>setTimeout(resolve,400));
    await route.fulfill({json:{document:{...body.document,confirmed:true,recordId:'posted-local',h:{...body.document.h,purchase_stage:'posted'}}}});
  });
  await page.goto(href);
  await expect(page.getByRole('tablist',{name:'Purchase view'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Post purchase',exact:true})).toBeDisabled();
  await expect(page.getByText('Does not match invoice')).toBeVisible();
  await page.getByRole('button',{name:/^Test saree 1/}).click();
  await page.getByLabel('Rate',{exact:true}).fill('125');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await expect(page.getByRole('button',{name:'Post purchase',exact:true})).toBeEnabled();
  await page.locator('.pe-unified-review').evaluate(el=>{el.scrollTop=0;});
  await page.screenshot({path:'/tmp/threadflo-review-local.png'});
  await page.getByRole('button',{name:'Post purchase',exact:true}).evaluate(button=>{(button as HTMLButtonElement).click();(button as HTMLButtonElement).click();});
  await expect(page.getByRole('button',{name:'Posting purchase…'})).toBeDisabled();
  await expect(page.getByRole('heading',{name:'Purchase posted'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Posted · share purchase'})).toHaveCount(0);
  expect(writes.filter(w=>w.path==='/post')).toHaveLength(1);
  await page.getByRole('button',{name:'Share options',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Posted · share purchase'})).toBeVisible();
  expect(writes.filter(w=>w.path==='/post')).toHaveLength(1);
});

test('captured invoice is retained before failed upload and can be replaced',async({page,baseURL})=>{
  const writes=await setup(page,baseURL!);
  await page.goto(`${href}&source=photo`);
  await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Take photo',exact:true}).click();
  // The invoice camera keeps scanning: the page is retained locally and nothing uploads until Done.
  await expect(page.getByRole('button',{name:'Done, read 1 saved page'})).toBeVisible();
  expect(writes.some(w=>w.path==='/api/vision/documents/reserve')).toBe(false);
  await page.getByRole('button',{name:'Done, read 1 saved page'}).click();
  await expect(page.getByRole('heading',{name:'Reading paused'})).toBeVisible();
  await expect(page.getByText('Your original is safe on this device. Retry to continue.')).toBeVisible();
  await page.screenshot({path:'/tmp/threadflo-reading-local.png'});
  expect(writes.some(w=>w.path==='/api/vision/documents/reserve')).toBe(true);
  await page.getByRole('button',{name:'Replace invoice',exact:true}).click();
  await expect(page.getByText('Purchase · Scan invoice')).toBeVisible();
});

test('clear item photo advances; earlier replacement resumes interrupted item; no close-up prompt',async({page,baseURL})=>{
  const doc={...blank,sourceUrl:'/invoice.jpg',h:{...blank.h,capture_run:'test-run'}};
  await setup(page,baseURL!,doc);
  await page.route('**/api/capture/runs/test-run',route=>route.fulfill({json:{status:'completed',result:{document_reference:'test-run',supplier_name:'Example Textiles',invoice_number:'UX-001',total:600,line_items:[1,2,3].map(n=>({supplier_code:`S-${n}`,raw_description:`Test saree ${n}`,quantity:2,rate:100,gst_rate:0}))}}}));
  await page.goto(href);
  await expect(page.locator('.gpc header small')).toContainText('Item 1 of 3');
  // A real encoded image, with enough contrast for the on-device quality check.
  const photo=await page.evaluate(async()=>{const c=document.createElement('canvas');c.width=800;c.height=1000;const x=c.getContext('2d')!;x.fillStyle='#8b9ec4';x.fillRect(0,0,800,1000);x.fillStyle='#4c5e8a';for(let i=0;i<800;i+=40)x.fillRect(i,80,20,800);return c.toDataURL('image/jpeg').split(',')[1];});
  const add=()=>page.getByLabel('Choose product photo',{exact:true}).setInputFiles({name:'saree.jpg',mimeType:'image/jpeg',buffer:Buffer.from(photo,'base64')});
  await add();
  await expect(page.locator('.gpc header small')).toContainText('Item 2 of 3');
  await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeEnabled();
  await page.screenshot({path:'/tmp/threadflo-photos-local.png'});
  await expect(page.getByText('Capture a design detail?')).toHaveCount(0);
  await page.getByRole('button',{name:/Item 1:.*Photo added/}).click();
  await expect(page.locator('.gpc header small')).toContainText('Item 1 of 3');
  await add();
  await expect(page.locator('.gpc header small')).toContainText('Item 2 of 3');
  await page.getByRole('button',{name:'Skip',exact:true}).click();
  await expect(page.locator('.gpc header small')).toContainText('Item 3 of 3');
  await page.getByRole('button',{name:'Skip',exact:true}).click();
  await expect(page.getByText('Review purchase',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/Replace photo for/})).toHaveCount(1);
});

test('slow cloud restore in manual mode is not replaced with an empty draft',async({page,baseURL})=>{
  const writes=await setup(page,baseURL!);
  await page.route('**/api/visual-decomposition/draft**',async route=>{
    if(route.request().method()==='GET'){
      await new Promise(resolve=>setTimeout(resolve,700));
      return route.fulfill({json:{savedAt:Date.now()+10000,doc:blank}});
    }
    writes.push({path:'/draft',body:route.request().postDataJSON()});
    return route.fulfill({json:{stored:'cloud'}});
  });
  await page.goto(`${href}&source=manual`);
  await expect(page.getByText('Example Textiles',{exact:true})).toBeVisible();
  await expect.poll(()=>writes.filter(w=>w.path==='/draft').length).toBeGreaterThan(0);
  expect(writes.filter(w=>w.path==='/draft').every(w=>w.body.doc.lines.length===3&&w.body.doc.h.bill_no==='UX-001')).toBe(true);
});

test('unknown posting result keeps identity; reconnect never automatically posts',async({page,baseURL})=>{
  await setup(page,baseURL!,blank);
  const attempts:VoucherDocument[]=[];
  await page.route('**/api/purchase-invoices/share-post',route=>{attempts.push(route.request().postDataJSON().document);return route.abort('failed');});
  await page.goto(href);
  await page.getByRole('button',{name:'Post purchase',exact:true}).click();
  await expect(page.getByText(/Retry with this same purchase; do not start another/)).toBeVisible();
  await page.evaluate(()=>{window.dispatchEvent(new Event('offline'));});
  await expect(page.getByRole('button',{name:'Post purchase',exact:true})).toBeDisabled();
  await page.evaluate(()=>{window.dispatchEvent(new Event('online'));});
  await page.waitForTimeout(500);
  expect(attempts).toHaveLength(1);
  await page.getByRole('button',{name:'Post purchase',exact:true}).click();
  await expect.poll(()=>attempts.length).toBe(2);
  expect(attempts.every(doc=>doc.id===id)).toBe(true);
  expect(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!).doc.id,key)).toBe(id);
});

test('camera denied keeps upload and manual routes available without saving',async({page,baseURL})=>{
  const writes=await setup(page,baseURL!);
  await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError');};});
  await page.goto(`${href}&source=photo`);
  await expect(page.getByText(/Camera access is blocked or unavailable/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Choose invoice photo'})).toBeEnabled();
  await page.getByRole('button',{name:'Capture options'}).click();
  await page.getByRole('button',{name:'Enter manually',exact:true}).click();
  await expect(page.getByText('Review purchase',{exact:true})).toBeVisible();
  expect(writes.filter(w=>w.path==='/api/visual-decomposition/draft')).toHaveLength(0);
});

test('poor image requires an explicit choice; Retake creates no draft',async({page,baseURL})=>{
  const writes=await setup(page,baseURL!);
  await page.goto(`${href}&source=photo`);
  const photo=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=200;c.height=200;c.getContext('2d')!.fillRect(0,0,200,200);return c.toDataURL('image/jpeg').split(',')[1];});
  await page.getByLabel('Invoice document file',{exact:true}).setInputFiles({name:'dark.jpg',mimeType:'image/jpeg',buffer:Buffer.from(photo,'base64')});
  await expect(page.getByRole('button',{name:'Use anyway',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Retake',exact:true}).click();
  await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeEnabled();
  expect(writes.filter(w=>w.path==='/api/visual-decomposition/draft'||w.path==='/api/vision/documents/reserve')).toHaveLength(0);
});
