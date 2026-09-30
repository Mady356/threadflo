import {test,expect} from '@playwright/test';
import fixture from '../lib/smart-capture/contracts/examples/saree.partial-profile.json';
import {appendManual,reviewCandidate,catalogueSelections} from '../lib/smart-capture/profile';
import {validateProfile} from '../lib/smart-capture/validation';
test.skip(process.env.THREADFLO_LOCAL_E2E!=='1','Local catalogue; mocked profile persistence, no real saree accuracy claim.');
test('Sales search includes accepted details and removes cleared details',async({page,baseURL})=>{
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);await page.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-sales@example.test',email:'sales@example.test',name:'Sales tester',businessId:'dev-business',businessName:'Local test',role:'owner',source:'development'})));
 const base=validateProfile({...structuredClone(fixture),review_events:[]});let profile=appendManual(base,{target:{component_id:'saree',region_id:null},attribute_key:'colour.primary',availability:'value',value:'green',basis:'staff_observed',note:'Synthetic operator-reviewed colour'},'operator','sales-colour','2026-09-30T12:00:00Z'),productId='';
 await page.route('**/api/sales/visits**',r=>r.fulfill({status:404,json:{error:'Local test visit'}}));
 await page.route('**/api/capture/profiles?**',r=>r.fulfill({json:{rows:productId?[{productId,profileId:profile.profile_id,selected:catalogueSelections(profile)}]:[],next:null}}));
 await page.setViewportSize({width:390,height:844});await page.goto('/sales/record-sale');await expect(page.locator('.sv-product').first()).toBeVisible();
 productId=await page.evaluate(()=>JSON.parse(localStorage.getItem('satvaseekr_os_local_data_v1')!).products.find((p:{title:string})=>p.title==='Blue Chanderi Saree').id);
 const query=page.getByPlaceholder('Name, code or reviewed colour/pattern');await query.fill('green');await expect(page.locator('.sv-product')).toHaveCount(0);
 profile=reviewCandidate(profile,{revision:profile.revision,action:'accept',observationId:'sales-colour'},'operator','accept-sales','2026-09-30T12:01:00Z');await page.reload();await query.fill('green');await expect(page.locator('.sv-product')).toHaveCount(1);await expect(page.locator('.sv-product')).toContainText('Blue Chanderi Saree');await page.screenshot({path:'/private/tmp/reviewed-sales-search-mobile.png',fullPage:true});
 profile=reviewCandidate(profile,{revision:profile.revision,action:'clear',observationId:'sales-colour'},'operator','clear-sales','2026-09-30T12:02:00Z');await page.reload();await query.fill('green');await expect(page.locator('.sv-product')).toHaveCount(0);
});
