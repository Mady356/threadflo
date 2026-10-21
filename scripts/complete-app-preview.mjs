// Open only the existing private Sales fixture server. No seeds or remote calls.
import { chromium } from "@playwright/test";
const base = "http://127.0.0.1:3029";
const token = process.env.THREADFLO_SALES_TEST_TOKEN;
if (!token) throw Error("Set the local fixture token from COMPLETE_APP_WORKLOG.md.");
const browser = await chromium.launch({ headless: false });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "x-sales-test-token": token } });
  await context.addCookies([{name:"satvaseekr_dev_auth",value:"1",url:base}]);
  await context.addInitScript(() => localStorage.setItem("satvaseekr-dev-auth-user",JSON.stringify({
    id:"20000000-0000-4000-8000-000000000001",businessId:"20000000-0000-4000-8000-000000000002",
    name:"Test operator",email:"sales-fixture@example.invalid",role:"owner",source:"development"
  })));
  const response=await context.request.get(`${base}/api/sales/home?entity=20000000-0000-4000-8000-000000000004&filter=In+progress`);
  if(!response.ok()) throw Error(`Local preview unavailable (${response.status()}). Start the documented isolated server first.`);
  // Never carry fixture authentication to a different origin.
  await context.route("**/*",route => {
    const url=new URL(route.request().url());
    return url.origin===base || ["data:","blob:"].includes(url.protocol) ? route.continue() : route.abort();
  });
  const page=await context.newPage(); await page.goto(`${base}/sales`);
  console.log("Fictional Sales preview opened. Close the browser to end this session.");
  await new Promise(resolve=>browser.on("disconnected",resolve));
} finally { await browser.close(); }
