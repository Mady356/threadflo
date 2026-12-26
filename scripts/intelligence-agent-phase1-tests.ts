import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { branch, fixtureId, fixtureImages, foreignProduct, owner, product, profileId, reviewAt, secondBranch, seedPhase1, sourceAt } from "./intelligence-phase1-fixture";
import { creativePool, authorizeCreativeWorker } from "../lib/server/intelligence-creative";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";
import { readProductEvidence } from "../lib/server/intelligence-product";
import { chatDetails, send } from "../lib/server/intelligence-workspace";
import { CUSTOMER_REPLY_TASK, prepareCustomerReply, productEvidence } from "../lib/intelligence/product-evidence";
import { resolveProductKnowledge } from "../lib/passport/resolved";
import { artifactFor, changeProject, createProject, projectDetails, projectFor, workCreative } from "../lib/intelligence/creative/store";
import { creativeRecipe } from "../lib/intelligence/creative/recipe";
import { fixtureMediaProvider, mediaEstimate, provisionalOpenAIImages, reconcileMedia, runChargedMedia, type MediaProvider } from "../lib/intelligence/creative/media";
import { AGENT_ROLES } from "../lib/intelligence/agent-roles";
import { CAPABILITIES, capabilityFor } from "../lib/intelligence/capabilities";

