import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {enqueueGarment,claimCapture,claimGarment,garmentRPC,publishGarment,localGarmentDB,queueBusinessId,getGarmentJob,closeGarmentDB} from '../lib/server/garment-queue';
import {executeInvoice} from '../lib/server/invoice-worker';
import {runOwnedGarment} from '../lib/server/garment-worker';
import {invoiceFixture} from './fixtures/invoice';
import {assertRecovery} from './recovery-conformance';
import {documentExtractionService} from '../lib/server/vision-provider';
import {mergeTransport} from '../lib/smart-capture/invoice-review';
const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const fullSchema = process.argv.includes('--full-schema');

async function fixture(businessName = `invoice-${randomUUID()}`) {
 const db = localGarmentDB();
 assert.ok(db, 'Explicit isolated local DB required');
 const business = queueBusinessId(businessName);
 const [user, asset, capture, key, pageId] = Array.from({ length: 5 }, () => randomUUID());
 const manifest = [{ id:asset, pageId, version:1, sha256:'test-sha', scan:null }];
 const metadata = { original:{ sha256:'test-sha' }, derivatives:[] };

 if (fullSchema) {
  await db.query('insert into businesses(id,name) values($1,$2)', [business,businessName]);
  await db.query('insert into auth.users(id,email) values($1,$2)', [user,`${user}@synthetic.test`]);
  await db.query('insert into business_groups(id,name) values($1,$2)', [business,businessName]);
  await db.query('insert into company_entities(id,name,business_group_id) values($1,$2,$1)', [business,businessName]);
  await db.query(
   `insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,page_id,capture_method,original_path,expected_size,expected_mime,status,metadata)
    values($1,$2,$3,$2,'invoice','draft',$4,$5,'camera_still',$6,100,'application/pdf','stored',$7)`,
   [asset,business,user,key,pageId,`fixture/${asset}`,metadata],
  );
 } else {
  await db.query('insert into businesses(id) values($1) on conflict do nothing', [business]);
  await db.query(
   "insert into capture_assets(id,business_id,status,version,metadata,capture_method) values($1,$2,'stored',1,$3,'camera_still')",
   [asset,business,metadata],
  );
 }

 await garmentRPC('set_capture_selection',{p_business:business,p_user:user,p_target:key,p_revision:0,p_manifest:manifest});
 const runFields = [capture,business,user,[asset],JSON.stringify(manifest),key];
 if (fullSchema) {
  await db.query(
   `insert into capture_runs(id,business_id,user_id,entity_id,mode,asset_ids,asset_manifest,selection_key,selection_revision,reread_scope,input_key)
    values($1,$2,$3,$2,'invoice',$4,$5,$6,1,'all',$6)`,
   runFields,
  );
 } else {
  await db.query(
   `insert into capture_runs(id,business_id,user_id,mode,asset_ids,asset_manifest,selection_key,selection_revision,reread_scope)
    values($1,$2,$3,'invoice',$4,$5,$6,1,'all')`,
   runFields,
  );
 }
 const job = await enqueueGarment({
  businessId:businessName, captureRunId:capture, key:randomUUID(), payload:{kind:'invoice',businessId:businessName,userId:user,manifest,scope:'all'},
 });
 return {job,business,businessName,user,key,manifest,asset,capture};
}
async function main(){
 const first=await fixture();assert.equal(await claimGarment('wrong-kind',60,first.job.id),null);
 const children=[0,1].map(()=>spawn(process.execPath,['--import','tsx','scripts/invoice-worker-child.ts',first.job.id],{env:process.env,stdio:['ignore','pipe','inherit']}));
 const results=children.map(p=>new Promise<string>((resolve,reject)=>{let out='';p.stdout.on('data',b=>out+=b);p.on('exit',c=>c===0?resolve(out):reject(Error(`child ${c}`)));}));
 // Synchronize on the database claim, not a guessed process-startup delay.
 const started=Date.now();while((await getGarmentJob(first.job.id))!.status==='queued'){assert(Date.now()-started<30000,'Child worker did not claim');await pause(50);}
 await pause(2100);for(let i=0;i<5;i++){assert.equal(await claimCapture('observer','invoice',2,first.job.id),null);assert.equal((await getGarmentJob(first.job.id))!.attempts,1);await pause(200);}
 const outputs=await Promise.all(results);
 const claimedWorkers=outputs.filter(s=>s.includes('"claimed":true')).length;
 assert.equal(claimedWorkers,1);
 assertRecovery('duplicate_delivery',claimedWorkers===1?'fenced':null,claimedWorkers-1);
 assert.equal((await getGarmentJob(first.job.id))!.status,'needs_review');
 const persisted=(await localGarmentDB()!.query('select result from capture_runs where id=$1',[first.capture])).rows[0].result;assert.equal(persisted.total,invoiceFixture.totals.grand_total);assert.equal(persisted.line_items.length,1);
 console.log('PASS independent invoice workers, heartbeat, read-only observation, persisted result after request process is absent');
 const checkpoint=await fixture(),claim=await claimCapture('checkpoint','invoice',60,checkpoint.job.id);assert.ok(claim);let calls=0,fail=true;
 await runOwnedGarment(claim,ctx=>executeInvoice(claim,{...ctx,publish:async(op,v)=>{if(op.endsWith(':validating')&&fail){fail=false;throw Error('test mapping interruption');}await ctx.publish(op,v);}},async()=>[],async()=>{calls++;return structuredClone(invoiceFixture);}));
 assert.ok((await getGarmentJob(claim.id))!.output.invoice);await garmentRPC('retry_garment_job',{p_business:checkpoint.business,p_id:claim.id});await pause(2100);
 const retried=await claimCapture('checkpoint-retry','invoice',60,claim.id);assert.ok(retried);await runOwnedGarment(retried,ctx=>executeInvoice(retried,ctx,async()=>{throw Error('sources not needed for compatible extraction checkpoint');},async()=>{calls++;throw Error('must not repeat');}));assert.equal(calls,1);assert.equal((await getGarmentJob(claim.id))!.status,'needs_review');
 console.log('PASS extraction checkpoint reused after mapping failure, no duplicate provider call or lines');
 assertRecovery('partial_execution',(await getGarmentJob(claim.id))!.status==='needs_review'?'recovered':null,calls-1);

 const expired = await fixture();
 const expiredClaim = await claimCapture('expired-owner','invoice',60,expired.job.id);
 assert.ok(expiredClaim);
 const extracted = structuredClone(invoiceFixture);
 assert.equal(await publishGarment(expiredClaim,'fixture-extraction-saved',{output:{invoice:extracted,source:'images'}}),true);
 const db = localGarmentDB()!;
 await db.query("update visual_pipeline_runs set lease_until=clock_timestamp()-interval '1 second' where id=$1",[expiredClaim.id]);
 assert.equal(await claimCapture('expiry-observer','invoice',60,expiredClaim.id),null);
 const deferred = await getGarmentJob(expiredClaim.id);
 assert.equal(deferred?.status,'queued');
 assert.equal(deferred.error,'worker_interrupted');
 assert.equal(deferred.attempts,1);
 assert.deepEqual(deferred.output.invoice,extracted);
 assert.equal(await claimCapture('before-backoff','invoice',60,expiredClaim.id),null);

 await db.query("update visual_pipeline_runs set next_attempt_at=clock_timestamp()-interval '1 second' where id=$1",[expiredClaim.id]);
 const newOwner = await claimCapture('replacement-owner','invoice',60,expiredClaim.id);
 assert.ok(newOwner);
 assert.equal(newOwner.attempts,2);
 assert.notEqual(newOwner.claim_token,expiredClaim.claim_token);
 const accepted = await publishGarment(expiredClaim,'late-owner-publish',{status:'needs_review',output:{result:{total:1}}});
 assert.equal(accepted,false);
 assert.deepEqual((await getGarmentJob(newOwner.id))?.output.invoice,extracted);
 assertRecovery('replaced_claim',accepted?null:'fenced',Number(accepted));

 let extractions = 0;
 await runOwnedGarment(newOwner,ctx=>executeInvoice(newOwner,ctx,async()=>{
  throw Error('replacement must reuse the checkpoint');
 },async()=>{
  extractions++;
  throw Error('replacement must not call the provider');
 }));
 const finished = await getGarmentJob(newOwner.id);
 const result = (await db.query('select result from capture_runs where id=$1',[expired.capture])).rows[0].result;
 assert.equal(finished?.status,'needs_review');
 assert.deepEqual(finished.attempt_history.filter(entry=>entry.event==='interrupted').map(entry=>entry.attempt),[1]);
 assert.equal(result.total,invoiceFixture.totals.grand_total);
 assert.equal(result.line_items.length,1);
 assertRecovery('expired_claim',finished.status==='needs_review'?'recovered':null,extractions);
 console.log('PASS expired invoice claim backs off, fences the former owner, and reuses the saved extraction without another provider call');

 const originalFetch = globalThis.fetch;
 const faults = [
  { name: 'missing configuration', key: '', code: 'missing_provider_configuration', response: null },
  { name: 'rejected credential', key: 'test-only', code: 'missing_provider_configuration', response: 401 },
  { name: 'outage', key: 'test-only', code: 'provider_failure', response: 503 },
  { name: 'timeout', key: 'test-only', code: 'provider_timeout', response: 'TimeoutError' },
  { name: 'bad extraction shape', key: 'test-only', code: 'validation_failed', response: 'invalid' },
 ] as const;
 for (const fault of faults) {
  const attempt = await fixture();
  const owned = await claimCapture('provider-fault', 'invoice', 60, attempt.job.id);
  assert(owned);
  const db = localGarmentDB()!;
  const assetBefore = (await db.query('select to_jsonb(a) as asset from capture_assets a where id=$1', [attempt.asset])).rows[0].asset;
  process.env.OPENAI_API_KEY = fault.key;
  let calls = 0;
  globalThis.fetch = async () => {
   calls++;
   if (fault.response === 'TimeoutError') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
   if (fault.response === 'invalid') return Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: '{}' }] }] });
   assert.equal(typeof fault.response, 'number');
   return new Response(null, { status: Number(fault.response) });
  };
  try {
   await runOwnedGarment(owned, ctx => executeInvoice(owned, ctx, async () => [
    { name: 'synthetic.pdf', mime: 'application/pdf', bytes: Buffer.from('synthetic invoice transport fixture') },
   ], documentExtractionService.extract));
  } finally {
   globalThis.fetch = originalFetch;
   delete process.env.OPENAI_API_KEY;
  }
  const failed = (await getGarmentJob(owned.id))!;
  assert.equal(failed.error, fault.code);
  assert.equal(failed.status, 'failed');
  assert.equal(calls, fault.key ? 1 : 0);
  assert.equal(failed.output?.result, undefined);
  assert.deepEqual((await db.query('select to_jsonb(a) as asset from capture_assets a where id=$1', [attempt.asset])).rows[0].asset, assetBefore);
  console.log(`PASS ${fault.name}: ${fault.code}; no review injected, source asset retained, ${calls} intercepted requests`);
 }
 const stale=await fixture(),old=await claimCapture('old','invoice',60,stale.job.id);assert.ok(old);await garmentRPC('set_capture_selection',{p_business:stale.business,p_user:stale.user,p_target:stale.key,p_revision:1,p_manifest:[]});assert.equal(await publishGarment(old,'late',{status:'needs_review',output:{result:{total:1}}}),false);assert.equal((await getGarmentJob(old.id))!.error,'sources_changed');
 const crop=await fixture(),cropClaim=await claimCapture('crop','invoice',60,crop.job.id);assert.ok(cropClaim);await localGarmentDB()!.query('update capture_assets set metadata=$2 where id=$1',[crop.asset,JSON.stringify({original:{sha256:'test-sha'},derivatives:[{purpose:'document_scan',derivative_id:'new-crop'}]})]);assert.equal(await publishGarment(cropClaim,'old-transform',{output:{result:{}}}),false);
 console.log('PASS retake/selection revision and transform changes reject late publication');
 const capacity = await fixture();
 const garmentJobs = [];
 for (const image of [randomUUID(),randomUUID()]) {
  if (fullSchema) {
   await localGarmentDB()!.query(
    "insert into visual_product_images(id,business_id,original_object_path,original_sha256,mime_type,width,height) values($1,$2,$3,$4,'image/jpeg',1,1)",
    [image,capacity.business,`fixture/${image}`,image],
   );
   garmentJobs.push(await garmentRPC<string>('enqueue_garment_job', {
    p_id:randomUUID(),p_business:capacity.business,p_image:image,p_capture:null,p_key:randomUUID(),p_input:{kind:'visual'},
   }));
  } else {
   const job = await enqueueGarment({businessId:capacity.businessName,imageId:image,key:randomUUID(),payload:{kind:'visual'}});
   garmentJobs.push(job.id);
  }
 }
 assert.ok(await claimGarment('garment-a',60,garmentJobs[0]));
 assert.ok(await claimGarment('garment-b',60,garmentJobs[1]));
 assert.ok(await claimCapture('invoice-lane','invoice',60,capacity.job.id));
 assert.equal((await localGarmentDB()!.query('select claim_capture_run($1,$2,0) as value',[capacity.business,capacity.capture])).rows[0].value,false);
 console.log('PASS invoice lane is not blocked by two garment jobs; legacy request executor cannot claim');
 assert.deepEqual(mergeTransport({lr_no:'USER-EDIT',vehicle:'A',party:'human'},{lr_no:'OLD',vehicle:'A'},{lr_no:'MODEL',vehicle:'B'}),{patch:{vehicle:'B'},conflicts:['lr_no']});
 const foreign=await fixture();await assert.rejects(enqueueGarment({businessId:'not-this-tenant',captureRunId:foreign.capture,key:randomUUID(),payload:{kind:'invoice'}}));
 await localGarmentDB()!.query('set role authenticated');await assert.rejects(localGarmentDB()!.query("select claim_capture_job('browser',60,null,'invoice')"));await localGarmentDB()!.query('reset role');
 console.log('PASS targeted re-read conflict protection and cross-tenant/browser job denial');await closeGarmentDB();
}
void main().catch(e=>{console.error(e);process.exitCode=1;void closeGarmentDB();});
