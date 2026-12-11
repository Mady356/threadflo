import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile, access, rename } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";
import { authorizeCreativeWorker, authorizePilotOperator, creativePool } from "../lib/server/intelligence-creative";
import { authorisedCommerceSignals } from "../lib/server/intelligence-ad-research";
import { readProductEvidence } from "../lib/server/intelligence-product";
import { activatePilot, configurePilot, configurePilotAllowance, revokePilot, type PilotSettings } from "../lib/intelligence/creative/pilot-authority";
import { changeAutonomous, autonomousDetails, workAutonomous } from "../lib/intelligence/creative/autonomous";
import { bindPilotProvider, privatePilotCredentials } from "../lib/intelligence/creative/pilot-provider";
import { pilotRecoveryDetails, recoverPilotOperation } from "../lib/intelligence/creative/pilot-recovery";
import { privateCreativeStorage } from "../lib/intelligence/creative/autonomous-storage";
import { pilotAssets, type ObjectFactory } from "../lib/intelligence/creative/pilot-storage";
import { fixtureProviderTransport } from "../lib/intelligence/creative/autonomous-providers";
import { journalReceipt, reconcileMedia, recordMediaReceipt } from "../lib/intelligence/creative/media";
import { enforceFinishedDownload, reviewFinished } from "../lib/intelligence/creative/advertising";
import { blindDataset, exactPixelBaseline, type BlindDataset } from "../lib/intelligence/creative/pilot-visual";
import { CHECKS } from "../lib/intelligence/creative/director";
import { createProject, projectDetails, projectFor, transaction } from "../lib/intelligence/creative/store";
import { creativeRecipe } from "../lib/intelligence/creative/recipe";
import { branch, fixtureImages, owner, product, profileId, seedPhase1 } from "./intelligence-phase1-fixture";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";

function files(root:string):ObjectFactory {
  let lostUploadResponse=true;
  return (backend,authorize)=>{
    assert.equal(backend,"test-private-files");
    const signs=new Map<string,{path:string;expires:number}>();
    const fixture={from:(bucket:string)=>{
      assert.equal(bucket,"threadflo-creative-private");
      return {
        async upload(object:string,bytes:Buffer,options:{upsert:boolean}) {
          assert.equal(options.upsert,false);
          const path=join(root,object);
          await mkdir(dirname(path),{recursive:true,mode:0o700});
          try {
            await writeFile(path,Buffer.from(bytes),{flag:"wx",mode:0o600});
            if (lostUploadResponse) {lostUploadResponse=false;return {error:{message:"synthetic upload response lost"}};}
            return {error:null};
          }
          catch (error) { if ((error as NodeJS.ErrnoException).code!=="EEXIST") throw error; return {error:{message:"already exists"}}; }
        },
        async download(object:string) {
          try {return {data:new Blob([new Uint8Array(await readFile(join(root,object)))]),error:null};}
          catch {return {data:null,error:{message:"missing"}};}
        },
        async createSignedUrl(object:string,ttl:number) {
          const key=randomUUID();
          assert.equal(ttl,60);
          signs.set(key,{path:object,expires:Date.now()+ttl*1000});
          return {data:{signedUrl:"https://test-private.invalid/"+key},error:null};
        },
        async remove(objects:string[]) {
          for (const object of objects) await rm(join(root,object),{force:true});
          return {error:null};
        },
      };
    }};
    return privateCreativeStorage(fixture as unknown as SupabaseClient["storage"],authorize);
  };
}

