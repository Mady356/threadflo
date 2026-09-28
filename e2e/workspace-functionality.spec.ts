import { test, expect, type Page } from '@playwright/test';

// Run only against an isolated development server with Supabase disabled.
// THREADFLO_LOCAL_E2E=1 PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://localhost:3017 npm run test:e2e -- e2e/workspace-functionality.spec.ts --project=chromium
test.setTimeout(45_000);
const enabled = process.env.THREADFLO_LOCAL_E2E === '1';
test.skip(!enabled, 'Requires isolated local preview, never a production database');
const storeKey = 'satvaseekr_os_local_data_v1';
async function state(page: Page) { return page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), storeKey); }
test.beforeEach(async ({ page, context, baseURL }) => {
  await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:baseURL!}]);
  await page.addInitScript(() => localStorage.setItem('satvaseekr-dev-auth-user', JSON.stringify({id:'dev-audit@example.test',email:'audit@example.test',name:'Audit',businessId:'dev-business',businessName:'Development Store',role:'owner',source:'development'})));
  // Optional visual services are not part of local ledger testing.
  await page.route('**/api/visual-decomposition/**', route => route.fulfill({status:503,json:{error:'Not configured in local test'}}));
  await page.goto('/');
  await expect(page.getByRole('navigation', {name:'Main navigation'})).toBeVisible();
  await expect.poll(async () => (await state(page)).products?.length || 0).toBeGreaterThan(0);
});

