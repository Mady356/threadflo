import { test, expect } from '@playwright/test';
const entity='00000000-0000-4000-8000-000000000004';
test('worker-first Production: filters, exact jobs, separate drafts, accounts and responsive layouts',async({page,context,baseURL})=>{
 test.skip(!process.env.THREADFLO_PRODUCTION_TEST_TOKEN,'Requires an explicit isolated Production server');
 test.setTimeout(240000);page.setDefaultTimeout(20000);page.setDefaultNavigationTimeout(60000);expect(new URL(baseURL!).hostname).toBe('127.0.0.1');
 await context.setOffline(false);
 await context.setExtraHTTPHeaders({'x-production-test-token':process.env.THREADFLO_PRODUCTION_TEST_TOKEN!});
 await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
 await context.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'00000000-0000-4000-8000-000000000001',email:'production-fixture@example.invalid',name:'Fixture owner',businessId:'00000000-0000-4000-8000-000000000002',businessName:'Isolated Production fixture',role:'owner',source:'development'})));
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const home=()=>page.goto(`/production?entity=${entity}`);
 await page.setViewportSize({width:390,height:844});await home();
 await expect(page.getByRole('heading',{name:'Production',exact:true})).toBeVisible();
 await expect(page.locator('.pr-worker-row').first()).toBeVisible({timeout:30000});
 await expect(page.getByRole('button',{name:'Add worker',exact:true})).toBeVisible();
 await expect(page.locator('.pr-worker-row').filter({hasText:'Fixture idle workshop'})).toContainText('Send work');
 await expect(page.locator('.pr-worker-list')).not.toContainText('0 active');
 await page.getByRole('button',{name:'Stitching',exact:true}).click();
 await expect(page.locator('.pr-worker-row').filter({hasText:'Fixture multi-skilled workshop'})).toBeVisible();
 await expect(page.locator('.pr-worker-row').filter({hasText:'Fixture idle workshop'})).toHaveCount(0);
 await page.getByRole('button',{name:'Send work to Fixture multi-skilled workshop',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Send work',exact:true})).toBeVisible();
 await expect(page.getByLabel('Worker',{exact:true})).toContainText('Fixture multi-skilled workshop');
 await expect(page.getByLabel('Production step')).toHaveValue('Stitching');
 await expect(page.locator('.pr-header')).toContainText('Saved',{timeout:20000});
 const firstDraft=new URL(page.url()).searchParams.get('job');
 await page.getByRole('button',{name:'Back to Production',exact:true}).click();
 await expect(page.getByRole('button',{name:'Stitching',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'Send work to Fixture multi-skilled workshop',exact:true}).click();
 await expect(page.locator('.pr-header')).toContainText('Saved',{timeout:20000});
 const secondDraft=new URL(page.url()).searchParams.get('job');expect(secondDraft).not.toBe(firstDraft);
 await page.getByRole('button',{name:'Back to Production',exact:true}).click();
 await page.getByRole('button',{name:/Saved drafts/}).click();await expect(page.getByRole('dialog').getByRole('heading',{name:'Saved drafts',exact:true})).toBeVisible();await expect(page.getByRole('dialog').getByRole('button').filter({hasText:'Resume'}).first()).toBeVisible();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.getByRole('button',{name:'Open Fixture multi-skilled workshop',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Fixture multi-skilled workshop',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Worker details and account',exact:true}).click();
 await expect(page.getByRole('dialog')).toContainText('Worker account');
 await expect(page.getByRole('dialog')).toContainText('Payable');
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
 await page.getByRole('button',{name:'Completed',exact:true}).click();
 await expect(page.locator('.pr-worker-job').first()).toBeVisible();
 await page.goBack();
 await expect(page.getByRole('button',{name:'Stitching',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'All',exact:true}).click();
 await page.getByPlaceholder('Worker, job or item').fill('no-matching-worker-identity');
 await expect(page.getByRole('heading',{name:'No matching workers'})).toBeVisible();
 await page.getByRole('button',{name:'Clear search and filters'}).click();
 // Exact job lookup must work even across a nonmatching work-type filter.
 const response=await page.request.get(`/api/production/home?entity=${entity}&filter=Active`);const legacy=await response.json();const job=legacy.jobs.find((j:any)=>j.status==='active');expect(job).toBeTruthy();
 await page.getByRole('button',{name:'Dyeing',exact:true}).click();await page.getByPlaceholder('Worker, job or item').fill(job.reference);
 await expect(page.locator('.pr-worker-job')).toContainText(job.reference);
 await page.locator('.pr-worker-job-open').first().click();
 await expect(page.locator('.pr-header')).toContainText(job.reference);
 await home();await expect(page.locator('.pr-worker-row').first()).toBeVisible({timeout:30000});
 // Add worker is a master operation; no stock transaction is submitted here.
 await page.getByRole('button',{name:'Add worker',exact:true}).click();const dialog=page.getByRole('dialog');
 await dialog.getByLabel('Name',{exact:true}).fill(`Browser fixture worker ${Date.now()}`);
 await dialog.getByLabel('Phone',{exact:true}).fill('9000000123');
 await dialog.getByLabel('Embroidery',{exact:true}).check();await dialog.getByLabel('Stitching',{exact:true}).check();
 await dialog.getByRole('button',{name:'Add worker',exact:true}).click();await expect(dialog).toHaveCount(0);
 for(const width of [360,390,430,1440]){
  await page.setViewportSize({width,height:width===1440?1000:844});await home();await expect(page.locator('.pr-worker-row').first()).toBeVisible({timeout:30000});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`/private/tmp/production-worker-rows-${width}.png`});
 }
 await expect(page.locator('[data-nextjs-dialog]')).toHaveCount(0);expect(errors).toEqual([]);
});