async function main() {
  const output=process.env.THREADFLO_CREATIVE_OUTPUT;
  assert.ok(output);
  const root=await mkdtemp(join(tmpdir(),"threadflo-phase4-authorised-"));
  const db=creativePool();
  await mkdir(output,{recursive:true});
  await seedPhase1(db);
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw Error("Unexpected network transport in the authorised-path simulation.");};
  try {
    const source=await fixtureImages(join(output,"inputs"),true);
    const {bundle}=await readProductEvidence(owner,branch,product,profileId);
    const scope={userId:owner.userId,businessId:owner.businessId,branch};
    const uploads=await Promise.all(source.map(async(path,index)=>({kind:index===2?"logo" as const:"photo" as const,
      name:path.split("/").at(-1)!,bytes:await readFile(path)})));
    const projectId=randomUUID();
    await createProject(db,scope,projectId,bundle,creativeRecipe({title:"Field Cap",use:"Pilot detail study",preset:"portrait",seconds:8}),uploads,false,false);
    const project=await projectFor(db,scope,projectId);
    assert.equal(project.fixture,false);
    const settings:PilotSettings={textModel:"gpt-5.4-mini-2026-03-17",imageModel:"gpt-image-2.6-flare",
      accounts:{openai:"synthetic-account",runway:"synthetic-account",youtube:"synthetic-search"},
      outputHosts:["video-fixtures.threadflo.invalid"],researchSources:["wikimedia","youtube"],
      allowanceVersion:"synthetic-pilot-"+projectId,processing:{productImages:true,reviewedEvidence:true,providerOutputs:true,rightsRecord:"synthetic-fixture-rights"},
      objectBackend:"test-private-files",abandonedDays:7};
    const today=new Date().toISOString().slice(0,10);
    const prices=[{provider:"openai-responses",model:settings.textModel,maxMinor:4,expectedMinor:2},
      {provider:"openai-images",model:settings.imageModel,maxMinor:9,expectedMinor:5},
      {provider:"runway-gen4.5",model:"gen4.5",maxMinor:48,expectedMinor:48}]
      .map(price=>({...price,date:today,version:"synthetic-tariff-v1",source:"Synthetic operator rate"}));
    await configurePilotAllowance(db,project,owner.userId,{currency:"USD",limitMinor:800,
      allowanceVersion:settings.allowanceVersion,prices},authorizePilotOperator);
    await assert.rejects(configurePilotAllowance(db,project,owner.userId,{currency:"USD",limitMinor:801,
      allowanceVersion:settings.allowanceVersion,prices},authorizePilotOperator),/new allowance version/);
    await configurePilot(db,project,owner.userId,settings,authorizePilotOperator);
    const apply=(input:Record<string,unknown>)=>changeAutonomous(db,scope,project,input);
    const details=()=>autonomousDetails(db,project);
    const quote=async()=>(await details()).estimates[0];
    const approve=async(row:Awaited<ReturnType<typeof quote>>)=>apply({action:"confirmPilotEstimate",estimate:row.id,binding:row.binding,
      maximumMinor:row.quote.maximumMinor,confirmed:true});
    const activate=(estimate:string,expires=60_000)=>activatePilot(db,scope,estimate,owner.userId,
      new Date(Date.now()+expires).toISOString(),authorizePilotOperator);
    const secretDirectory=join(root,"credentials");
    await mkdir(secretDirectory,{mode:0o700});
    const accountFile=join(secretDirectory,"openai-synthetic-account.key");
    const resolveSecret=privatePilotCredentials(secretDirectory);
    await writeFile(accountFile,"isolated-fixture-key-one",{mode:0o600});
    assert.equal(await resolveSecret("openai","synthetic-account"),"isolated-fixture-key-one");
    await writeFile(accountFile+".new","isolated-fixture-key-two",{mode:0o600});
    await rename(accountFile+".new",accountFile);
    assert.equal(await resolveSecret("openai","synthetic-account"),"isolated-fixture-key-two");
    const privateObjects=files(join(root,"objects"));
    const journal=join(root,"receipts");
    let version=1, lost=false, expired=false, breakJournal=false, noCredential=false;
    const traffic:{kind:string;authorization:string|null;method:string}[]=[];
    const transport:typeof fetch=async (input,init)=>{
      const url=new URL(String(input)), method=init?.method??"GET",headers=new Headers(init?.headers);
      const authorization=headers.get("authorization");
      traffic.push({kind:url.pathname,method,authorization});
      assert.equal(init?.redirect,"error");
      if (url.hostname==="api.openai.com" || url.hostname==="api.dev.runwayml.com")
        assert.equal(authorization,`Bearer synthetic-transport-key-${version}`);
      else assert.equal(authorization,null);
      if (url.hostname==="www.googleapis.com") {
        assert.equal(headers.get("x-goog-api-key"),`synthetic-transport-key-${version}`);
        assert.ok(!url.searchParams.has("key"));
        return Response.json({items:[{id:{videoId:"TESTID12345"},snippet:{title:"Synthetic detail reveal",description:"A public example using a detail reveal.",publishedAt:"2026-10-01T00:00:00Z"}}]});
      }
      if (breakJournal && url.pathname==="/v1/responses") {
        breakJournal=false;
        await rename(journal,journal+"-backup");
        await writeFile(journal,"unavailable", {mode:0o600});
      }
      if (lost && url.pathname==="/v1/image_to_video") throw Error("Synthetic accepted request lost its response.");
      if (expired && url.hostname==="video-fixtures.threadflo.invalid") return new Response("Expired",{status:404});
      return fixtureProviderTransport(input,init);
    };
    const processRun=async()=>{
      await db.query("update intelligence_creative.ad_runs set runnable_at=now() where project=$1 and status='waiting'",[project.id]);
      return workAutonomous(db,{authorize:authorizeCreativeWorker,objects:privateObjects,signals:()=>authorisedCommerceSignals(owner,branch,product),
        providers:(p,run,authorize)=>bindPilotProvider(db,p,run,{journal,secretFor:async()=>{
          if (noCredential) throw Error("Synthetic interruption after reservation and before dispatch.");
          return `synthetic-transport-key-${version}`;
        },
          operator:authorizePilotOperator,transport},authorize)});
    };
    await apply({action:"researchAd",objective:"Show brim, seams and construction details",constraints:"Exact synthetic cap and mark."});
    let estimate=await quote();
    assert.equal(estimate.quote.maximumMinor,8);
    assert.deepEqual(estimate.quote.external,{youtube:4,wikimedia:4});
    await assert.rejects(activate(estimate.id),/approved estimate/);
    await assert.rejects(apply({action:"confirmPilotEstimate",estimate:estimate.id,binding:estimate.binding,maximumMinor:1,confirmed:true}),/exact plan/);
    assert.equal(traffic.length,0);
    await approve(estimate);
    const activeResearch=await activate(estimate.id);
    const competing=await Promise.all([processRun(),processRun()]);
    assert.equal(competing.filter(result=>result===activeResearch).length,1);
    const research=(await details()).runs[0];
    assert.equal(research.status,"completed",research.error);
    assert.ok(research.result.sources.some((item:{operation:string})=>item.operation==="YouTube Data API search.list"));
    assert.ok(research.result.sources.some((item:{id:string})=>item.id==="recorded-returns"));
    assert.equal((await quote()).reserved,8);
    const researchBills=await pilotRecoveryDetails(db,project,estimate.id);
    assert.equal(researchBills.filter(row=>row.reserved_minor===4).length,2);
    const choose=async()=>{
      const concept=research.result.synthesis.concepts[0];
      await apply({action:"selectAdConcept",run:research.id,concept:concept.id,reviewed:true,headline:concept.headline,caption:concept.caption});
      return quote();
    };
    estimate=await choose();
    assert.equal(estimate.quote.maximumMinor,121);
    await approve(estimate);
    await db.query("update intelligence_creative.budgets set prices=jsonb_set(prices,'{1,version}','\"changed\"') where business=$1",[owner.businessId]);
    await assert.rejects(activate(estimate.id),/rate changed/);
    await db.query("update intelligence_creative.budgets set prices=$2 where business=$1",[owner.businessId,JSON.stringify(prices)]);
    const production=await activate(estimate.id);
    assert.equal(await processRun(),production);
    let track=(await details()).runs[0];
    assert.equal(track.status,"waiting",track.error);
    const firstJob=(await pilotRecoveryDetails(db,project,estimate.id)).find(row=>row.provider==="runway-gen4.5");
    assert.ok(firstJob?.external_id);
    assert.equal(firstJob.reserved_minor,48);
    assert.equal((await readFile(join(journal,firstJob.request+".job"),"utf8")).trim(),firstJob.external_id);
    version=2;
    await processRun(); // New worker instance and rotated credential on provider poll.
    await processRun();
    track=(await details()).runs[0];
    assert.equal(track.status,"completed",track.error);
    assert.equal(track.result.visual.decision,"reject");
    assert.equal(traffic.filter(row=>row.kind==="/v1/image_to_video").length,2);
    assert.ok(traffic.some(row=>row.kind.startsWith("/v1/tasks/")&&row.authorization==="Bearer synthetic-transport-key-2"));
    const bills=await pilotRecoveryDetails(db,project,estimate.id);
    assert.equal(bills.filter(row=>row.reserved_minor!==null).length,7);
    assert.equal(bills.reduce((sum,row)=>sum+(row.reserved_minor??0),0),121);
    assert.equal(bills.filter(row=>row.actual_minor===null).length,7);
    const reviews=()=>projectDetails(db,scope,project.id);
    const rejected=(await reviews()).artifacts.filter(a=>a.task===track.result.task);
    await reviewFinished(db,scope,project,{task:track.result.task,decision:"rejected",note:"Synthetic temporal logo defect",
      artifacts:rejected.map(({id,sha256})=>({id,sha256}))},bundle);
    await apply({action:"regenerateAdScene",run:production,scene:1,method:"photo_motion",reason:"Retain three approved scenes"});
    const replacementQuote=await quote();
    assert.equal(replacementQuote.quote.maximumMinor,16);
    await approve(replacementQuote);
    const replacement=await activate(replacementQuote.id);
    await processRun();
    const finalRun=(await details()).runs[0];
    assert.equal(finalRun.id,replacement);
    assert.equal(finalRun.status,"completed",finalRun.error);
    assert.equal(finalRun.result.scenes.filter((row:{inherited:boolean})=>row.inherited).length,3);
    const assets=(await reviews()).artifacts.filter(a=>a.task===finalRun.result.task);
    const storage=pilotAssets(db,project,settings.objectBackend,privateObjects,()=>authorizeCreativeWorker(project,true));
    await assert.rejects(enforceFinishedDownload(db,project,assets[0],bundle),/Approve/);
    await reviewFinished(db,scope,project,{task:finalRun.result.task,decision:"approved",note:"Complete synthetic image and video checked",
      artifacts:assets.map(({id,sha256})=>({id,sha256})),checks:Object.fromEntries(CHECKS.map(key=>[key,true]))},bundle);
    for (const item of assets) {
      await enforceFinishedDownload(db,project,item,bundle);
      const artifact=await storage.read(item.id);
      assert.equal(artifact.sha256,item.sha256);
      assert.equal((await db.query("select 1 from intelligence_creative.artifact_payloads where artifact=$1",[item.id])).rowCount,0);
      await writeFile(join(output,item.kind==="video"?"authorised-simulation.mp4":"authorised-simulation.png"),artifact.bytes);
    }
    console.log("PASS paid-path simulation: exact approvals, 2 research plus 7 production reservations, secured object reads, worker restart, credential rotation, targeted repair and final review");

    const cap=(await reviews()).artifacts.find(a=>a.kind==="photo")!;
    const otherProject={...project,id:randomUUID()};
    await assert.rejects(pilotAssets(db,otherProject,settings.objectBackend,privateObjects,async()=>{}).read(cap.id),/unavailable/);
    const ref=await storage.read(cap.id);
    const direct=privateObjects(settings.objectBackend,async key=>{assert.equal(key.project,project.id);});
    const assetKey={business:owner.businessId,project:project.id,artifact:cap.id,sha256:cap.sha256};
    await direct.store(assetKey,ref.bytes,ref.mime);
    assert.match(await storage.temporaryAccess(cap.id),/^https:\/\/test-private.invalid/);

    const doomed=await choose();
    await approve(doomed);
    const doomedRun=await activate(doomed.id);
    await processRun();
    const accepted=(await pilotRecoveryDetails(db,project,doomed.id)).find(row=>row.external_id);
    assert.ok(accepted?.external_id);
    const count=traffic.length;
    await revokePilot(db,doomed.id,owner.userId,authorizePilotOperator);
    await processRun();
    assert.equal(traffic.length,count);
    assert.equal((await details()).runs.find(r=>r.id===doomedRun).status,"cancelled");
    const held=(await pilotRecoveryDetails(db,project,doomed.id))[0];
    assert.equal(held.charge_status,"uncertain");
    assert.equal(held.external_id,accepted.external_id);
    assert.equal((await recoverPilotOperation(db,project,doomed.id,held.request,journal)).job,held.external_id);
    const witness={bytes:ref.bytes,externalId:held.external_id,usage:{simulatedSeconds:4},actualMinor:48};
    await journalReceipt(journal,project.business,held.request,witness);
    assert.equal((await recoverPilotOperation(db,project,doomed.id,held.request,journal)).receipt,true);
    await recordMediaReceipt(db,project.business,held.request,witness);
    await recordMediaReceipt(db,project.business,held.request,{...witness,actualMinor:49});
    assert.equal((await pilotRecoveryDetails(db,project,doomed.id))[0].overrun,true);
    assert.equal((await pilotRecoveryDetails(db,project,doomed.id))[0].actual_minor,48);
    assert.equal((await pilotRecoveryDetails(db,project,doomed.id))[0].receipts instanceof Array,true);
    const blocked=await choose();
    await assert.rejects(approve(blocked),/Reconcile/);
    await db.query("update intelligence_creative.budgets set prices=jsonb_set(prices,'{2,version}','\"reconciled-v2\"') where business=$1",[owner.businessId]);
    await reconcileMedia(db,project.business,held.request,{operator:owner.userId,providerReference:"Synthetic revised billing statement",billedMinor:49,
      disposition:"billed",revisedPriceVersion:"reconciled-v2"});
    const updated=(await pilotRecoveryDetails(db,project,doomed.id))[0];
    assert.equal(updated.overrun,false);
    assert.equal(updated.actual_minor,49);
    // The earlier conflicting actual remains in the immutable witness alongside reconciliation.
    assert.ok(Array.isArray(updated.receipts)&&updated.receipts.length>=3);

    const noJob=await choose();
    await approve(noJob);
    await activate(noJob.id);
    lost=true;
    const previousSubmissions=traffic.filter(row=>row.kind==="/v1/image_to_video").length;
    await processRun();
    await processRun();
    lost=false;
    assert.equal(traffic.filter(row=>row.kind==="/v1/image_to_video").length,previousSubmissions+1);
    const unknown=(await pilotRecoveryDetails(db,project,noJob.id))[0];
    assert.equal(unknown.external_id,null);
    assert.equal(unknown.charge_status,"uncertain");
    await reconcileMedia(db,project.business,unknown.request,{operator:owner.userId,providerReference:"Synthetic provider export confirms no accepted job",
      billedMinor:0,disposition:"confirmed_not_submitted"});
    console.log("PASS revocation after accepted submission, journal recovery, duplicate receipt, contradiction and overrun, and no resubmission after lost response");

    const stale=await choose();
    await approve(stale);
    const staleRun=await activate(stale.id);
    await db.query("delete from intelligence_creative.ad_pilot_grants where estimate=$1",[stale.id]);
    const beforeDeleted=traffic.length;
    await processRun();
    assert.equal(traffic.length,beforeDeleted);
    assert.equal((await details()).runs.find(r=>r.id===staleRun).status,"failed");

    const expires=await choose();
    await approve(expires);
    const expiresRun=await activate(expires.id);
    await db.query("update intelligence_creative.ad_pilot_grants set expires_at=now()-interval '1 second' where estimate=$1",[expires.id]);
    await processRun();
    assert.equal(traffic.length,beforeDeleted);
    assert.equal((await details()).runs.find(r=>r.id===expiresRun).status,"failed");

    const outputRun=await choose();
    await approve(outputRun);
    await activate(outputRun.id);
    await processRun();
    expired=true;
    await processRun();
    expired=false;
    assert.equal((await details()).runs[0].status,"failed");
    const expiredCharge=(await pilotRecoveryDetails(db,project,outputRun.id))[0];
    assert.ok(expiredCharge.external_id);
    assert.equal(expiredCharge.charge_status,"uncertain");
    await reconcileMedia(db,project.business,expiredCharge.request,{operator:owner.userId,providerReference:"Synthetic expired output statement",
      billedMinor:48,disposition:"billed"});
    const researchEstimate=async(objective:string)=>{
      await apply({action:"researchAd",objective});
      const row=await quote();
      await approve(row);
      await activate(row.id);
      return row;
    };
    const interruptedBefore=await researchEstimate("Introduce cap only when dispatch prerequisites remain available");
    const countBefore=traffic.length;
    noCredential=true;
    await processRun();
    noCredential=false;
    await processRun();
    const reservedBefore=(await pilotRecoveryDetails(db,project,interruptedBefore.id))[0];
    assert.equal(reservedBefore.charge_status,"uncertain");
    assert.equal(reservedBefore.external_id,null);
    assert.equal(traffic.length,countBefore);
    await reconcileMedia(db,project.business,reservedBefore.request,{operator:owner.userId,providerReference:"Synthetic account shows no dispatch",
      billedMinor:0,disposition:"confirmed_not_submitted"});

    const acceptedInterrupted=await choose();
    await approve(acceptedInterrupted);
    const resumed=await activate(acceptedInterrupted.id);
    const beforeInterrupted=traffic.filter(row=>row.kind==="/v1/image_to_video").length;
    await db.query(`create function intelligence_creative.phase4_fixture_job_write_failure() returns trigger language plpgsql
      as $$ begin if new.external_id is not null and old.external_id is null then
        raise exception 'synthetic accepted-job write interrupted' using errcode='40001'; end if; return new; end $$;
      create trigger phase4_fixture_job_write_failure before update on intelligence_creative.ad_operations
      for each row execute function intelligence_creative.phase4_fixture_job_write_failure()`);
    try { await processRun(); }
    finally {
      await db.query(`drop trigger phase4_fixture_job_write_failure on intelligence_creative.ad_operations;
        drop function intelligence_creative.phase4_fixture_job_write_failure()`);
    }
    assert.equal((await details()).runs.find(r=>r.id===resumed).status,"waiting");
    assert.equal(traffic.filter(row=>row.kind==="/v1/image_to_video").length,beforeInterrupted+1);
    const unrecordedJob=(await pilotRecoveryDetails(db,project,acceptedInterrupted.id))[0];
    assert.equal(unrecordedJob.external_id,null);
    await access(join(journal,unrecordedJob.request+".job"));
    await processRun(); await processRun();
    assert.equal((await details()).runs.find(r=>r.id===resumed).status,"completed");
    assert.equal(traffic.filter(row=>row.kind==="/v1/image_to_video").length,beforeInterrupted+2);
    console.log("PASS interruption after reservation before dispatch, and restart from accepted-ID journal after database write interruption");

    const journalFallback=await researchEstimate("Introduce the cap with durable receipt fallback");
    breakJournal=true;
    await processRun();
    await rm(journal);
    await rename(journal+"-backup",journal);
    assert.equal((await details()).runs[0].status,"completed");
    assert.equal((await pilotRecoveryDetails(db,project,journalFallback.id)).filter(row=>Array.isArray(row.receipts)&&row.receipts.length).length,2);

    const databaseFault=await researchEstimate("Introduce the cap with simulated receipt storage interruption");
    await db.query(`create function intelligence_creative.phase4_fixture_receipt_failure() returns trigger language plpgsql
      as $$ begin raise exception 'synthetic receipt persistence interruption'; end $$;
      create trigger phase4_fixture_receipt_failure before insert on intelligence_creative.media_receipts
      for each row execute function intelligence_creative.phase4_fixture_receipt_failure()`);
    try { await processRun(); }
    finally {
      await db.query(`drop trigger phase4_fixture_receipt_failure on intelligence_creative.media_receipts;
        drop function intelligence_creative.phase4_fixture_receipt_failure()`);
    }
    const pending=(await pilotRecoveryDetails(db,project,databaseFault.id))[0];
    assert.equal(pending.charge_status,"uncertain");
    const beforeRecovery=traffic.length;
    assert.equal((await recoverPilotOperation(db,project,databaseFault.id,pending.request,journal)).receipt,true);
    assert.equal(traffic.length,beforeRecovery);
    assert.equal((await pilotRecoveryDetails(db,project,databaseFault.id))[0].charge_status,"returned");
    console.log("PASS durable database fallback after journal failure and private journal recovery after receipt-table failure");

    const {rows:[abandoned]}=await db.query<{id:string}>(`insert into intelligence_creative.ad_runs(project,kind,evidence,input,status,created_at)
      values($1,'production','synthetic-abandoned','{}','cancelled',now()-interval '8 days') returning id`,[project.id]);
    const intermediate=await transaction(db,client=>storage.retain(client,null,{kind:"candidate",bytes:ref.bytes,mime:"image/png",
      lineage:{run:abandoned.id,position:0,fixture:true}}));
    assert.equal(await storage.purgeAbandoned(30),0);
    assert.equal(await storage.purgeAbandoned(settings.abandonedDays),1);
    await assert.rejects(storage.read(intermediate),/unavailable/);
    assert.ok((await reviews()).artifacts.some(asset=>asset.id===intermediate));

    await apply({action:"revokeAdAsset",artifact:cap.id,reviewed:true});
    await assert.rejects(storage.read(cap.id),/unavailable/);
    await assert.rejects(enforceFinishedDownload(db,project,assets[0],bundle),/revoked/);
    console.log("PASS deleted and expired grants, revoked asset scope, interrupted and duplicate object uploads, configured retention, and charged output expiry");

    const benchmarkDir=join(output,"blinded");
    await mkdir(benchmarkDir,{recursive:true});
    const capBytes=await readFile(source[0]);
    await writeFile(join(benchmarkDir,"ref.png"),capBytes);
    await writeFile(join(benchmarkDir,"same.png"),capBytes);
    await writeFile(join(benchmarkDir,"different.png"),await sharp(capBytes).tint("#c35439").png().toBuffer());
    await writeFile(join(benchmarkDir,"clip.mp4"),await readFile(join(output,"authorised-simulation.mp4")));
    const dataset:BlindDataset={kind:"synthetic",cases:[
      {id:"one",condition:"exact",truth:"consistent",reviews:["consistent","consistent"],reference:"ref.png",candidate:"same.png"},
      {id:"two",condition:"colour",truth:"defect",reviews:["defect","defect"],reference:"ref.png",candidate:"different.png"},
      {id:"three",condition:"temporal",truth:"abstain",reviews:["consistent","abstain"],reference:"ref.png",candidate:"clip.mp4",video:{seconds:8,scenes:4}},
    ]};
    let images=0;
    const result=await blindDataset(dataset,name=>join(benchmarkDir,name),{...exactPixelBaseline,async evaluate(input){
      assert.deepEqual(Object.keys(input),["reference","frames"]);
      assert.ok(input.frames.every(Buffer.isBuffer));
      images+=input.frames.length;
      return exactPixelBaseline.evaluate(input);
    }});
    assert.equal(images,18);
    assert.equal(result.falseAcceptances,0);
    assert.equal(result.falseRejections,0);
    assert.equal(result.abstentions,2);
    assert.equal(result.reviewerDisagreement,1);
    await writeFile(join(benchmarkDir,"manifest.json"),JSON.stringify(dataset,null,2));
    await writeFile(join(output,"blinded-benchmark.json"),JSON.stringify(result,null,2));
    const outfile=join(output,"authorised-path-results.json");
    await writeFile(outfile,JSON.stringify({fixture:"synthetic authorised path",providerTransport:"injected only",
      researchQuote:researchBills,productionQuote:bills,revoked:updated,expiredOutput:expiredCharge,
      reviewedArtifacts:assets.map(({kind,sha256})=>({kind,sha256})),privateObjects:true,
      providerRequests:traffic.map(({kind,method})=>({kind,method})),benchmark:result},null,2));
    await access(outfile);
    console.log("PASS blinded asset-only contract, decoded temporal sampling, independently recorded reviewer disagreement and abstention");
  } finally {
    globalThis.fetch=originalFetch;
    await rm(root,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(closeIntelligenceDB);