// Ask is off by default; this suite asks questions on purpose.
process.env.INTELLIGENCE_ASK_ENABLED = "1";
async function main() {
  const pool = creativePool();
  const output = process.env.THREADFLO_CREATIVE_OUTPUT;
  assert.ok(output, "Set an explicit output directory");
  await mkdir(output,{recursive:true});
  await pool.query(await readFile("intelligence/sql/creative-phase-1.sql","utf8"));
  await pool.query(await readFile("intelligence/sql/creative-phase-2.sql","utf8"));
  const source = await seedPhase1(pool);
  const { bundle } = await readProductEvidence(owner,branch,product,profileId);
  assert.equal(bundle.profile?.revision,7);
  assert.equal(bundle.profile?.scope.variant_id,product);
  const green = bundle.fields.find(field=>field.reviewed?.id==="cap-green")!;
  assert.equal(green.reviewed!.recordedAt,sourceAt);
  assert.equal(green.reviewed!.reviewedAt,reviewAt);
  assert.notEqual(bundle.retrievedAt,reviewAt);
  assert.deepEqual(green.reviewed!.refs,[{id:"cap-note",kind:"staff_note"}]);
  assert.equal(bundle.coverage.stock,"unavailable");
  assert.equal(bundle.coverage.price,"unavailable");
  assert.equal(bundle.coverage.transactions,"unavailable");
  assert.doesNotMatch(JSON.stringify(bundle),/private source wording|private source note|satin/);
  assert.match(prepareCustomerReply(bundle).text!,/green/);
  assert.doesNotMatch(prepareCustomerReply(bundle).text!,/black|white|satin/);
  assert.match(prepareCustomerReply(bundle).missing.join(" "),/Conflicting/);
  const unresolved = structuredClone(source);
  unresolved.subject = { ...unresolved.subject, scope:"piece", lot_id:"fixture-lot", piece_id:"fixture-piece" };
  unresolved.components[0].region_slots.push({ region_id:"cap-front", kind:"front", label:"Front" });
  unresolved.observations[0].target = {component_id:"cap",region_id:"cap-front"};
  unresolved.review_events[0].target = unresolved.observations[0].target;
  unresolved.evidence.push({ evidence_id:"record-reference",kind:"record_field",record_type:"catalogue_record",
    record_id:"cap-source",record_version:"v3",field_path:"main_colour",raw_value:"private record value" });
  unresolved.observations[0].evidence_ids.push("unresolved-reference","record-reference");
  const partial = productEvidence({product:{id:product,title:"Cap",code:"C",category:"Caps",entity:branch},
    source:{id:profileId,profile:unresolved},knowledge:resolveProductKnowledge(unresolved),retrievedAt:"2026-12-06T22:00:00.000Z"});
  const scoped = partial.fields.find(field=>field.reviewed?.id==="cap-green")!;
  assert.deepEqual(partial.profile?.scope,unresolved.subject);
  assert.deepEqual(scoped.target,{component_id:"cap",region_id:"cap-front"});
  assert.ok(scoped.reviewed?.refs.some(ref=>ref.kind==="unresolved"));
  assert.deepEqual(scoped.reviewed?.refs.find(ref=>ref.id==="record-reference"),{id:"record-reference",kind:"record_field",recordId:"cap-source",revision:"v3"});
  assert.doesNotMatch(JSON.stringify(partial),/private record value/);
  assert.equal(capabilityFor("product.customer_reply"),null);
  assert.equal(AGENT_ROLES.length,6);
  for (const role of AGENT_ROLES) for (const id of role.capabilities) assert.ok(CAPABILITIES.some(capability=>capability.id===id));
  console.log("PASS exact evidence, review dates, conflicts, source privacy, unresolved references and six capability owners");

  await assert.rejects(readProductEvidence(owner,branch,foreignProduct),/another branch/);
  await assert.rejects(readProductEvidence({...owner,businessGroupId:fixtureId(60)},branch,product),/not found/);
  const thread = randomUUID(), run = randomUUID();
  await pool.query(`insert into intelligence_threads(id,business_id,user_id,entity_id,domain,title)
    values($1,$2,$3,$4,'business','Phase 1 product reply')`, [thread,owner.businessId,owner.userId,branch]);
  const body = { threadId:thread,runId:run,question:CUSTOMER_REPLY_TASK,productId:product,profileId };
  const result = await send(owner,body);
  assert.match(result.runs.at(-1)?.answer.text,/reviewed; basis/);
  assert.match(result.runs.at(-1)?.answer.customerReply.text,/green/);
  assert.equal(result.runs.at(-1)?.answer.productFacts.version,1);
  assert.equal((await send(owner,body)).runs.length,1);
  await assert.rejects(send(owner,{...body,question:"Another request"}),/Request identity changed/);
  const concurrentBody = {...body,runId:randomUUID()};
  await Promise.all([send(owner,concurrentBody),send(owner,concurrentBody)]);
  const replayed = (await chatDetails(owner,thread)).runs;
  assert.equal(replayed.filter(item=>item.id===concurrentBody.runId).length,1);
  assert.match(replayed.find(item=>item.id===concurrentBody.runId)?.answer.customerReply.text,/green/);
  await assert.rejects(chatDetails({...owner,userId:fixtureId(62)},thread),/not found|not available/i);
  const attachedOnly = randomUUID();
  await pool.query(`insert into intelligence_threads(id,business_id,user_id,entity_id,domain,title,context)
    values($1,$2,$3,$4,'business','Product attached without an answer',$5)`,
    [attachedOnly,owner.businessId,owner.userId,branch,{attachment:{kind:"product",id:product,profileId,label:"Field Cap (synthetic)"}}]);
  assert.equal((await chatDetails(owner,attachedOnly)).chat.context?.attachment?.id,product);
  await pool.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,'{\"view_product_ledger\":false}')",[owner.userId,branch]);
  try {
    assert.equal((await chatDetails(owner,thread)).runs.length,2);
    await pool.query("update entity_access set permissions='{\"view_product_passport\":false}' where user_id=$1 and company_entity_id=$2",[owner.userId,branch]);
    await assert.rejects(chatDetails(owner,thread),/passport access denied/);
    await assert.rejects(chatDetails(owner,attachedOnly),/passport access denied/);
  } finally { await pool.query("delete from entity_access where user_id=$1 and company_entity_id=$2",[owner.userId,branch]); }
  console.log("PASS real Ask persistence, replay, cross-actor/tenant/branch denial and fresh passport history checks");

  const paths = await fixtureImages(join(output,"inputs"));
  const files = await Promise.all(paths.map(async (path,i)=>({name:path.split("/").at(-1)!,kind:i===2 ? "logo" as const : "photo" as const,bytes:await readFile(path)})));
  const scope = {userId:owner.userId,businessId:owner.businessId,branch};
  const project = randomUUID();
  const recipe = creativeRecipe({title:"Field Cap",caption:"A study in green",use:"Fixture product introduction",preset:"portrait",seconds:6, audienceHypothesis:"Outdoor styling is a creative hypothesis."});
  await createProject(pool,scope,project,bundle,recipe,files,true);
  await createProject(pool,scope,project,bundle,recipe,files,true);
  await assert.rejects(createProject(pool,scope,project,bundle,{...recipe,title:"Different"},files,true),/changed/);
  await assert.rejects(projectFor(pool,{...scope,businessId:fixtureId(62)},project),/not found/);
  await assert.rejects(changeProject(pool,scope,project,{action:"export",revision:1}),/Approve/);
  // Simulate a stopped worker after obtaining its lease. An ordinary later worker can resume.
  await pool.query(`update intelligence_creative.tasks set status='running',lease=$2,lease_until=now()-interval '1 minute',attempts=1 where project=$1`,[project,randomUUID()]);
  await workCreative(pool,authorizeCreativeWorker);
  await changeProject(pool,scope,project,{action:"reject",revision:1,note:"Use a shorter headline."});
  await changeProject(pool,scope,project,{action:"revise",revision:1,title:"Field Cap",caption:"Green, from two angles"});
  await workCreative(pool,authorizeCreativeWorker);
  await changeProject(pool,scope,project,{action:"approve",revision:2,note:"Fixture review passed."});
  await changeProject(pool,scope,project,{action:"export",revision:2});
  await changeProject(pool,scope,project,{action:"export",revision:2});
  await workCreative(pool,authorizeCreativeWorker);
  const after = await projectDetails(pool,scope,project);
  assert.deepEqual(after.tasks.map(task=>[task.kind,task.status,task.review]),[["candidate","completed","rejected"],["candidate","completed","approved"],["export","completed",null]]);
  assert.equal(after.tasks[0].attempts,2);
  assert.equal((await workCreative(pool,authorizeCreativeWorker)),null);
  assert.equal(after.artifacts.filter(artifact=>artifact.kind==="candidate").length,2);
  for (const kind of ["image","video"]) {
    const file = await artifactFor(pool,project,after.artifacts.find(artifact=>artifact.kind===kind)!.id);
    assert.equal(file.lineage.fixture,true);
    assert.equal(file.lineage.origin,"composed");
    assert.equal((file.lineage.sources as unknown[]).length,3);
    assert.ok(file.lineage.approvedCandidate);
    if (kind==="image") assert.deepEqual([(await sharp(file.bytes).metadata()).width,(await sharp(file.bytes).metadata()).height],[720,900]);
    else assert.deepEqual(file.lineage.technical,{width:720,height:900,duration:6,fps:24,codec:"h264"});
    await writeFile(join(output,kind==="image"?"field-cap-fixture.png":"field-cap-fixture.mp4"),file.bytes);
  }
  const square = randomUUID();
  await createProject(pool,scope,square,bundle,{...recipe,preset:"square",seconds:4},files.slice(0,1),true);
  await workCreative(pool,authorizeCreativeWorker);
  await changeProject(pool,scope,square,{action:"approve",revision:1});
  await changeProject(pool,scope,square,{action:"export",revision:1});
  await workCreative(pool,authorizeCreativeWorker);
  const squareVideo = (await projectDetails(pool,scope,square)).artifacts.find(artifact=>artifact.kind==="video");
  assert.deepEqual(squareVideo?.lineage.technical,{width:720,height:720,duration:4,fps:24,codec:"h264"});
  const failed = randomUUID();
  await createProject(pool,scope,failed,bundle,recipe,files,true);
  await workCreative(pool,async () => { throw Error("Authorization was revoked."); });
  assert.equal((await projectDetails(pool,scope,failed)).tasks[0].status,"failed");
  await changeProject(pool,scope,failed,{action:"retry",revision:1,kind:"candidate"});
  await changeProject(pool,scope,failed,{action:"cancel",revision:1,kind:"candidate"});
  assert.equal((await projectDetails(pool,scope,failed)).tasks[0].status,"cancelled");
  console.log("PASS real PNG and decoded H.264 MP4, persistent revision, approval, rejection, replay, lease recovery, failure and cancellation");

  const business = randomUUID(), model = "gpt-image-2.5-flare", providerId = "openai-images";
  const price = { version:"fixture-price-v1",date:"2026-12-06",source:"Synthetic test allowance",provider:providerId,model,maxMinor:70 };
  await assert.rejects(mediaEstimate(pool,business,providerId,model),/unresolved/);
  const fixture = await fixtureMediaProvider.generate({id:randomUUID(),model,prompt:"test"});
  assert.equal((await sharp(fixture.bytes).metadata()).width,128);
  const png = await sharp({create:{width:1024,height:1024,channels:3,background:"#abc"}}).png().toBuffer();
  const provisional = provisionalOpenAIImages("synthetic-fixture-key", async (url, init) => {
    assert.equal(url,"https://api.openai.com/v1/images/generations");
    assert.equal(JSON.parse(String(init?.body)).n,1);
    return Response.json({data:[{b64_json:png.toString("base64")}],usage:{total_tokens:22}},{headers:{"x-request-id":"fixture-receipt"}});
  });
  const example = await provisional.generate({id:randomUUID(),model,prompt:"Empty test backdrop"});
  assert.deepEqual(example.usage,{total_tokens:22});
  assert.equal(example.actualMinor,null);
  assert.equal(example.externalId,"fixture-receipt");
  await pool.query("insert into intelligence_creative.budgets(business,currency,limit_minor,price) values($1,'USD',100,$2)",[business,price]);
  const confirmed = await mediaEstimate(pool,business,providerId,model);
  let submissions = 0;
  const uncertain: MediaProvider = { id:providerId, async generate(){ submissions++; await new Promise(resolve=>setTimeout(resolve,40)); throw Error("timeout"); } };
  const request = {id:randomUUID(),model,prompt:"Background only"};
  const a = {business,request,provider:uncertain,authorized:true,confirmed};
  await assert.rejects(runChargedMedia(pool,{...a,authorized:false}),/authority/);
  const concurrent = await Promise.allSettled([runChargedMedia(pool,a),runChargedMedia(pool,a),runChargedMedia(pool,{...a,request:{...request,id:randomUUID()}})]);
  assert.equal(submissions,1);
  assert.ok(concurrent.some(outcome=>outcome.status==="rejected"));
  assert.equal((await runChargedMedia(pool,a)).status,"uncertain");
  await assert.rejects(runChargedMedia(pool,{...a,request:{...request,id:randomUUID()}}),/Reconcile/);
  await reconcileMedia(pool,business,request.id,{operator:owner.userId,providerReference:"fixture verified no submission",disposition:"confirmed_not_submitted",billedMinor:0});
  const returned = {...a,request:{...request,id:randomUUID()},provider:provisional};
  assert.equal((await runChargedMedia(pool,returned)).status,"returned");
  await assert.rejects(reconcileMedia(pool,business,returned.request.id,{operator:owner.userId,
    providerReference:"fixture can't be confirmed unsubmitted",disposition:"confirmed_not_submitted",billedMinor:0}), /No unresolved charge/);
  await assert.rejects(runChargedMedia(pool,{...returned,request:{...returned.request,id:randomUUID()}}),/insufficient/);
  await reconcileMedia(pool,business,returned.request.id,{operator:owner.userId,providerReference:"fixture billing",disposition:"billed",billedMinor:24});
  assert.equal((await pool.query("select actual_minor from intelligence_creative.charges where business=$1 and request=$2",[business,returned.request.id])).rows[0].actual_minor,24);
  console.log("PASS provisional provider contract, unknown pricing, concurrent allowance, single submission, uncertain reservation and billing reconciliation");
  await writeFile(join(output,"lineage.json"),JSON.stringify({project:after.project,tasks:after.tasks,artifacts:after.artifacts},null,2)+"\n");
}
main().catch(error=>{ console.error(error); process.exitCode=1; }).finally(closeIntelligenceDB);