test('Sales assignment preserves one customer piece; receipt selection survives exact barcode scanning',async({page,context,baseURL})=>{
 test.skip(!process.env.THREADFLO_PRODUCTION_TEST_TOKEN,'Requires the isolated worker browser seed');test.setTimeout(120000);page.setDefaultTimeout(20000);
 await context.setOffline(false);
 await context.setExtraHTTPHeaders({'x-production-test-token':process.env.THREADFLO_PRODUCTION_TEST_TOKEN!});
 await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
 await context.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'00000000-0000-4000-8000-000000000001',email:'production-fixture@example.invalid',name:'Fixture owner',businessId:'00000000-0000-4000-8000-000000000002',businessName:'Isolated Production fixture',role:'owner',source:'development'})));
 await page.setViewportSize({width:390,height:844});await page.goto(`/production?entity=${entity}`);await expect(page.locator('.pr-worker-row').first()).toBeVisible({timeout:30000});
 const initial=await (await page.request.get(`/api/production/home?entity=${entity}&view=workers&type=All`)).json();
 const pending=initial.requests?.find((r:any)=>r.id==='00000000-0000-4000-8000-000000000092');
 if(pending){
  await page.getByRole('button',{name:/Assign worker/}).click();await page.getByRole('dialog').getByRole('button').filter({hasText:'Browser pending customer item'}).click();
  await page.getByRole('dialog').getByRole('button').filter({hasText:'Fixture multi-skilled workshop'}).click();
  await expect(page.getByText('Worker assigned. Draft saved; goods have not been issued.',{exact:true})).toBeVisible();
 }else{
  await page.getByPlaceholder('Worker, job or item').fill('Browser pending customer item');await page.getByRole('button',{name:'Open Fixture multi-skilled workshop',exact:true}).click();
  await page.locator('.pr-worker-job').filter({hasText:'Browser pending customer item'}).locator('.pr-worker-job-open').click();
 }
 if(await page.getByRole('heading',{name:'Send work',exact:true}).count()){
  await page.getByRole('button',{name:'Record issue',exact:true}).click();await expect(page.getByText('Goods sent. Issue recorded.',{exact:true})).toBeVisible();
 }
 await page.getByRole('button',{name:'Receive items',exact:true}).click();let dialog=page.getByRole('dialog');
 const returned=dialog.getByRole('checkbox',{name:'Returned BROWSER-EXACT-PIECE',exact:true});await expect(returned).not.toBeChecked();
 await expect(dialog.getByRole('button',{name:/Record receipt/})).toBeDisabled();
 await returned.check();await dialog.getByRole('checkbox',{name:'Hold BROWSER-EXACT-PIECE',exact:true}).check();
 await dialog.getByRole('button',{name:'Scan returned piece',exact:true}).click();
 await page.getByPlaceholder('Type product, barcode, or supplier item code').fill('BROWSER-EXACT-PIECE');await page.getByRole('dialog').getByRole('button',{name:'Open',exact:true}).click();
 dialog=page.getByRole('dialog');await expect(dialog.getByRole('checkbox',{name:'Returned BROWSER-EXACT-PIECE',exact:true})).toBeChecked();
 await expect(dialog.getByRole('checkbox',{name:'Hold BROWSER-EXACT-PIECE',exact:true})).toBeChecked();
 await expect(dialog.getByRole('button',{name:/Record receipt/})).toContainText('1 pcs');
 await page.screenshot({path:'/private/tmp/production-exact-piece-receipt.png',animations:'disabled'});
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
 // This UI test deliberately leaves the issued piece outstanding: no receipt, sale, payment, or duplicate assignment.
});