test('all main tabs and directories open without runtime errors', async ({page}) => {
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  for(const path of ['/purchase','/production','/sales','/intelligence','/more','/more/products','/more/suppliers','/more/customers','/more/karigars','/more/locations','/more/settings','/more/import-export']){
    await page.goto(path);
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByText('Page not found',{exact:true})).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('barcode deep link, missing record, and CSV import persist',async({page})=>{
  await page.goto('/scan?code=AUDIT-BARCODE');
  await expect(page.getByRole('textbox',{name:'Search',exact:true})).toHaveValue('AUDIT-BARCODE');
  await page.goto('/r/missing-audit-record');
  await expect(page.getByText('Record not found',{exact:true})).toBeVisible();
  await page.goto('/more/import-export');
  await page.getByLabel('Choose CSV file').setInputFiles({name:'items.csv',mimeType:'text/csv',buffer:Buffer.from('Name,Code,Category,Price\nAudit CSV Item,AUDIT-CSV,saree,1234')});
  await page.getByRole('button',{name:'Import 1 rows'}).click();
  await expect(page.getByText('1 items imported',{exact:true})).toBeVisible();
  await page.goto('/more/products');
  await page.getByPlaceholder('Search name, code, colour').fill('AUDIT-CSV');
  await expect(page.getByText('Audit CSV Item',{exact:true})).toBeVisible();
  await page.reload();
  await page.getByPlaceholder('Search name, code, colour').fill('AUDIT-CSV');
  await page.getByText('Audit CSV Item',{exact:true}).click();
  await page.getByRole('link',{name:'Edit item',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Item name',exact:true})).toHaveValue('Audit CSV Item');
});

test('manual purchase saves once and survives reopening',async({page})=>{
  const before=await state(page);
  await page.goto('/purchase/purchase-entry');
  await page.getByRole('button',{name:'Enter manually',exact:true}).click();
  await page.getByRole('button',{name:'Start entering'}).click();
  const supplier=before.parties.find((p:any)=>p.party_type==='supplier');
  await page.getByRole('button').filter({has:page.getByText(supplier.name,{exact:true})}).click();
  await page.getByLabel('Supplier invoice number').fill('AUDIT-PURCHASE');
  await page.getByRole('button',{name:'Next: Items',exact:true}).click();
  await page.getByRole('button',{name:'Add item',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button').filter({has:page.locator('.tf-name')}).first().click();
  await dialog.getByRole('button',{name:/Done ·/}).click();
  await page.getByRole('button',{name:'Next: Optional details'}).click();
  await page.getByRole('button',{name:'Review purchase',exact:true}).click();
  await page.getByRole('button',{name:/Save purchase ·/}).click();
  await expect(page.getByRole('heading',{name:'Purchase saved'})).toBeVisible();
  await expect.poll(async()=> (await state(page)).purchases.length).toBe(before.purchases.length+1);
  const saved=(await state(page)).purchases.find((p:any)=>p.invoice_number==='AUDIT-PURCHASE');
  await page.goto(`/r/${saved.id}`);
  await expect(page.getByText('Invoice AUDIT-PURCHASE',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/Save purchase/})).toHaveCount(0);
  await page.goto(`/purchase/purchase-returns?against=${saved.id}`);
  await page.getByRole('button',{name:'Next: Items',exact:true}).click();
  await page.getByRole('button',{name:'Next: Reason',exact:true}).click();
  await page.getByRole('button',{name:'Review supplier return note'}).click();
  await page.getByRole('button',{name:/Save supplier return note ·/}).click();
  await expect(page.getByRole('heading',{name:'Supplier return note saved'})).toBeVisible();
  expect((await state(page)).purchaseReturns[0].purchase_entry_id).toBe(saved.id);
});

test('sale uses selected customer and location; confirmed sale is read-only',async({page})=>{
  const before=await state(page);
  await page.goto('/sales/record-sale');
  const customer=before.parties.find((p:any)=>p.party_type==='customer');
  await page.getByLabel('Customer',{exact:true}).selectOption(customer.id);
  await expect(page.getByLabel('Mobile',{exact:true})).toHaveValue(customer.phone||'');
  const locationIds=await page.getByLabel('Selling location').locator('option').evaluateAll(options=>options.map(option=>(option as HTMLOptionElement).value));
  const unit=before.inventoryUnits.find((u:any)=>u.status==='in_stock'&&u.quantity>=1&&locationIds.includes(u.location_id));
  await page.getByLabel('Selling location').selectOption(unit.location_id);
  await page.getByRole('button',{name:'25–34',exact:true}).click();
  await page.getByRole('button',{name:'Woman',exact:true}).click();
  await page.getByRole('button',{name:'Wedding',exact:true}).click();
  await page.getByRole('button',{name:'Next: Show items'}).click();
  await page.getByRole('button',{name:'Scan barcode',exact:true}).click();
  await page.getByPlaceholder('Scan or enter barcode').fill('missing');
  await page.getByRole('button',{name:'Add scanned item'}).click();
  await expect(page.getByText('No item matches this barcode. Check the code and try again.')).toBeVisible();
  const product=before.products.find((p:any)=>p.id===unit.product_id);
  await page.getByPlaceholder('Scan or enter barcode').fill(product.business_product_code||product.barcode_value||product.barcode);
  await page.getByRole('button',{name:'Add scanned item'}).click();
  await page.getByRole('button',{name:'View cart'}).click();
  await page.getByRole('button',{name:'Next: Payment'}).click();
  await page.getByRole('button',{name:'Review tax invoice'}).click();
  await page.getByRole('button',{name:/Save tax invoice ·/}).click();
  await expect(page.getByRole('heading',{name:'Tax invoice saved'})).toBeVisible();
  await expect.poll(async()=>(await state(page)).saleEntries.length).toBe(before.saleEntries.length+1);
  const after=await state(page),sale=after.saleEntries[0];
  expect(sale.customer_id).toBe(customer.id);
  expect(after.movements.find((m:any)=>m.related_document_id===sale.id).from_location_id).toBe(unit.location_id);
  await page.goto(`/r/${sale.id}`);
  await expect(page.getByRole('heading',{name:'Tax invoice',exact:true}).first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Edit',exact:true})).toHaveCount(0);
  await page.goto(`/sales/sales-returns?against=${sale.id}`);
  await page.getByRole('button',{name:'Next: Items',exact:true}).click();
  await page.getByRole('button',{name:'Next: Condition',exact:true}).click();
  await page.getByRole('button',{name:'Review return note'}).click();
  await page.getByRole('button',{name:/Save return note ·/}).click();
  await expect(page.getByRole('heading',{name:'Return note saved'})).toBeVisible();
  expect((await state(page)).salesReturns[0].sale_id).toBe(sale.id);
});

test('contact creation and editing retain typed values and persist',async({page})=>{
  await page.goto('/more/customers');
  await page.getByRole('button',{name:'Add contact'}).click();
  await page.getByRole('textbox',{name:'Name',exact:true}).pressSequentially('Audit customer');
  await page.getByRole('textbox',{name:'Phone',exact:true}).fill('9000000001');
  await page.getByRole('button',{name:'Save contact'}).click();
  await page.getByRole('link').filter({has:page.getByText('Audit customer',{exact:true})}).click();
  await expect(page).toHaveURL(/\/more\/parties\//);
  await page.reload();
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Name',exact:true})).toHaveValue('Audit customer');
  await page.getByRole('textbox',{name:'City',exact:true}).fill('Audit city');
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByText(/Audit city · 9000000001/)).toBeVisible();
});

test('transfer two items preserves both stock movements',async({page})=>{
  await page.goto('/production/godown-transfer');
  await expect(page.getByRole('button',{name:'Next: To',exact:true})).toBeVisible({timeout:15000});
  await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('threadflo:draft:')&&key.endsWith(':gt')))).toBe(true);
  // Resume a prepared draft to exercise the real review/save pipeline with multiple lines.
  const prepared=await page.evaluate(key=>{
    const data=JSON.parse(localStorage.getItem(key)||'{}');
    const draftKey=Object.keys(localStorage).find(key=>key.startsWith('threadflo:draft:')&&key.endsWith(':gt'))!;
    const envelope=JSON.parse(localStorage.getItem(draftKey)!);
    const source=envelope.doc.h.from;
    const units=data.inventoryUnits.filter((u:any)=>u.location_id===source&&u.status==='in_stock'&&u.quantity>=1).filter((u:any,i:number,all:any[])=>all.findIndex(x=>x.product_id===u.product_id)===i).slice(0,2);
    const destination=data.inventoryUnits.find((u:any)=>u.location_id!==source).location_id;
    envelope.doc.h.to=destination;
    envelope.doc.lines=units.map((unit:any)=>{const product=data.products.find((p:any)=>p.id===unit.product_id);return {id:crypto.randomUUID(),pid:product.id,name:product.title,code:product.business_product_code||product.barcode,qty:1,rate:0,unit:'pcs'};});
    localStorage.setItem(draftKey,JSON.stringify(envelope));
    return {source,destination,products:units.map((u:any)=>u.product_id),count:data.movements.length};
  },storeKey);
  expect(prepared.products).toHaveLength(2);
  await page.reload();
  await page.getByRole('button',{name:'Next: To',exact:true}).click();
  await page.getByRole('button',{name:'Next: Items',exact:true}).click();
  await page.getByRole('button',{name:'Review stock transfer note'}).click();
  await page.getByRole('button',{name:/Save stock transfer note ·/}).click();
  await expect(page.getByRole('heading',{name:'Stock moved'})).toBeVisible();
  const after=await state(page);
  expect(after.movements.length).toBe(prepared.count+2);
  for(const pid of prepared.products)expect(after.inventoryUnits.some((unit:any)=>unit.product_id===pid&&unit.location_id===prepared.destination&&unit.quantity>=1)).toBe(true);
});

test('job issue and partial receipt preserve the remaining quantity',async({page})=>{
  await page.goto('/production/job-issue');
  await expect(page.getByPlaceholder('Search job workers')).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith('threadflo:draft:')&&key.endsWith(':ji')))).toBe(true);
  await page.evaluate(key=>{
    const data=JSON.parse(localStorage.getItem(key)||'{}');
    const draftKey=Object.keys(localStorage).find(key=>key.startsWith('threadflo:draft:')&&key.endsWith(':ji'))!;
    const envelope=JSON.parse(localStorage.getItem(draftKey)!);
    const unit=data.inventoryUnits.find((u:any)=>u.location_id===envelope.doc.h.godown&&u.status==='in_stock'&&u.quantity>=1);
    const product=data.products.find((p:any)=>p.id===unit.product_id);
    envelope.doc.h.party=data.parties.find((p:any)=>['karigar','tailor','dyer','finisher'].includes(p.party_type)).id;
    envelope.doc.lines=[{id:crypto.randomUUID(),pid:product.id,name:product.title,code:product.business_product_code||product.barcode,qty:1,rate:10,unit:'pcs'}];
    localStorage.setItem(draftKey,JSON.stringify(envelope));
  },storeKey);
  await page.reload();
  await page.getByRole('button',{name:'Next: Job details'}).click();
  await page.getByRole('button',{name:'Next: Materials sent'}).click();
  await page.getByRole('button',{name:'Next: Expected output'}).click();
  await page.getByRole('button',{name:'Review job issue slip'}).click();
  await page.getByRole('button',{name:/Save job issue slip ·/}).click();
  await expect(page.getByRole('heading',{name:'Job issued'})).toBeVisible();
  const issue=(await state(page)).jobIssueSlips[0];
  await page.goto(`/production/job-receive?against=${issue.id}`);
  await page.getByRole('button',{name:'Next: What was sent'}).click();
  await page.getByRole('button',{name:'Next: Quantities'}).click();
  await page.getByRole('spinbutton',{name:'Quantity received now',exact:true}).fill('0.5');
  await page.getByRole('button',{name:'Next: Rates and charges'}).click();
  await page.getByRole('button',{name:'Review job receipt'}).click();
  await page.getByRole('button',{name:/Save job receipt ·/}).click();
  await expect(page.getByRole('heading',{name:'Job received'})).toBeVisible();
  await page.goto(`/production/job-receive?against=${issue.id}`);
  await page.getByRole('button',{name:'Next: What was sent'}).click();
  await page.getByRole('button',{name:'Next: Quantities'}).click();
  await expect(page.getByRole('spinbutton',{name:'Quantity received now',exact:true})).toHaveValue('0.5');
});

