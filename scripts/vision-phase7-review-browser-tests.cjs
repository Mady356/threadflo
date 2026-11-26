/* Explicit engineering UI fixtures only. Browser plugin is not available; Playwright fallback.
 * This tests rendered blindness/interaction and responsive layout, not real Auth, camera, SQL or empirical accuracy. */
const { chromium,expect }=require('@playwright/test');
const assert=require('node:assert/strict');
const {mkdirSync,writeFileSync}=require('node:fs');
const {initialStore}=require('./fixtures/design-fidelity.cjs');
const base=process.env.PHASE7_UI_BASE||'http://localhost:3207';
assert(['127.0.0.1','localhost'].includes(new URL(base).hostname));
const output='/private/tmp/threadflo-phase7-review-qa';mkdirSync(output,{recursive:true});
const entity='70000000-0000-4000-8000-000000000004',reference='70000000-0000-4000-8000-000000000100',asset='70000000-0000-4000-8000-000000000102',session='70000000-0000-4000-8000-000000009999',actor='70000000-0000-4000-8000-000000000011',business='70000000-0000-4000-8000-000000000001';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 try{
  const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
  await context.addCookies([{name:'satvaseekr_dev_auth',value:'1',url:base}]);
  const store=structuredClone(initialStore);store.activeEntityId=entity;store.activeUserId=actor;store.businessGroup={id:'demo-phase7',name:'Engineering fixture',is_demo:true};store.companyEntities=[{id:entity,name:'Fixture review branch'}];store.users=[{id:actor,name:'Fixture blind reviewer',role:'manager'}];
  await context.addInitScript(({actor,business,store})=>{localStorage.setItem('satvaseekr-dev-auth-user',JSON.stringify({id:actor,businessId:business,name:'Fixture blind reviewer',email:'blind-fixture@example.invalid',role:'manager',source:'development'}));localStorage.setItem('satvaseekr_os_local_data_v1',JSON.stringify(store));},{actor,business,store});
  const page=await context.newPage(),requests=[],errors=[],warnings=[];let saved=false,adjudicated=false;
  page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(['error','warning'].includes(message.type()))warnings.push(message.text());});
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==new URL(base).origin)return route.abort();
   if(url.pathname==='/api/vision/motif-identities/reviews'){
    requests.push({method:request.method(),url:url.pathname+url.search,body:request.method()==='POST'?request.postDataJSON():null});
    if(request.method()==='GET'){
     if(url.searchParams.get('reference'))return route.fulfill({json:{provenanceSchema:'threadflo.independent-review.v1',labelIndependence:'independent',acceptedSuggestion:false,eligible:adjudicated,decision:'identity',identityId:'fixture-identity',decisionIds:['fixture-a','fixture-b'],disagreement:true,adjudicationId:adjudicated?'fixture-adjudication':null,reason:adjudicated?null:'review_disagreement',decisions:[{id:'fixture-a',reviewer_id:'reviewer-one',decision:'identity',human_description:'Fixture lotus judgment',identity_id:'fixture-identity',identity_revision:3,model_suggestions_visible:false,prior_label_visible:false,label_independence:'independent',created_at:'2026-11-23T12:00:00Z'},{id:'fixture-b',reviewer_id:'reviewer-two',decision:'novel',human_description:'Fixture novel judgment',identity_id:null,identity_revision:null,model_suggestions_visible:false,prior_label_visible:false,label_independence:'independent',created_at:'2026-11-23T12:01:00Z'}]}});
     return route.fulfill({json:[{referenceId:reference,revision:1}]});
    }
    const body=request.postDataJSON();
    if(body.action==='begin')return route.fulfill({json:{saved:{sessionId:session,referenceId:reference,revision:1,assetId:asset,geometry:{kind:'rectangle',x:0.1,y:0.1,width:0.2,height:0.2},startedAt:'2026-11-23T12:00:00Z',priorExposure:false}}});
    if(body.action==='adjudicate'){assert.deepEqual(body.decisionIds,['fixture-a','fixture-b']);assert.equal(body.selectedDecisionId,'fixture-a');assert.equal(body.rationale,'Different human resolves the fixture disagreement.');adjudicated=true;return route.fulfill({json:{saved:{id:'fixture-adjudication'}}});}
    assert.equal(body.action,'decide');assert.equal(body.decision,'uncertain');assert.equal(body.description,'Engineering fixture: blurred motif; cannot identify confidently.');
    assert.equal(body.independent,undefined);assert.equal(body.modelSuggestionsVisible,undefined);
    saved=true;return route.fulfill({json:{saved:{id:'fixture-decision',label_independence:'independent'}}});
   }
   if(url.pathname==='/api/vision/motif-identities')return route.fulfill({json:{identities:[],associations:[],references:[{id:reference,asset_id:asset,session_id:session,observation_id:'fixture-region',revision:1,geometry:{kind:'rectangle',x:0.1,y:0.1,width:0.2,height:0.2},description:'Fixture reviewed crop',removed:false,eligible:true}],aliases:[],relations:[],events:[]}});
   // Explicit source-image fixture, not a camera/photo processing claim.
   if(url.pathname==='/api/capture/assets/'+asset || url.pathname.includes(asset))return route.fulfill({path:'fixtures/visual-decomposition/kurta_front.png',contentType:'image/png'});
   if(url.pathname==='/api/workspace/bootstrap')return route.fulfill({json:{user:{id:actor,role:'manager'},business:store.businessGroup,entities:store.companyEntities,locations:[],activeEntityId:entity}});
   if(url.pathname==='/api/item-naming')return route.fulfill({json:{rule:{version:2,fields:['design'],separator:'-',supplierLabels:{},productLabels:{},colourLabels:{}},revision:0,editable:false}});
   if(url.pathname.startsWith('/api/'))return route.fulfill({json:{items:[],profiles:[],configured:false}});
   return route.continue();
  });
  await page.goto(`${base}/purchase/motif-identities/blind?entity=${entity}`,{timeout:120000});
  await expect(page.getByRole('heading',{name:'Blinded human review',exact:true})).toBeVisible({timeout:60000});
  assert.match(page.url(),/motif-identities\/blind/);assert(await page.title());
  await page.screenshot({path:output+'/initial-debug.png',fullPage:false});
  await page.getByLabel('Reviewed crop',{exact:true}).selectOption(reference);
  await page.getByRole('button',{name:'Begin blinded review',exact:true}).click();
  await expect(page.getByRole('group',{name:'Your judgment'})).toBeVisible();
  const text=await page.locator('main.gpc.mid').innerText();
  assert(!text.includes('Fixture lotus'));assert(!text.includes('cosine'));assert(!text.includes('similarity candidates'));
  assert.equal(requests.some(row=>row.url.includes('suggestFor')||row.url.includes('reference=')),false);
  assert.equal(await page.locator('[data-nextjs-dialog-overlay]').count(),0);
  await page.screenshot({path:output+'/blind-desktop.png',fullPage:false,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  await page.getByLabel('Decision',{exact:true}).selectOption('uncertain');
  await page.getByLabel('Describe the motif and your reasoning',{exact:true}).fill('Engineering fixture: blurred motif; cannot identify confidently.');
  assert.equal(await page.getByLabel('Identity name from your own judgment',{exact:true}).count(),0);
  await page.screenshot({path:output+'/blind-mobile.png',fullPage:false,animations:'disabled'});
  await page.getByRole('button',{name:'Save human judgment',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('Judgment saved. Review independence: independent.');
  assert(saved);await expect(page.getByRole('button',{name:'Save human judgment',exact:true})).toBeDisabled();
  await page.screenshot({path:output+'/blind-saved-mobile.png',fullPage:false,animations:'disabled'});
  await page.goto(`${base}/purchase/motif-identities?entity=${entity}`,{timeout:120000});
  await page.getByRole('button',{name:'Fixture reviewed crop',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Independent review evidence',exact:true})).toBeVisible();
  await expect(page.locator('main.gpc.mid').getByRole('alert')).toContainText('Reviewer disagreement');
  await page.getByRole('radio').first().check();
  await page.getByLabel('Adjudication rationale',{exact:true}).fill('Different human resolves the fixture disagreement.');
  await page.screenshot({path:output+'/disagreement-mobile.png',fullPage:false,animations:'disabled'});
  await page.getByRole('button',{name:'Record human adjudication',exact:true}).click();
  await expect(page.getByText('Label eligibility: eligible independent evidence.',{exact:true})).toBeVisible();assert(adjudicated);
  await page.screenshot({path:output+'/adjudicated-mobile.png',fullPage:false,animations:'disabled'});
  const overflow=await page.locator('main.gpc.mid').evaluate(el=>el.scrollWidth>el.clientWidth+1);assert.equal(overflow,false);
  assert.deepEqual(errors,[]);assert.deepEqual(warnings.filter(message=>!message.includes('Download the React DevTools')),[]);
  writeFileSync(output+'/evidence.json',JSON.stringify({result:'PASS',evidenceClass:'engineering-fixture',browser:'Playwright; Browser plugin not available',auth:'Development cookie/local-store fixture, not signed-in Supabase acceptance',viewports:['1280x900','390x844'],checks:['Blind-only endpoint usage','No predecision identity/model suggestions in payload or view','Uncertain decision and human description recorded without caller independence flag','Successful save disables duplicate decision editing','Reviewer disagreement visible; explicit human adjudication roster and rationale saved','No horizontal overflow/framework overlay/page errors'],requests},null,2));
  console.log('PASS blinded review rendered fixtures on desktop/mobile: isolated source payload -> uncertain human judgment -> saved immutable form. No identity/model suggestion calls. Real Auth/camera/empirical NOT RUN.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
