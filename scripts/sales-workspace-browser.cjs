const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const {join}=require('node:path');
const {mkdirSync}=require('node:fs');
const base=process.env.SALES_TEST_URL||'http://127.0.0.1:3101';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Local test server required');
const output=process.env.SALES_TEST_OUTPUT||'/private/tmp/threadflo-sales-qa';mkdirSync(output,{recursive:true});
let browser;
(async () => {
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||join(process.cwd(),'.playwright-browsers/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')});
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:base}]);
 await context.addInitScript(()=>localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'u-owner',email:'qa@example.test',name:'QA Owner',businessId:'bg-main',role:'owner',source:'development'})));
 const page=await context.newPage(),errors=[],records=new Map();page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==new URL(base).origin||u.pathname.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Unmocked request blocked by browser test'}});return route.continue();});
 await page.route('**/api/sales/visits**',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()==='GET'){const id=url.searchParams.get('id');return route.fulfill({status:id&&!records.has(id)?404:200,json:id?(records.get(id)||{error:'Not found'}):{visits:[...records.values()]}});}
  const b=req.postDataJSON(),old=records.get(b.id);if(old&&old.revision!==b.revision)return route.fulfill({status:409,json:{error:'Revision conflict'}});
  const record={...old,id:b.id,document:b.document||old.document,revision:(old?.revision||0)+1,status:b.action==='confirm'?'confirmed':old?.status||'active',sale_id:old?.sale_id||null,total:old?.total||0,paid:old?.paid||0,returned:old?.returned||0,fulfilled:false,updated_at:new Date().toISOString(),events:old?.events||[],created_at:old?.created_at||new Date().toISOString()};
  if(b.action==='confirm'){record.total=9300;record.paid=7000;record.sale_id='mock-sale';record.events=[{id:b.eventId,kind:'confirm',created_at:new Date().toISOString()}];record.receipts=b.document.payments.map(p=>({...p,status:'staff_recorded'}));record.lines=b.document.document.lines.map(l=>({id:l.id,snapshot:l,quantity:1,total:l.rate,handed:l.service?0:1,returned:0,task_id:l.service?'mock-task':null}));}
  if(b.action==='return'){record.returned=6900;record.paid=100;record.events=[...record.events,{id:b.eventId,kind:'return',created_at:new Date().toISOString()}];record.lines[0].returned=1;record.credits=[...(record.credits||[]),{event_id:b.eventId,line_id:record.lines[0].id,amount:6900}];}
  records.set(b.id,record);
  // Persist the command, then lose its response: the client must reconcile.
  if(['confirm','return'].includes(b.action))return route.fulfill({status:503,json:{error:'Simulated lost response'}});
  return route.fulfill({json:record});
 });
 await page.goto(base+'/sales/record-sale');
 await page.locator('.sv-products').waitFor({timeout:60000});
 await page.screenshot({path:output+'/catalogue.png'});
 const item=page.locator('.sv-product').filter({has:page.getByRole('button',{name:'Add',exact:true,disabled:false})}).first();
 const name=await item.locator('.sv-name-button').innerText();
 await item.getByRole('button',{name:'Add',exact:true}).click();
 await page.getByRole('button',{name:'View bill',exact:true}).click();
 await page.locator('.sv-bill').waitFor();
 await page.screenshot({path:output+'/bill.png'});
 
 await page.getByRole('button',{name:'Visit options',exact:true}).click();
 await page.getByRole('button',{name:'Add custom order',exact:true}).click();
 await page.getByLabel('Custom item description',{exact:true}).fill('Made to order blouse');
 await page.getByRole('button',{name:'Done',exact:true}).click();
 await page.waitForTimeout(1600);await page.reload();await page.locator('.sv-workspace').waitFor();await page.screenshot({path:output+'/restored.png'});await page.getByText('Made to order blouse',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Complete sale',exact:true}).click();await page.getByLabel('Cash tendered',{exact:true}).waitFor();
 await page.waitForTimeout(350);await page.screenshot({path:output+'/payment.png'});
 await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
 for(const [width,height] of [[320,740],[390,490],[1280,900]]){await page.setViewportSize({width,height});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'page overflow at '+width);const footer=await page.locator('.sv-footer').boundingBox();assert(footer.y+footer.height<=height+2,'footer below viewport');await page.screenshot({path:output+'/'+width+'x'+height+'.png'});}
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(1000);
 const issuedId=new URL(page.url()).searchParams.get('visit'),fixture=records.get(issuedId);
 fixture.revision++;fixture.updated_at=new Date().toISOString();fixture.document.revision=fixture.revision;
 fixture.document.context={buyingFor:'Unknown / not shared',age:'Unknown / not shared',occasion:'Unknown / not shared',budget:''};
 fixture.document.document.h.party='mock-customer';fixture.document.document.h.customer_name='QA customer';
 fixture.document.document.lines[0]={...fixture.document.document.lines[0],name:'QA saree',rate:6900,gst:5};
 fixture.document.document.lines[1]={...fixture.document.document.lines[1],pid:'mock-dupatta',custom:false,name:'QA dupatta',rate:2400,gst:5,service:'Add tassels',instructions:'Gold tassels',readyDate:'2026-10-01'};
 fixture.document.payments=[{id:'p1',mode:'UPI',amount:5000},{id:'p2',mode:'Cash',amount:2000}];
 await page.reload();await page.getByRole('button',{name:'Complete sale',exact:true}).click();
 await page.getByText('Record ₹7,000 · change ₹0 · remaining ₹2,300',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Record ₹7,000 & confirm sale',exact:true}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Check saved result',exact:true}).waitFor();
 await page.reload(); // Mount reconciles the persisted event against server history.
 await page.getByRole('button',{name:'Collect remaining payment',exact:true}).waitFor();
 assert.equal(await page.locator('.sv-summary').getByText('₹2,300',{exact:true}).count(),1);
 await page.screenshot({path:output+'/confirmed.png'});
 await page.goto(base+'/sales/sales-returns?visit='+issuedId);
 await page.getByLabel('Return quantity',{exact:true}).first().fill('1');
 await page.getByRole('combobox',{name:/^Condition/}).selectOption('Repair');
 await page.getByRole('combobox',{name:/^Financial resolution/}).selectOption('Store credit');
 await page.getByRole('button',{name:'Record store credit · ₹6,900',exact:true}).click();
 await page.getByRole('button',{name:'Check saved return',exact:true}).waitFor();await page.reload();
 await page.getByRole('button',{name:'Check saved return',exact:true}).click();await page.getByText('Return recorded',{exact:true}).waitFor();
 await page.screenshot({path:output+'/return.png'});
 assert.deepEqual(errors,[]);console.log(JSON.stringify({result:'PASS',name,savedVisits:records.size,errors,url:page.url(),title:await page.title(),recoveredConfirmation:true,recoveredReturn:true}));await browser.close();
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>browser?.close());
