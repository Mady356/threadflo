import {test,expect} from '@playwright/test';
test.skip(process.env.THREADFLO_LOCAL_E2E!=='1','Local app with synthetic camera; no hosted writes.');
test('real detector tracks synthetic video, auto captures once, preserves failed upload and manual fallback',async({page,baseURL})=>{
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
 await page.addInitScript(()=>{
  localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-camera@example.test',email:'camera@example.test',name:'Scanner tester',businessId:'dev-business',businessName:'Development Store',role:'owner',source:'development'}));
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{const c=document.createElement('canvas');c.width=800;c.height=1000;const x=c.getContext('2d')!;const draw=()=>{x.fillStyle='#222';x.fillRect(0,0,800,1000);x.fillStyle='#fff';x.fillRect(100,100,600,800);x.fillStyle='#a12';x.font='24px serif';x.fillText('SYNTHETIC SUPPLIER HEADER',130,150);x.fillText('Transport and totals at bottom',130,860);};draw();return c.captureStream(10);}});
 });
 let uploads=0;await page.route('**/api/capture/assets',r=>{uploads++;return r.fulfill({status:503,json:{error:'Synthetic upload interruption'}});});
 await page.route('**/api/capture/selection',r=>r.fulfill({json:{revision:0,manifest:[]}}));
 await page.setViewportSize({width:390,height:844});await page.goto('/purchase/purchase-entry');await expect(page.locator('.pi-screen')).toBeVisible();await page.getByRole('button',{name:'Invoice',exact:true}).click();await page.getByRole('button',{name:'Scan page',exact:true}).click();
 await expect(page.getByLabel('Detected page boundary')).toBeVisible();const outline=await page.locator('polygon').getAttribute('points');expect(outline).not.toBeNull();
 await expect(page.getByText('Captured locally only.',{exact:false})).toBeVisible({timeout:15000});await expect(page.getByRole('button',{name:'Done scanning'})).toBeDisabled();
 await page.screenshot({path:'/private/tmp/scanner-auto-mobile.png',fullPage:true});
 await page.getByRole('button',{name:'Discard unsaved capture'}).click();const first=uploads;await page.waitForTimeout(2400);expect(uploads).toBe(first);
 await page.getByRole('button',{name:'Capture another page automatically'}).click();await expect(page.getByText('Captured locally only.',{exact:false})).toBeVisible();await page.getByRole('button',{name:'Discard unsaved capture'}).click();
 await page.getByRole('button',{name:'Auto capture on'}).click();await page.getByRole('button',{name:'Capture page',exact:true}).click();await expect(page.getByText('Captured locally only.',{exact:false})).toBeVisible();await page.getByRole('button',{name:'Discard unsaved capture'}).click();await page.getByRole('button',{name:'Done scanning'}).click();await expect(page.getByLabel('Live invoice scanner')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
