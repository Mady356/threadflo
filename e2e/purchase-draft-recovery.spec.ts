import {test,expect,type Page} from '@playwright/test';

test.skip(process.env.THREADFLO_LOCAL_E2E!=='1','Isolated local server only; cloud responses are mocked.');
test.setTimeout(60000);
async function setup(page:Page,baseURL:string){
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL}]);
 await page.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-draft@example.test',email:'draft@example.test',name:'Draft tester',businessId:'dev-business',businessName:'Development Store',role:'owner',source:'development'})));
 await page.route('**/api/visual-decomposition/**',route=>route.fulfill({status:200,json:{masters:[],doc:null}}));
 await page.goto('/purchase/purchase-entry');
 await expect(page.locator('.pi-screen')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:'))||'')).not.toBe('');
 const key=await page.evaluate(()=>Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:'))!);
 await page.evaluate(key=>{
  const draft=JSON.parse(localStorage.getItem(key)!);draft.savedAt=Date.now()+1000;
  draft.doc.h.party='';draft.doc.h.bill_no='RECOVER-ME';draft.doc.h.freight=1100;draft.doc.h.discount_ch=6070;
  draft.doc.lines=[{id:'recovery-line',pid:'',name:'Recovery test saree',code:'REC',qty:12,unit:'pcs',rate:9900,disc:0,gst:5}];
  localStorage.setItem(key,JSON.stringify(draft));
 },key);
 return key;
}
test('cloud failure: leave locally, reopen same draft, retry sync',async({page,baseURL})=>{
 const runtimeErrors:string[]=[];page.on('pageerror',error=>runtimeErrors.push(error.message));
 const key=await setup(page,baseURL!);let fail=true;let transitions=0;
 await page.route('**/api/purchase-invoices/lifecycle',route=>{if(route.request().method()==='POST')transitions++;return route.fulfill({json:{document:null}});});
 await page.route('**/api/visual-decomposition/draft**',route=>route.fulfill(route.request().method()==='PUT'&&fail?{status:503,json:{error:'Draft service unavailable for test'}}:{json:{doc:null,stored:'cloud'}}));
 await page.reload();
 await expect(page.getByRole('button',{name:'Receive 12 items',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Purchase',exact:true}).click();
 await expect(page.getByRole('dialog')).toBeVisible();
 await expect(page.locator('[data-nextjs-dialog],#webpack-dev-server-client-overlay')).toHaveCount(0);
 if(process.env.DRAFT_QA_SCREENSHOTS){await page.screenshot({path:`${process.env.DRAFT_QA_SCREENSHOTS}/draft-exit-desktop.png`,animations:'disabled'});await page.setViewportSize({width:390,height:844});await page.screenshot({path:`${process.env.DRAFT_QA_SCREENSHOTS}/draft-exit-mobile.png`,animations:'disabled'});}
 await page.getByRole('button',{name:'Leave with draft on this device',exact:true}).click();
 await expect(page).toHaveURL(/\/purchase$/);
 await page.goto('/purchase/purchase-entry');
 await expect(page.getByText('RECOVER-ME',{exact:true})).toBeVisible();
 const draft=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!),key);
 expect(draft.doc.h.freight).toBe(1100);expect(draft.doc.lines[0].qty).toBe(12);
 // Wait for the pending autosave to actually fail before restoring connectivity.
 // Otherwise it may succeed first and correctly remove the retry control.
 await expect(page.getByRole('button',{name:'Retry cloud save',exact:true})).toBeVisible();
 fail=false;await page.getByRole('button',{name:'Retry cloud save',exact:true}).click();
 await expect(page.locator('.pi-toolbar [role=status]')).toHaveText('Saved');expect(transitions).toBe(0);
 expect(runtimeErrors).toEqual([]);
});
test('slow cloud restore is not overwritten by initial autosave',async({page,baseURL})=>{
 const key=await setup(page,baseURL!);
 const cloud=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)!),key);cloud.savedAt+=10000;cloud.doc.h.bill_no='NEWER-CLOUD';
 const writes:any[]=[];
 await page.route('**/api/visual-decomposition/draft**',async route=>{
  if(route.request().method()==='GET'){await new Promise(resolve=>setTimeout(resolve,600));return route.fulfill({json:cloud});}
  writes.push(route.request().postDataJSON());return route.fulfill({json:{stored:'cloud'}});
 });
 await page.reload();await expect(page.getByText('NEWER-CLOUD',{exact:true})).toBeVisible();
 await expect.poll(()=>writes.length).toBeGreaterThan(0);
 expect(writes.every(value=>value.doc.h.bill_no==='NEWER-CLOUD')).toBe(true);
});
test('both stores fail: do not offer a misleading local exit',async({page,baseURL})=>{
 await setup(page,baseURL!);
 await page.route('**/api/visual-decomposition/draft**',route=>route.fulfill(route.request().method()==='PUT'?{status:401,json:{error:'Sign in again to sync this draft.'}}:{json:{doc:null}}));
 await page.reload();
 await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key.startsWith('threadflo:draft:'))throw new DOMException('Full','QuotaExceededError');return original.call(this,key,value);};});
 await page.getByRole('button',{name:'Purchase',exact:true}).click();
 await expect(page.getByText(/Neither device nor cloud save succeeded/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Leave with draft on this device',exact:true})).toHaveCount(0);
 await expect(page).toHaveURL(/purchase-entry/);
});
test('device storage fails but cloud works: exit remains available',async({page,baseURL})=>{
 await setup(page,baseURL!);await page.reload();
 await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key.startsWith('threadflo:draft:'))throw new DOMException('Full','QuotaExceededError');return original.call(this,key,value);};});
 await page.getByRole('button',{name:'Purchase',exact:true}).click();
 await expect(page).toHaveURL(/\/purchase$/);
});
