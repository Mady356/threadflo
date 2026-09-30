import {test,expect} from '@playwright/test';
test.skip(process.env.THREADFLO_LOCAL_E2E!=='1','Isolated server with mocked APIs only');
test('supplier search is debounced and loads bounded pages',async({page,baseURL})=>{
 await page.context().addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
 await page.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'dev-perf@example.test',email:'perf@example.test',name:'Performance tester',businessId:'dev-business',businessName:'Development Store',role:'owner',source:'development'})));
 await page.route('**/api/visual-decomposition/**',route=>route.fulfill({json:{masters:[],doc:null,stored:'cloud'}}));
 const queries:string[]=[];
 await page.route('**/api/purchase-invoices/masters?**',route=>{
  const url=new URL(route.request().url());queries.push(url.search);const offset=Number(url.searchParams.get('offset'));
  return route.fulfill({json:{records:Array.from({length:25},(_,i)=>({id:`supplier-${offset+i}`,name:`Textiles ${offset+i}`})),hasMore:offset===0}});
 });
 await page.goto('/purchase/purchase-entry');
 await page.getByText('Choose supplier',{exact:true}).click();
 const input=page.getByRole('textbox',{name:'Search supplier'});await expect(input).toBeVisible();
 await input.fill('T');await input.fill('Te');await input.fill('Textiles');
 await expect(page.getByRole('button',{name:'Textiles 0',exact:true})).toBeVisible();
 expect(queries.filter(q=>new URLSearchParams(q).get('q')==='Textiles')).toHaveLength(1);
 expect(queries.some(q=>['T','Te'].includes(new URLSearchParams(q).get('q')||''))).toBe(false);
 await page.getByRole('button',{name:'Load more',exact:true}).click();
 await expect(page.getByRole('button',{name:'Textiles 49',exact:true})).toBeVisible();
 expect(queries.some(q=>new URLSearchParams(q).get('offset')==='25')).toBe(true);
 await page.setViewportSize({width:390,height:844});
 await page.screenshot({path:'/private/tmp/threadflo-performance-picker.png',fullPage:true});
});