test('Intelligence reports save and transaction export downloads',async({page})=>{
  await page.goto('/intelligence/reports/new');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByRole('button',{name:'Saved',exact:true})).toBeVisible();
  await page.goto('/intelligence');
  await page.getByRole('tab',{name:'Reports',exact:true}).click();
  await expect(page.getByRole('link',{name:/Sales · 90d · by colour/})).toBeVisible();
  await page.goto('/more/import-export');
  const pending=page.waitForEvent('download');
  await page.getByRole('button',{name:'Transactions',exact:true}).click();
  const download=await pending;
  expect(download.suggestedFilename()).toBe('threadflo-transactions.json');
});

test('image preview is visible while deeper analysis is still processing',async({page})=>{
  const {readFile}=await import('node:fs/promises');
  const result=JSON.parse(await readFile('public/visual-decomposition/kurta_front.json','utf8'));
  let finished=false, polls=0;
  await page.route('**/api/visual-decomposition/jobs',route=>route.fulfill({status:202,json:{id:'preview-test'}}));
  await page.route('**/api/visual-decomposition/jobs/preview-test',route=>{polls++;return route.fulfill({json:{id:'preview-test',status:finished?'ready':'processing',updatedAt:String(polls),result}});});
  await page.goto('/more/vision-lab');
  await expect(page.getByRole('button',{name:'Process image'})).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles('fixtures/visual-decomposition/kurta_front.png');
  await expect(page.getByText('Preparing a preview; deeper image analysis continues in the background…')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Provenance',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Process image'})).toBeDisabled();
  finished=true;
  await expect(page.getByRole('button',{name:'Process image'})).toBeEnabled();
  expect(polls).toBeGreaterThan(1);
});

