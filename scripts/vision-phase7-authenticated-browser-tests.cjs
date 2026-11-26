/* Actual Auth cookies + Next + private Storage only. Browser plugin unavailable; Playwright fallback. No routes/mocks/adapters. */
const {chromium,expect}=require('@playwright/test');
const {createClient}=require('@supabase/supabase-js');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {readFileSync,writeFileSync,appendFileSync,mkdirSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const base=process.env.P15_BASE_URL||'http://localhost:3209';
assert.equal(process.env.POST_PHASE7_AUTH_ACCEPTANCE,'1');
assert.equal(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).href,'http://127.0.0.1:55561/');
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));assert.equal(new URL(base).protocol,'http:');
const rootEvidence=JSON.parse(readFileSync('docs/integration/evidence/authenticated-vision-acceptance.json','utf8'));
assert(rootEvidence.evidence?.some(row=>row.id==='ISO-1'&&row.result==='PASS'),'Real API/Storage acceptance must finish before browser writes');
const entity=process.env.P15_ENTITY,ref=process.env.P15_REF_E;
assert(entity&&ref,'Load the actual completed acceptance UI env file');
const output='/private/tmp/threadflo-authenticated-vision-browser';mkdirSync(output,{recursive:true});
const evidencePath='docs/integration/evidence/authenticated-vision-browser.json';
const evidence={at:new Date().toISOString(),commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),sourceSha256:createHash('sha256').update(readFileSync(__filename)).digest('hex'),base,operationalBackend:process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND,browserPlugin:'not available; Playwright fallback',noMocks:true,realAuthCookies:true,fixtureOnly:true,cameraHardware:'BLOCKED — no actual device',empiricalTesting:'NOT_RUN',sareeAccuracy:'NOT_EVALUATED',checks:[],screenshots:[],console:[],pageErrors:[]};
let browser;
async function session(email,password,viewport,options={}){
 const context=await browser.newContext({viewport,reducedMotion:'reduce'}),page=await context.newPage();
 page.on('pageerror',error=>evidence.pageErrors.push(error.message));
 page.on('console',message=>{if(['warning','error'].includes(message.type()))evidence.console.push({type:message.type(),message:message.text().slice(0,500)});});
 if(options.observe)options.observe(page);
 await page.goto(`${base}/login${options.destination?'?next='+encodeURIComponent(options.destination):''}`,{timeout:120000});
 await page.getByLabel('Email',{exact:true}).fill(email);await page.locator('input[type="password"]').fill(password);
 await page.getByRole('button',{name:'Log in',exact:true}).click();
 await page.waitForURL(url=>url.pathname!=='/login',{timeout:60000});
 const cookies=await context.cookies();
 assert(cookies.some(c=>c.name.startsWith('sb-')&&c.name.includes('auth-token')),'Real Supabase session cookie exists');
 assert(!cookies.some(c=>c.name==='satvaseekr_dev_auth'),'No development auth cookie');
 return {context,page};
}
async function healthy(page,heading){
 await expect(page.getByRole('heading',{name:heading,exact:true})).toBeVisible({timeout:60000});
 assert(await page.title());assert((await page.locator('main.gpc').innerText()).length>100);
 assert.equal(await page.locator('[data-nextjs-dialog-overlay]').count(),0,'No framework overlay');
}
async function shot(page,name){const path=`${output}/${name}.png`;await page.screenshot({path,fullPage:false,animations:'disabled'});evidence.screenshots.push(path);}
(async()=>{
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const manager=await session(process.env.P15_MANAGER_EMAIL,process.env.P15_MANAGER_PASSWORD,{width:1280,height:900});
  await manager.page.goto(`${base}/purchase/motif-identities?entity=${entity}`,{timeout:120000});
  await healthy(manager.page,'Link reviewed crops to a motif drawing');
  await manager.page.getByRole('button',{name:'F motif',exact:true}).click();
  const crop=manager.page.getByRole('img',{name:'Selected crop',exact:true});await expect(crop).toBeVisible();
  await expect.poll(()=>crop.evaluate(image=>image.naturalWidth),{timeout:30000}).toBeGreaterThan(0);
  await shot(manager.page,'catalogue-desktop');
  await manager.page.setViewportSize({width:390,height:844});
  await manager.page.getByRole('button',{name:'Leave unassigned',exact:true}).click();
  await expect(manager.page.getByRole('status').filter({hasText:'Left unassigned. Nothing was recorded.'})).toBeVisible();
  await shot(manager.page,'catalogue-mobile');
  evidence.checks.push({id:'BROWSER-1',result:'PASS',flow:'Real manager login → catalogue → select F crop/private image → leave unassigned',desktop:[1280,900],mobile:[390,844]});
  await manager.context.close();

  const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const email=`phase7-browser-${randomUUID().slice(0,8)}@example.com`,password=randomBytes(18).toString('base64url');
  const created=await admin.auth.admin.createUser({email,password,email_confirm:true});if(created.error)throw Error(created.error.message);
  const freshId=created.data.user.id;
  const profile=await admin.from('user_profiles').insert({user_id:freshId,business_id:rootEvidence.business.A,role:'manager',full_name:'Phase7 fresh browser reviewer'});if(profile.error)throw Error(profile.error.message);
  appendFileSync('.env.phase7-auth-ui.local',`P7_BROWSER_REVIEWER_EMAIL=${email}\nP7_BROWSER_REVIEWER_PASSWORD=${password}\n`);
  const requests=[],responses=[],pending=[],violations=[],payloadFailures=[],safePayloads=[];let predecision=true;
  evidence.blindPredecision={freshAuthUser:freshId,requests,responses,violations,payloadFailures,safePayloads,focusExercised:false,decisionSaved:false};
  const strictKeys=(value,keys,label)=>{if(!value||typeof value!=='object'||JSON.stringify(Object.keys(value).sort())!==JSON.stringify([...keys].sort()))payloadFailures.push(label);};
  const observe=page=>{
   page.on('request',request=>{const u=new URL(request.url());if(!predecision||u.origin!==new URL(base).origin||!u.pathname.startsWith('/api/'))return;
    requests.push({method:request.method(),path:u.pathname,query:u.search});
    if(u.pathname==='/api/operational/query'||u.pathname==='/api/demo/seed'||u.pathname.startsWith('/api/vision/')&&u.pathname!=='/api/vision/motif-identities/reviews'||u.pathname==='/api/vision/motif-identities/reviews'&&request.method()==='GET'&&u.searchParams.has('reference'))violations.push({method:request.method(),path:u.pathname,query:u.search});
   });
   page.on('response',response=>{const u=new URL(response.url());if(!predecision||u.origin!==new URL(base).origin||!u.pathname.startsWith('/api/'))return;
    responses.push({path:u.pathname,status:response.status()});
    if(response.status()!==200||!['/api/workspace/bootstrap','/api/vision/motif-identities/reviews'].includes(u.pathname))return;
    pending.push((async()=>{const value=await response.json();
     if(u.pathname==='/api/workspace/bootstrap'){strictKeys(value,['user','business','entities','locations','activeEntityId'],'workspace bootstrap exceeded scope allowlist');safePayloads.push({path:u.pathname,keys:Object.keys(value).sort()});}
     else if(response.request().method()==='GET'){if(!Array.isArray(value))payloadFailures.push('blind roster is not an array');else for(const row of value)strictKeys(row,['referenceId','revision'],'blind roster exceeded allowlist');safePayloads.push({path:u.pathname,kind:'roster',count:Array.isArray(value)?value.length:null});}
     else if(response.request().postDataJSON()?.action==='begin'){strictKeys(value.saved,['sessionId','referenceId','revision','assetId','geometry','startedAt','priorExposure'],'blind begin exceeded allowlist');safePayloads.push({path:u.pathname,kind:'begin',keys:Object.keys(value.saved||{}).sort()});}
    })().catch(error=>payloadFailures.push(error.message)));
   });
  };
  const blind=await session(email,password,{width:1280,height:900},{destination:`/purchase/motif-identities/blind?entity=${entity}`,observe});
  await healthy(blind.page,'Blinded human review');
  await blind.page.getByLabel('Reviewed crop',{exact:true}).selectOption(ref);
  const opened=blind.page.waitForResponse(r=>r.url().includes('/api/vision/motif-identities/reviews')&&r.request().method()==='POST');
  await blind.page.getByRole('button',{name:'Begin blinded review',exact:true}).click();
  const payload=await (await opened).json();assert.equal(payload.saved.priorExposure,false,'New real reviewer has no prior exposure');
  await expect(blind.page.getByRole('group',{name:'Your judgment'})).toBeVisible();
  const source=blind.page.getByRole('img',{name:'Photograph and selected motif region',exact:true});
  await expect.poll(()=>source.evaluate(image=>image.naturalWidth),{timeout:30000}).toBeGreaterThan(0);
  const content=await blind.page.locator('main.gpc').innerText();assert(!content.includes('P1-5 peacock'));assert(!content.includes('uncalibrated_ranking'));
  await shot(blind.page,'blind-desktop');
  await blind.page.evaluate(()=>window.dispatchEvent(new Event('focus')));evidence.blindPredecision.focusExercised=true;
  await blind.page.setViewportSize({width:390,height:844});
  await blind.page.getByLabel('Decision',{exact:true}).selectOption('uncertain');
  assert.equal(await blind.page.getByLabel('Identity name from your own judgment',{exact:true}).count(),0);
  await blind.page.getByLabel('Describe the motif and your reasoning',{exact:true}).fill('Scripted browser fixture judgment: uncertain identity; no model suggestions or prior labels consulted.');
  await blind.page.waitForLoadState('networkidle',{timeout:30000});await Promise.all(pending);
  assert.deepEqual(violations,[],'Predecision blind login/focus/mobile must not request operational snapshots, demo seed, ordinary Vision or review history');
  assert.deepEqual(payloadFailures,[],'Predecision workspace scope and blinded payloads must match exact allowlists');
  assert(safePayloads.some(row=>row.kind==='roster'),'Actual blinded roster GET observed');
  const saved=blind.page.waitForResponse(r=>r.url().includes('/api/vision/motif-identities/reviews')&&r.request().method()==='POST');
  await blind.page.getByRole('button',{name:'Save human judgment',exact:true}).click();
  const decision=await (await saved).json();predecision=false;evidence.blindPredecision.decisionSaved=true;assert.equal(decision.saved.label_independence,'independent');assert.equal(decision.saved.reviewer_id,freshId);
  assert.deepEqual(violations,[],'No forbidden request before the judgment committed');
  await expect(blind.page.getByRole('status')).toContainText('Judgment saved. Review independence: independent.');
  await expect(blind.page.getByRole('button',{name:'Save human judgment',exact:true})).toBeDisabled();
  const overflow=await blind.page.locator('main.gpc').evaluate(el=>el.scrollWidth>el.clientWidth+1);assert.equal(overflow,false);
  await shot(blind.page,'blind-saved-mobile');
  evidence.checks.push({id:'BROWSER-2',result:'PASS',freshAuthUser:freshId,reference:ref,decision:decision.saved.id,flow:'Fresh real Auth login → actual blinded roster GET → begin/current private photo → uncertain judgment saved independent',requests,responses,mobileOverflow:false,scriptedEngineeringJudgment:true});
  await blind.context.close();

  const sales=await session(process.env.P15_SALES_EMAIL,process.env.P15_SALES_PASSWORD,{width:390,height:844});
  const denied=await sales.context.request.get(`${base}/api/vision/motif-identities/reviews?entity=${entity}`);assert.equal(denied.status(),403);
  evidence.checks.push({id:'BROWSER-3',result:'PASS',flow:'Real sales login/cookie → blinded roster API',status:denied.status()});
  await sales.context.close();
  assert.deepEqual(evidence.pageErrors,[],'No page runtime errors');
  evidence.result='PASS';
 }catch(error){evidence.result='FAIL';evidence.failure=String(error.message||error).slice(0,1800);process.exitCode=1;}
 finally{if(browser)await browser.close();writeFileSync(evidencePath,JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify({result:evidence.result,checks:evidence.checks.map(c=>c.id),failure:evidence.failure,evidence:evidencePath}));}
})();
