const {chromium,expect}=require('@playwright/test');
const crypto=require('crypto');
const base=process.env.SMART_CAPTURE_TEST_URL||'http://localhost:3050';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('Local isolated server required');
(async()=>{
const browser=await chromium.launch();const ctx=await browser.newContext({viewport:{width:390,height:844}});
await ctx.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:base}]);
await ctx.addInitScript(()=>{
 localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:'40000000-0000-4000-8000-000000000001',businessId:'40000000-0000-4000-8000-000000000002',name:'Local QA',email:'qa@example.invalid',role:'owner',source:'development'}));
 window.__stops=0;window.__fake=false;
 navigator.mediaDevices.getUserMedia=async ask=>{
  if(!window.__fake)throw new DOMException('Denied','NotAllowedError');
  // A 1600 x 1200 camera. Like a browser, it gives 640 x 480 when it is asked for no size.
  const [w,h]=ask.video.width?[1600,1200]:[640,480],c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.fillStyle='#887766';x.fillRect(0,0,w,h);const s=c.captureStream(3);
  s.getTracks().forEach(t=>{const stop=t.stop.bind(t);t.stop=()=>{window.__stops++;stop();};});return s;
 };
});
const page=await ctx.newPage(),errors=[],localBootstrapRefusals=[];
page.setDefaultNavigationTimeout(120000);
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{
 if(m.type()!=='error'||m.text().includes('503 (Service Unavailable)'))return;
 // The local-only browser user has no connected operational bootstrap session.
 if(m.text().includes('401 (Unauthorized)')&&m.location().url.includes('/api/workspace/bootstrap')){
  localBootstrapRefusals.push(m.location().url);
  return;
 }
 errors.push(m.text());
});
await page.goto(base+'/more/smart-capture-test');await expect(page.getByRole('heading',{name:'Smart Capture · local test'})).toBeVisible({timeout:20000});
const image=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=500;c.height=500;const x=c.getContext('2d');x.fillStyle='#887766';x.fillRect(0,0,500,500);return c.toDataURL('image/png').split(',')[1]}),'base64');
const sha=crypto.createHash('sha256').update(image).digest('hex');
await page.getByLabel('Simulate retention failure').check();await page.getByRole('button',{name:'Open Smart Capture'}).click();
await expect(page.getByText('Camera unavailable or permission denied.',{exact:false})).toBeVisible();
for(const [width,height] of [[320,740],[390,844],[768,1024],[1440,1000]]){
 await page.setViewportSize({width,height});if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Overflow '+width);
 await page.screenshot({path:`/private/tmp/smart-capture-${width}.png`});
}
await page.setViewportSize({width:390,height:844});
await page.getByLabel('Choose product photo',{exact:true}).setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('invalid')});
await expect(page.locator('.gpc [role=alert]')).toContainText('could not be decoded');
await page.getByLabel('Choose product photo',{exact:true}).setInputFiles({name:'original.png',mimeType:'image/png',buffer:image});
await expect(page.getByText('500 × 500 native pixels',{exact:false})).toBeVisible();
await page.getByRole('button',{name:'Retake',exact:true}).click();
await page.getByLabel('Choose product photo',{exact:true}).setInputFiles({name:'original.png',mimeType:'image/png',buffer:image});
await page.getByRole('button',{name:'Use photo',exact:true}).click();await expect(page.locator('.gpc [role=alert]')).toContainText('Simulated storage failure');
await page.getByRole('button',{name:'Use photo',exact:true}).click();await expect(page.getByRole('heading',{name:'Capture a design detail?'})).toBeVisible();
await page.getByRole('button',{name:'Take close-up',exact:true}).click();
await page.getByLabel('Choose product photo',{exact:true}).setInputFiles({name:'detail.png',mimeType:'image/png',buffer:image});
await expect(page.getByText('For fine motifs, move closer',{exact:false})).toBeVisible();
await page.screenshot({path:'/private/tmp/smart-capture-detail-review.png'});
await page.getByRole('button',{name:'Use anyway',exact:true}).click();await expect(page.getByTestId('retained-photo')).toHaveCount(2);
const main=await page.getByTestId('main-photo').textContent();
const inspect=()=>page.evaluate(async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('threadflo-purchase-photos-v1',1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});const rows=await new Promise((r,j)=>{const q=db.transaction('photos').objectStore('photos').getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});return Promise.all(rows.map(async r=>({id:r.id,role:r.productPhoto.role,purpose:r.productPhoto.capturePurpose,line:r.lineId,makeMain:r.productPhoto.makeMain,replace:r.productPhoto.replaceId,bytes:Array.from(new Uint8Array(await r.file.arrayBuffer()))})));});
const rows=await inspect();if(rows.length!==2||rows[0].line!==rows[1].line)throw Error('Wrong photo identity');
for(const r of rows)if(crypto.createHash('sha256').update(Buffer.from(r.bytes)).digest('hex')!==sha)throw Error('Original bytes changed');
if(!rows.some(r=>r.id===main&&r.purpose==='overview'))throw Error('Detail overwrote main');
if(rows.find(r=>r.purpose==='design_detail').makeMain)throw Error('Detail made main');
await page.reload();await expect(page.getByTestId('retained-photo')).toHaveCount(2);await expect(page.getByTestId('main-photo')).toHaveText(main);
await page.evaluate(()=>window.__fake=true);await page.getByRole('button',{name:'Open Smart Capture'}).click();
await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Take photo',exact:true}).click();
await expect(page.getByRole('button',{name:'Use photo',exact:true})).toBeVisible();
await expect(page.getByText('1600 × 1200 native pixels',{exact:false})).toBeVisible();
if(await page.evaluate(()=>window.__stops)<1)throw Error('Stream not stopped for review');
await page.getByRole('button',{name:'Retake',exact:true}).click();await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeEnabled();
const stopsBefore=await page.evaluate(()=>window.__stops);
await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
await expect.poll(()=>page.evaluate(()=>window.__stops)).toBeGreaterThan(stopsBefore);
await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
await expect(page.getByRole('button',{name:'Take photo',exact:true})).toBeEnabled();
await page.getByRole('button',{name:'Close',exact:true}).click();if(await page.evaluate(()=>window.__stops)<2)throw Error('Stream not stopped on close');
await page.goto(base+'/more/smart-capture-test?purchase=1');
await page.getByRole('button',{name:'Add photo for QA textile one',exact:true}).click();
await page.getByLabel('Item photo file',{exact:true}).setInputFiles({name:'purchase-overview.png',mimeType:'image/png',buffer:image});
const unconfirmed=JSON.parse(await page.getByTestId('purchase-identities').textContent());if(unconfirmed[0].photoUploadId)throw Error('Retail photo retained before explicit review');
await page.getByRole('button',{name:'Add detail / another angle',exact:true}).click();
await expect(page.getByRole('button',{name:'Choose from gallery',exact:true})).toBeEnabled();
await page.getByLabel('Item photo file',{exact:true}).setInputFiles({name:'purchase-detail.png',mimeType:'image/png',buffer:image});
await page.getByRole('button',{name:'Use photo',exact:true}).click();
const identities=JSON.parse(await page.getByTestId('purchase-identities').textContent());
const purchaseRows=(await inspect()).filter(r=>r.line==='qa-line-1');
if(purchaseRows.length!==2||purchaseRows.find(r=>r.id===identities[0].photoUploadId)?.purpose!=='overview')throw Error('Purchase overview overwritten');
await page.getByRole('button',{name:'Add photo for QA textile two',exact:true}).click();
await expect(page.getByRole('button',{name:'Choose from gallery',exact:true})).toBeEnabled();
await page.getByLabel('Item photo file',{exact:true}).setInputFiles({name:'purchase-two.png',mimeType:'image/png',buffer:image});
await page.getByRole('button',{name:/^Use (photo|anyway)$/}).click().catch(async e=>{console.error('PURCHASE CAMERA',await page.locator('body').innerText());await page.screenshot({path:'/private/tmp/threadflo-retail-capture-failure.png'});throw e;});
await page.reload();await expect.poll(async()=>JSON.parse(await page.getByTestId('purchase-identities').textContent()).every(r=>r.photoUploadId)).toBe(true);
const restored=JSON.parse(await page.getByTestId('purchase-identities').textContent());
if(restored[0].photoUploadId!==identities[0].photoUploadId)throw Error('Purchase recovery selected detail');
const reopenedPhotos=(await inspect()).filter(row=>['qa-line-1','qa-line-2'].includes(row.line));
if(reopenedPhotos.length!==3||reopenedPhotos.some(row=>crypto.createHash('sha256').update(Buffer.from(row.bytes)).digest('hex')!==sha))throw Error('A retained Purchase photo changed on reopen');
const manualInvoice=page.getByLabel('Supplier invoice files',{exact:true});
if(await manualInvoice.count()){
 await expect(manualInvoice).toHaveAttribute('accept',/pdf/);
}else{
 const invoiceDetails=page.getByText('Invoice and delivery details',{exact:true});
 if(await invoiceDetails.count())await invoiceDetails.click();
 await page.getByRole('button',{name:'Invoice actions',exact:true}).click();
 await page.getByRole('button',{name:'Replace uploaded invoice',exact:true}).click();
 await expect(page.getByLabel('Invoice document file')).toHaveAttribute('accept',/pdf/);
}
if(await page.locator('.gpc').count())throw Error('Invoice routed through product camera');
// Purchase's own camera keeps the camera's whole picture, not a 640 x 480 one, for the item and for its close-up.
await page.goto(base+'/more/smart-capture-test?purchase=1');await page.evaluate(()=>window.__fake=true);
const before=(await inspect()).map(row=>row.id);
await page.getByRole('button',{name:'View photo for QA textile one',exact:true}).click();await page.getByRole('button',{name:'Retake',exact:true}).click();
await page.getByRole('button',{name:'Take photo',exact:true}).click();await page.getByRole('button',{name:'Add detail / another angle',exact:true}).click();
await page.getByRole('button',{name:'Take photo',exact:true}).click();await expect(page.getByRole('img',{name:'Item photo to check',exact:true})).toBeVisible();
if(await page.getByText('For fine motifs, move closer',{exact:false}).count())throw Error('The close-up is too small for its own check');
await page.getByRole('button',{name:'Use photo',exact:true}).click();await expect(page.getByRole('button',{name:'View photo for QA textile one',exact:true})).toBeVisible();
const taken=(await inspect()).filter(row=>!before.includes(row.id)),sizes=await page.evaluate(rows=>Promise.all(rows.map(async row=>{const image=await createImageBitmap(new Blob([new Uint8Array(row.bytes)]));return `${row.purpose} ${image.width}x${image.height}`;})),taken);
if(sizes.sort().join()!=='design_detail 1600x1200,overview 1600x1200')throw Error('Purchase camera kept '+sizes);
if(errors.length)throw Error(errors.join('\n'));
console.log(JSON.stringify({permissionFallback:true,decodeFailure:true,retake:true,storageRetry:true,originalHashes:true,detailSeparation:true,offlineRecovery:true,streamCleanup:true,purchaseRealComponent:true,purchaseLineRecovery:true,invoiceCaptureUnaffected:true,purchaseCameraSize:sizes,viewports:[320,390,768,1440],localBootstrapRefusals:localBootstrapRefusals.length,errors}));
await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
