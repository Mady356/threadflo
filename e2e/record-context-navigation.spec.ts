import { test, expect } from "@playwright/test";
test("job slip exact resolution, location switch and responsive shell",async({page,context,baseURL})=>{
 test.skip(!process.env.THREADFLO_PRODUCTION_TEST_TOKEN,"Requires the isolated local fixture");
 expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
 page.setDefaultNavigationTimeout(45000);
 await page.goto(`/api/dev/local-session?token=${process.env.THREADFLO_PRODUCTION_TEST_TOKEN}&next=/production`);
 await expect(page.locator(".pr-job-row").first()).toBeVisible({timeout:45000});
 const entity="00000000-0000-4000-8000-000000000004";
 const data=await(await context.request.get(`/api/production/workspace?entity=${entity}`)).json();
 const job=data.jobs.find((j:any)=>j.status==="active"&&j.reference);
 expect(job).toBeTruthy();
 await page.getByRole("button",{name:"Scan job slip or item code"}).click();
 await page.getByPlaceholder("Enter job reference or item code").fill("THREADFLO JOB "+job.reference);
 await page.getByRole("button",{name:"Open",exact:true}).click();
 await expect(page).toHaveURL(new RegExp("job="+job.id));
 await expect(page.getByRole("heading",{name:job.reference})).toBeVisible();
 await page.getByRole("button",{name:"Back to Production",exact:true}).click();
 const empty=data.entities.find((e:any)=>e.name==="Empty Production fixture");
 expect(empty).toBeTruthy();
 await page.getByLabel("Current business location").selectOption(empty.id);
 await expect(page).toHaveURL(new RegExp("entity="+empty.id));
 await expect(page.locator(".pr-job-row")).toHaveCount(0);
 await page.getByLabel("Current business location").selectOption(entity);
 await expect(page.locator(".pr-job-row").first()).toBeVisible();
 for(const width of [360,390,430,1440]){
   await page.setViewportSize({width,height:width===1440?1000:844});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:`/private/tmp/workflow-final-production-${width}.png`});
 }
 await expect(page.getByRole("navigation",{name:"Main navigation"}).getByRole("link")).toHaveCount(5);
});
