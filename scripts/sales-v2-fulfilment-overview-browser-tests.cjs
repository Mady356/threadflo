/* Actual F overview route with fictional HTTP. Browser plugin not available;
 * Playwright / installed Chrome. Native/API source assertions are separate. */
const {chromium,expect:baseExpect}=require("@playwright/test"),assert=require("node:assert/strict"),fs=require("node:fs");
const {id,entity,initialStore,locations,production}=require("./fixtures/design-fidelity.cjs"),{fulfilmentFixture,handoverFixture}=require("./fixtures/sales-fulfilment-v2.cjs");
const expect=baseExpect.configure({timeout:30000}),base=process.env.FINAL_TEST_BASE||"http://localhost:3198",out="/private/tmp/threadflo-sales-v2-qa/fulfilment-overview";assert(["localhost","127.0.0.1"].includes(new URL(base).hostname));fs.mkdirSync(out,{recursive:true});
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});try{
 const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:"reduce"});await context.addCookies([{name:"satvaseekr_dev_auth",value:"1",url:base}]);await context.addInitScript(({store})=>{localStorage.setItem("satvaseekr-dev-auth-user",JSON.stringify({id:"u-owner",businessId:"demo-palki-2026",name:"Fictional owner",email:"fixture@example.invalid",role:"owner",source:"development"}));localStorage.setItem("satvaseekr_os_local_data_v1",JSON.stringify(store));},{store:initialStore});
 const page=await context.newPage(),errors=[],captures=[];page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(120000);page.on("pageerror",e=>errors.push(e.message));
 let totalsUnavailable=false,fixture=fulfilmentFixture(),failure="",gate=null,writes=0;
 await page.route("**/*",async route=>{const req=route.request(),url=new URL(req.url());if(url.origin!==base)return route.abort();if(!url.pathname.startsWith("/api/"))return route.continue();
  if(url.pathname==="/api/workspace/bootstrap")return route.fulfill({json:{user:{id:"u-owner",role:"owner"},business:initialStore.businessGroup,entities:initialStore.companyEntities,locations,activeEntityId:entity}});
  if(url.pathname==="/api/sales/fulfilment"){
   if(req.method()==="GET"){if(gate)await gate;if(failure)return route.fulfill({status:503,json:{error:failure}});if(url.searchParams.get("view")==="progress"){
     if(totalsUnavailable)return route.fulfill({status:503,json:{error:"Fictional history unavailable"}});
     const invoices=["first","final","combined"].map(kind=>handoverFixture(kind).record).flatMap(record=>{
       const lines=fixture.state.invoices.filter(line=>line.visitId===record.id);
       if(!lines.length)return [];
       const quantity=lines.reduce((n,line)=>n+line.quantity,0);
       const ready=lines.filter(line=>fixture.state.order.lines.find(l=>l.id===line.lineId)?.kind==="ready").reduce((n,line)=>n+line.quantity,0);
       return [{id:record.id,reference:record.invoice_number,date:record.created_at,invoiceTotal:record.total,amount:record.total,quantity,ready,custom:quantity-ready,handed:lines.reduce((n,line)=>n+line.handed,0),returned:0,paid:record.paid,due:0,advance:0,invoiceAdvance:0,invoiceCredit:0,methods:[]}];
     });
     const sum=key=>invoices.reduce((n,row)=>n+row[key],0);
     return route.fulfill({json:{version:1,snapshot:"b".repeat(32),order:fixture.state.order,total:sum("amount"),quantity:sum("quantity"),handed:sum("handed"),returned:0,containsUnrelatedItems:false,next:null,invoices}});
   }
   return route.fulfill({json:fixture.state});}
   writes++;const body=req.postDataJSON();assert.equal(body.request.action,"preference");fixture.state.preference=body.request.preference;fixture.state.revision++;return route.fulfill({json:fixture.state});
  }
  if(url.pathname.startsWith("/api/production"))return route.fulfill({json:production});
  assert.equal(req.method(),"GET");return route.fulfill({json:{}});
 });
 const url=()=>`${base}/sales/orders/fulfilment?id=${fixture.state.order.id}&entity=${entity}`,screen=page.locator(".sales-v2-fulfilment-overview");
 async function shot(name,geometry=true){await page.evaluate(()=>document.fonts.ready);await page.waitForFunction(()=>[...document.images].every(image=>image.complete&&image.naturalWidth>0));if(geometry){
   const header=await screen.locator("> header").boundingBox();
   const dock=await screen.locator("> footer").boundingBox();
   assert(header && dock && header.y===0 && dock.y+dock.height===page.viewportSize().height);
   const primary=await screen.locator("footer>.tf-primary").boundingBox();
   assert(primary.height>=44 && primary.width===page.viewportSize().width-40);
   for(const row of await screen.locator(".sales-v2-fulfilment-line").all()){
     const rect=await row.boundingBox();assert(rect && rect.height>=44 && rect.width===primary.width);
   }
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:`${out}/${name}.png`,animations:"disabled"});captures.push(name);}
 for(const [stage,node,status,action] of [
  ["default","F01","Open","Hold 3 ready pieces"],["held","F05","Held for together delivery","Create Production Order"],["planned","F06","Partially ready","View Production Order"],["ready","F07","All ready","Invoice all five pieces"],["partial","F14","3 ready now","Invoice 3 ready pieces"],["issued","F18","Partially invoiced","Hand over 3"],["handed","F20","Partially handed over","Create Production Order"],["lastready","F21","Last 2 ready","Invoice remaining two"],["fullyinvoiced","F25","Invoiced · waiting for collection","Record final handover"],["complete","F27","Complete","View linked invoices"],["combinedissued","F11","Invoiced · waiting for collection","Hand over five"],["combinedcomplete","F13","Complete","Done"],
 ]){
  fixture=fulfilmentFixture(stage);await page.goto(url());await expect(screen.locator(".sales-v2-order-context >span")).toHaveText(status);await expect(screen.locator("footer>.tf-primary")).toHaveText(action);await expect(screen.locator(".sales-v2-order-metrics>div:first-child>strong")).toHaveText("5");if(fixture.state.invoices.length){
    const source=handoverFixture(stage.startsWith("combined")?"combined":"first").record;
    const link=screen.locator(`a[href^="/sales?visit=${source.id}&"]`);
    await expect(link).toContainText("₹"+source.total.toLocaleString("en-IN"));
  }
  await shot(`${node}-${stage}-390`,stage!=="held");
  if(stage==="held") await expect(screen.locator('.sales-v2-fulfilment-line').first().locator('small')).toHaveText('3 held · TF-001A / TF-001B / TF-002C');
  if(stage==="ready" || stage==="lastready")await expect(screen.locator(".sales-v2-fulfilment-line").last()).toContainText("TF-003D / TF-003E");
  if(stage==="planned")await expect(screen.locator("footer>a.tf-primary")).toHaveAttribute("href",new RegExp(`order=${id(2460)}`));
  if(stage==="handed")await expect(screen.locator("footer>a.tf-primary")).toHaveAttribute("href",new RegExp(`sourceOrder=${fixture.state.order.id}`));
 }
 fixture=fulfilmentFixture();await page.goto(url());await screen.getByRole("button",{name:/Delivery preference/i}).click();await shot('F02-canonical-preference-together-390',false);await page.getByRole("radio",{name:/Allow partial delivery/}).click();await shot('F31-canonical-preference-partial-390',false);assert.equal(writes,0);await page.getByRole("button",{name:"Save preference"}).click();await expect(screen.locator("footer>.tf-primary")).toHaveText("Invoice 3 ready pieces");assert.equal(writes,1);
 fixture=fulfilmentFixture("complete");await page.reload();await screen.getByRole("link",{name:"View linked invoices"}).click();await expect(page.getByRole("heading",{name:"Order invoices"})).toBeVisible();
 totalsUnavailable=true;fixture=fulfilmentFixture("combinedissued");await page.goto(url());
 const original=screen.getByRole("link",{name:/SI-0103/});await expect(original).toBeVisible();await expect(original).toHaveAttribute("href",/visit=/);await expect(original).not.toContainText("₹");totalsUnavailable=false;
 fixture=fulfilmentFixture();failure="Original fulfilment temporarily unavailable";await page.goto(url());await expect(screen.locator('[role="alert"]')).toContainText(failure);await shot("F-unavailable-390",false);failure="";await screen.getByRole("button",{name:"Retry",exact:true}).click();await expect(screen.locator(".sales-v2-order-context")).toBeVisible();
 let release;gate=new Promise(r=>release=r);await page.reload();await expect(screen.getByRole("status")).toHaveText("Opening the Sales Order…");await shot("F-loading-390",false);gate=null;release();await expect(screen.locator(".sales-v2-order-context")).toBeVisible();
 fixture.state.order.lines[0].invoiced=999;await page.reload();await expect(screen.locator('[role="alert"]')).toContainText("could not be verified");await expect(screen.locator("footer")).toHaveCount(0);await shot("F-malformed-fails-closed-390",false);
 fixture=fulfilmentFixture();delete fixture.state.sourceProjectionVersion;await page.reload();await expect(screen.locator("footer>.tf-primary")).toBeDisabled();await expect(screen.getByRole("alert")).toContainText("database update");await shot("F-old-database-readonly-390");
 fixture=fulfilmentFixture();fixture.state.order.customer.name="Fictional customer with a very long name that must not overlap state or hide actions";fixture.state.order.lines[0].name="Fictional long item name with original source description";await page.setViewportSize({width:320,height:568});await page.reload();await expect(screen.locator(".sales-v2-order-context")).toBeVisible();await shot("F-short-long-data-320",false);await screen.getByText("Fulfilment details",{exact:true}).click();await screen.locator(".sales-v2-fulfilment-notice").scrollIntoViewIfNeeded();await expect(screen.locator(".sales-v2-fulfilment-notice")).toBeVisible();await page.setViewportSize({width:390,height:844});
 fixture=fulfilmentFixture();fixture.state.order.lines[0].unit="mtr";fixture.state.order.lines[0].quantity=2.5;await page.reload();await expect(screen.locator(".sales-v2-order-metrics>div:first-child>strong")).toHaveText("2.5 mtr + 3 pieces");await expect(screen.locator("footer>.tf-primary")).toHaveText("Reserve ready items");await shot("F-mixed-units-390",false);
 assert.deepEqual(errors,[]);fs.writeFileSync(`${out}/results.json`,JSON.stringify({captures,writes,errors,browser:"Browser plugin not available; Playwright / installed Chrome",source:"fictional HTTP / actual operational route"},null,2));console.log(`PASS F overview actual routes: ${captures.length} captures;12 native source-derived stages, original ordered count after partial invoices, distinct ready/held/plan/JR/invoice/handover states, staged preference, real destination links, loading/error/retry/malformed/old-database/short-long/mixed units. Fictional HTTP is not persistence evidence.`);
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
