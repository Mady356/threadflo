import {test,expect} from '@playwright/test';
import {readFileSync,existsSync} from 'node:fs';
import {appendManual,reviewCandidate} from '../lib/smart-capture/profile';
test.skip(process.env.THREADFLO_LOCAL_E2E!=='1'||!existsSync('/private/tmp/threadflo-kurta-proposed-profile.json'),'Run local real-kurta/integration scripts first; API transport is mocked, model output is real.');
test('real kurta suggestions can be corrected, accepted and cleared on a phone',async({page,baseURL})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width:390,height:844});
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
 await page.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-garment@example.test',email:'garment@example.test',name:'Garment tester',businessId:'dev-business',businessName:'Local test',role:'owner',source:'development'})));
 await page.route('**/api/visual-decomposition/**',r=>r.fulfill({json:{masters:[],doc:null,stored:'cloud'}}));
 let profile=JSON.parse(readFileSync('/private/tmp/threadflo-kurta-proposed-profile.json','utf8')),mutations=0;
 await page.route('**/api/capture/assets/**',r=>r.fulfill({path:'fixtures/visual-decomposition/kurta_front.png',contentType:'image/png'}));
 await page.route('**/api/capture/profiles',r=>r.fulfill({json:{profile}}));
 await page.route('**/api/capture/profiles/*',r=>{
  if(r.request().method()==='POST'){
   const body=r.request().postDataJSON();mutations++;const at=new Date().toISOString();
   if(body.action==='correct'){const o=profile.observations.find((o:any)=>o.observation_id===body.observationId);profile=appendManual(profile,{target:o.target,attribute_key:o.attribute_key,availability:'value',value:body.value,basis:'staff_observed',note:'Operator correction'},'operator','correction',at);profile=reviewCandidate(profile,{revision:profile.revision,action:'accept',observationId:'correction'},'operator','corrected',at);}
   else profile=reviewCandidate(profile,{revision:profile.revision,action:body.action,observationId:body.observationId},'operator',`decision-${mutations}`,at);
  }
  return r.fulfill({json:{profile,run:null}});
 });
 await page.goto('/purchase/purchase-entry');await expect(page.locator('.pi-screen')).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('threadflo:draft:v1:')))).toBe(true);
 await page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('threadflo:draft:v1:'))!,d=JSON.parse(localStorage.getItem(key)!);d.savedAt=Date.now()+1000;d.doc.lines=[{id:'kurta-line',pid:'',name:'Olive kurta',qty:1,rate:100,needsSetup:true}];localStorage.setItem(key,JSON.stringify(d));});await page.reload();
 await page.getByRole('group',{name:'Edit item 1',exact:true}).click();await page.getByRole('button',{name:'Create / set up product',exact:true}).click();
 await page.getByRole('button',{name:'Enter details without a photo',exact:true}).click();await expect(page.getByText('Olive green',{exact:true})).toBeVisible();expect(mutations).toBe(0);
 const colour=page.getByTestId('clothing-suggestion').filter({hasText:'Primary observed colour'});await colour.getByRole('button',{name:'Accept',exact:true}).click();await expect(colour.getByRole('button',{name:'Clear selection'})).toBeVisible();
 const decoration=page.getByTestId('clothing-suggestion').filter({hasText:'Printed'});await decoration.getByRole('button',{name:'Edit',exact:true}).click();await decoration.getByRole('checkbox',{name:'print like',exact:true}).uncheck();await decoration.getByRole('checkbox',{name:'embroidery like',exact:true}).check();await decoration.getByRole('button',{name:'Save correction'}).click();
 await expect(page.getByTestId('clothing-suggestion').filter({hasText:'Operator correction'}).getByText('embroidery like',{exact:true})).toBeVisible();
 await colour.getByRole('button',{name:'View evidence'}).click();await expect(colour.getByRole('img')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:'/private/tmp/threadflo-kurta-review-mobile.png',fullPage:true});
 await colour.getByRole('button',{name:'Clear selection'}).click();await expect(colour.getByRole('button',{name:'Accept',exact:true})).toBeVisible();
 await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'/private/tmp/threadflo-kurta-review-desktop.png',fullPage:true});
 expect(errors).toEqual([]);await expect(page.locator('[data-nextjs-dialog]')).toHaveCount(0);
});