test('invoice OCR begins before upload completes and failure keeps the uploaded source',async({page})=>{
  let ocrStarted=false, releaseUpload!:()=>void;
  const uploadHeld=new Promise<void>(resolve=>{releaseUpload=resolve;});
  await page.route('**/api/uploads',async route=>{await uploadHeld;await route.fulfill({json:{url:'/uploads/test-invoice.pdf'}});});
  await page.route('**/api/ocr',route=>{ocrStarted=true;return route.fulfill({json:{status:'failed',error:'Test invoice needs manual entry'}});});
  await page.goto('/purchase/purchase-entry');
  await page.locator('input[type="file"]').first().setInputFiles({name:'invoice.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')});
  await expect.poll(()=>ocrStarted).toBe(true);
  releaseUpload();
  await expect(page.getByRole('alert').filter({hasText:'Test invoice needs manual entry'})).toBeVisible();
  await expect.poll(async()=>JSON.stringify(await page.evaluate(()=>Object.entries(localStorage).filter(([key])=>key.includes('draft'))))).toContain('/uploads/test-invoice.pdf');
});

test('OCR review displays full invoice and retains editable item values',async({page})=>{
  const {invoiceFixture}=await import('../scripts/fixtures/invoice');
  const {invoiceToPurchaseFields}=await import('../lib/intelligence/ocr-contract');
  await page.route('**/api/uploads',route=>route.fulfill({json:{url:'/uploads/review-invoice.pdf'}}));
  await page.route('**/api/ocr',route=>route.fulfill({json:{status:'extracted',confidence:.95,...invoiceToPurchaseFields(invoiceFixture,'review')}}));
  await page.goto('/purchase/purchase-entry');
  await page.locator('input[type="file"]').first().setInputFiles({name:'invoice.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')});
  await expect(page.getByText('Invoice read · 1 line · supplier matched')).toBeVisible();
  await expect(page.getByText('9876543210',{exact:true})).toBeVisible();
  await expect(page.getByText('Code: RT-77 · HSN: 5007')).toBeVisible();
  await expect(page.getByText('CGST: 2.5% · SGST: 2.5% · Tax: 810')).toBeVisible();
  await expect(page.getByText('Line total: ₹17,010')).toBeVisible();
  const draft=await page.evaluate(()=>{const entry=Object.entries(localStorage).find(([key])=>key.startsWith('threadflo:draft:')&&key.endsWith(':pe'));return entry?JSON.parse(entry[1]).doc:null;});
  expect(draft.lines[0]).toMatchObject({qty:4,rate:4500,disc:10,gst:5,hsn:'5007'});
  expect(draft.h.bill_no).toBe('RT/9217');
  expect(draft.extractedInvoice.totals.grand_total).toBe(17010);
  await page.getByRole('button',{name:'Edit line 1',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
