import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PLATFORM,migrationFiles,migrationText,startCluster } from "./vision-real-schema-harness";
import { seedPhase7Fixture,seedPhase7Reference,B,B2,E,E2,OWNER,REVIEWER,REVIEWER2,ADJUDICATOR } from "./vision-phase7-db-fixture";
import { preparePublication,publicationDocument,verifyStoredLabel,registryChecksum } from "../lib/vision/verified-evaluation";
import { realGarmentDatasetItems,REAL_GARMENT_DATASET_PROTOCOL,type RealGarmentSource } from "../lib/vision/real-garment-dataset";

async function main(){
 const cluster=await startCluster("threadflo_phase7_review_test");
 if(typeof cluster==="string"){console.log(`BLOCKED Phase7 review DB: ${cluster}`);process.exitCode=2;return;}
 const c=cluster.client;
 async function rpc(name:string,args:unknown[]){const placeholders=args.map((_,index)=>`$${index+1}`).join(",");return (await c.query(`select public.${name}(${placeholders}) as value`,args)).rows[0].value;}
 async function operationalSnapshot(){
  const tables=(await c.query("select tablename from pg_tables where schemaname='public' and (tablename in ('products','item_masters') or tablename ~ '^(sales_|sale_|purchase_|production_|inventory_|accounting_|tally_|bridge_)') order by tablename")).rows as {tablename:string}[];
  const snapshot:Record<string,{rows:string;hash:string}>={};
  for(const {tablename} of tables){
   const quoted='"'+tablename.replaceAll('"','""')+'"';
   snapshot[tablename]=(await c.query(`select count(*)::text rows,md5(coalesce(string_agg(row_document,E'\\n' order by row_document),'')) hash from (select to_jsonb(t)::text row_document from public.${quoted} t) documents`)).rows[0];
  }
  return snapshot;
 }
 const begin=(ref:string,actor=REVIEWER,key=randomUUID())=>rpc("begin_blinded_motif_review",[B,E,actor,"manager",ref,key]);
 const judge=(session:string,name:string,actor=REVIEWER,decision="identity")=>rpc("decide_blinded_motif_review",[B,E,actor,"manager",session,JSON.stringify({decision,description:`Synthetic human fixture judgment: ${name || decision}`,identityName:name,independent:true,modelSuggestionsVisible:false})]);
 const provenance=(ref:string)=>rpc("read_motif_review_provenance",[B,E,ref]);
 async function identity(ref:string,name:string){
  const proposed=await rpc("decide_motif_identity",[B,OWNER,"owner",E,randomUUID(),"propose",JSON.stringify({referenceId:ref,name})]);
  const identityId=proposed.identity.id;
  await rpc("decide_motif_identity",[B,OWNER,"owner",E,randomUUID(),"confirm",JSON.stringify({identityId,expectedRevision:1})]);
  const association=(await c.query("select id from vision_motif_identity_associations where identity_id=$1 and reference_id=$2 and superseded_at is null",[identityId,ref])).rows[0].id;
  await rpc("decide_motif_identity",[B,OWNER,"owner",E,randomUUID(),"associate",JSON.stringify({identityId,referenceId:ref,state:"accepted",expectedAssociationId:association})]);
  return identityId;
 }
 const sourceInput=(garment:string,family:string,kind="authorize")=>({kind,evidenceKind:"fixture",garmentSourceId:garment,garmentSource:"Synthetic fixture garment; no merchant photograph",authorizationReference:"Engineering fixture only; not processing authorization for merchant data",designFamilyId:family,condition:"lighting"});
 async function source(ref:string,garment:string,family:string,kind="authorize") {return rpc("record_real_garment_source",[B,E,OWNER,"owner",ref,randomUUID(),JSON.stringify(sourceInput(garment,family,kind))]);}
 try{
  await c.query(PLATFORM);
  const migrations=await migrationFiles(true);for(const file of migrations)await c.query(await migrationText(file));
  assert.match((await c.query("show server_version")).rows[0].server_version,/^17\./);
  await seedPhase7Fixture(c);
  const a=await seedPhase7Reference(c,100),b=await seedPhase7Reference(c,200),novel=await seedPhase7Reference(c,300),exposed=await seedPhase7Reference(c,400),historyRead=await seedPhase7Reference(c,500),revoked=await seedPhase7Reference(c,600),stale=await seedPhase7Reference(c,700),merge=await seedPhase7Reference(c,800),split=await seedPhase7Reference(c,900),c2=await seedPhase7Reference(c,1000);
  const x=await identity(a.reference,"Fixture lotus"),y=await identity(b.reference,"Fixture paisley");
  for(const item of [exposed,historyRead,revoked,stale,merge,split,c2])await identity(item.reference,`Fixture motif ${item.reference.slice(-4)}`);
  const before=await operationalSnapshot();
  await c.query("set role service_role");
  const roster=await rpc("list_blinded_motif_references",[B,E,REVIEWER,"manager"]);
  assert.equal(roster.length,10);assert.equal(JSON.stringify(roster).includes("Fixture lotus"),false);
  const opened=await begin(a.reference);
  assert.deepEqual(Object.keys(opened).sort(),["assetId","geometry","priorExposure","referenceId","revision","sessionId","startedAt"].sort());
  assert.equal(JSON.stringify(opened).includes(x),false);assert.equal(JSON.stringify(opened).includes("Fixture lotus"),false);
  assert.equal(opened.priorExposure,false);
  const accepted=await judge(opened.sessionId,"Fixture lotus");assert.equal(accepted.label_independence,"independent");assert.equal(accepted.model_suggestions_visible,false);
  assert.equal((await judge(opened.sessionId,"Fixture lotus")).id,accepted.id);
  await assert.rejects(judge(opened.sessionId,"Fixture paisley"),/idempotency_conflict/);
  const legacy=await begin(a.reference,OWNER);assert.equal(legacy.priorExposure,true);
  assert.equal((await judge(legacy.sessionId,"Fixture lotus",OWNER)).label_independence,"unrecorded");
  const initial=await provenance(a.reference);assert.equal(initial.eligible,true);assert.equal(initial.identityId,x);
  const second=await begin(a.reference,REVIEWER2);const conflicting=await judge(second.sessionId,"Fixture paisley",REVIEWER2);
  let status=await provenance(a.reference);assert.equal(status.disagreement,true);assert.equal(status.eligible,false);assert.equal(status.reason,"review_disagreement");
  await assert.rejects(rpc("adjudicate_motif_review",[B,E,REVIEWER,"manager",a.reference,accepted.id,status.decisionIds,"I authored one conflicting judgment",randomUUID()]),/review_adjudicator_conflict/);
  await assert.rejects(rpc("adjudicate_motif_review",[B,E,ADJUDICATOR,"manager",a.reference,accepted.id,[accepted.id],"Incomplete roster",randomUUID()]),/review_roster_conflict/);
  const adjudicated=await rpc("adjudicate_motif_review",[B,E,ADJUDICATOR,"manager",a.reference,accepted.id,status.decisionIds,"Separate human resolves fixture disagreement in favor of lotus",randomUUID()]);
  status=await provenance(a.reference);assert.equal(status.eligible,true);assert.equal(status.adjudicationId,adjudicated.id);assert.equal(status.decisions.length,3);
  const novelOpened=await begin(novel.reference);await judge(novelOpened.sessionId,"",REVIEWER,"novel");assert.equal((await provenance(novel.reference)).eligible,true);
  const ex=await begin(exposed.reference);
  await rpc("record_motif_suggestion_exposure",[B,E,REVIEWER,exposed.session,exposed.observation,"model-suggestion"]);
  const modelDecision=await judge(ex.sessionId,`Fixture motif ${exposed.reference.slice(-4)}`);
  assert.equal(modelDecision.label_independence,"model-influenced");assert.equal(modelDecision.model_suggestions_visible,true);assert.equal((await provenance(exposed.reference)).eligible,false);
  // A public history read must record visibility before returning labels, even when no model is queried.
  const h0=await begin(historyRead.reference,REVIEWER2);await judge(h0.sessionId,`Fixture motif ${historyRead.reference.slice(-4)}`,REVIEWER2);
  await rpc("read_motif_review_for_reviewer",[B,E,REVIEWER,"manager",historyRead.reference]);
  const h=await begin(historyRead.reference);assert.equal(h.priorExposure,true);
  assert.equal((await judge(h.sessionId,`Fixture motif ${historyRead.reference.slice(-4)}`)).label_independence,"unrecorded");
  // Viewing the ordinary Phase 4 catalogue is also prior label exposure.
  await rpc("read_motif_identities",[B,ADJUDICATOR,"manager",E]);
  const catalogueExposed=await begin(b.reference,ADJUDICATOR);
  assert.equal((await judge(catalogueExposed.sessionId,"Fixture paisley",ADJUDICATOR)).label_independence,"unrecorded");
  await assert.rejects(rpc("begin_blinded_motif_review",[B,E,REVIEWER,"sales",a.reference,randomUUID()]),/review_denied/);
  await assert.rejects(rpc("begin_blinded_motif_review",[B2,E,REVIEWER,"manager",a.reference,randomUUID()]),/evidence_ineligible/);
  await assert.rejects(rpc("begin_blinded_motif_review",[B,E2,REVIEWER,"manager",a.reference,randomUUID()]),/evidence_ineligible/);
  await assert.rejects(rpc("decide_blinded_motif_review",[B,E,REVIEWER2,"manager",opened.sessionId,JSON.stringify({decision:"identity",description:"Wrong reviewer",identityName:"Fixture lotus"})]),/review_denied/);
  await assert.rejects(c.query("insert into vision_motif_review_decisions(session_id) values($1)",[randomUUID()]),/permission denied/);
  await assert.rejects(c.query("update vision_motif_review_decisions set human_description='overwrite' where id=$1",[accepted.id]),/permission denied/);
  console.log("PASS native PG17 blinded payload, independent judgment, caller flag ignored, suggestion exposure, history/catalogue exposure, reviewer disagreement, separate adjudication, idempotency and scoped roles");

  // Source changes preserve history and invalidate eligibility.
  const r=await begin(revoked.reference);await judge(r.sessionId,`Fixture motif ${revoked.reference.slice(-4)}`);
  await rpc("revoke_motif_reference",[B,OWNER,"owner",revoked.reference]);
  assert.equal((await provenance(revoked.reference)).eligible,false);
  const s=await begin(stale.reference);
  await c.query("reset role");await c.query("update vision_region_observations set review_status='superseded' where id=$1",[stale.observation]);await c.query("set role service_role");
  await assert.rejects(judge(s.sessionId,`Fixture motif ${stale.reference.slice(-4)}`),/evidence_ineligible/);
  // Merge and split identity revisions stale labels even when source photographs remain live.
  for(const item of [merge,split,c2]){const opened=await begin(item.reference);await judge(opened.sessionId,`Fixture motif ${item.reference.slice(-4)}`);}
  const identityRows=await c.query("select id,revision,seed_reference_id from vision_motif_identities where seed_reference_id=any($1::uuid[])",[[merge.reference,split.reference,c2.reference]]);
  const mergeIdentity=identityRows.rows.find(row=>row.seed_reference_id===merge.reference),splitIdentity=identityRows.rows.find(row=>row.seed_reference_id===split.reference),target=identityRows.rows.find(row=>row.seed_reference_id===c2.reference);
  await rpc("decide_motif_identity",[B,OWNER,"owner",E,randomUUID(),"merge",JSON.stringify({identityId:mergeIdentity.id,expectedRevision:mergeIdentity.revision,targetIdentityId:target.id,targetExpectedRevision:target.revision,rationale:"Fixture merge correction"})]);
  assert.equal((await provenance(merge.reference)).eligible,false);assert.equal((await provenance(merge.reference)).reason,"revision_stale");
  const link=(await c.query("select id from vision_motif_identity_associations where reference_id=$1 and state='accepted' and superseded_at is null",[split.reference])).rows[0].id;
  const targetRevision=(await c.query("select revision from vision_motif_identities where id=$1",[x])).rows[0].revision;
  await rpc("decide_motif_identity",[B,OWNER,"owner",E,randomUUID(),"split",JSON.stringify({identityId:splitIdentity.id,expectedRevision:splitIdentity.revision,targetIdentityId:x,targetExpectedRevision:targetRevision,associationIds:[link],rationale:"Fixture split correction"})]);
  assert.equal((await provenance(split.reference)).eligible,false);
  // x's revision changed in the split; a's earlier adjudication stays recorded but is stale.
  assert.equal((await provenance(a.reference)).eligible,false);assert.equal((await provenance(a.reference)).adjudicationId,adjudicated.id);
  console.log("PASS source revocation/region correction and identity merge/split invalidate eligibility without deleting decisions/adjudications");

  // Independent real-garment workflow is exercised exclusively with explicitly declared fixtures.
  const d=await seedPhase7Reference(c,1100); // service can seed existing upstream evidence; Phase7 evidence tables remain function-only.
  await c.query("reset role");const dIdentity=await identity(d.reference,"Fixture dataset motif");await c.query("set role service_role");
  const ds=await begin(d.reference);await judge(ds.sessionId,"Fixture dataset motif");
  await source(d.reference,"fixture-garment-one","phase7-family-4");await source(novel.reference,"fixture-garment-two","phase7-family-9");
  const sources=await rpc("load_real_garment_dataset_sources",[B,E,OWNER,"owner",[d.reference,novel.reference]]) as RealGarmentSource[];
  assert.equal(sources.every(row=>row.eligible),true);
  const dataset=realGarmentDatasetItems(sources);assert.equal(dataset.evidence,"fixture");assert.equal(dataset.items.find(row=>row.referenceId===d.reference)?.expectedId,dIdentity);
  await assert.rejects(rpc("load_real_garment_dataset_sources",[B2,E,OWNER,"owner",[d.reference]]),/eval_source_scope/);
  const snapshot=await rpc("publish_motif_gallery_snapshot",[B,OWNER,"owner",E]);
  const prepared=preparePublication({businessId:B,entityId:E,items:dataset.items,gallery:{snapshotId:snapshot.id,checksum:snapshot.checksum},prior:null});
  const document={...publicationDocument({entityId:E,priorId:null,manifest:prepared.manifest}),datasetProtocol:REAL_GARMENT_DATASET_PROTOCOL,sourceEvidence:"fixture"};
  const saved=await rpc("publish_verified_manifest",[B,E,OWNER,"owner",null,JSON.stringify(document)]);
  assert.equal(saved.document.datasetProtocol,REAL_GARMENT_DATASET_PROTOCOL);
  // An authorized query cannot process a revoked candidate or silently shrink the frozen evaluation gallery.
  await source(b.reference,"fixture-gallery-candidate","fixture-gallery-family");
  await source(b.reference,"fixture-gallery-candidate","fixture-gallery-family","revoke");
  const galleryBundle=await rpc("load_verified_evaluation",[B,E,OWNER,"owner",saved.id]);
  const authorizedQuery=galleryBundle.retrievals.find((row:any)=>row.itemId===d.reference);
  assert.equal(authorizedQuery.status,"not_run");assert.match(authorizedQuery.reason,/gallery_authorization_unavailable/);
  const revokedCatalogue=galleryBundle.catalogue.find((row:any)=>row.reference?.id===b.reference);
  assert.equal(revokedCatalogue.review.sourceAuthorizationEligible,false);
  assert.equal(revokedCatalogue.review.sourceAuthorizationReason,"authorization_revoked");
  const fixtureNovelReview=await provenance(novel.reference);
  const evidence=await rpc("load_reference_evidence",[B,E,novel.reference]);
  const novelVerdict=verifyStoredLabel({businessId:B,entityId:E,reference:{...evidence,id:evidence.referenceId},identities:[],associations:[],review:fixtureNovelReview,item:{referenceRevision:1,vectorSha256:evidence.vectorSha256,sourceAssetId:evidence.assetId}});
  assert.equal(novelVerdict.novelVerified,true);assert.equal(novelVerdict.empiricalEligible,true);
  const forged=verifyStoredLabel({businessId:B,entityId:E,reference:{...evidence,id:evidence.referenceId},identities:[],associations:[],review:{labelIndependence:"independent",acceptedSuggestion:false},item:{referenceRevision:1,vectorSha256:evidence.vectorSha256}});
  assert.equal(forged.empiricalEligible,false);
  await source(d.reference,"fixture-garment-one","phase7-family-4","revoke");
  const revokedBundle=await rpc("load_verified_evaluation",[B,E,OWNER,"owner",saved.id]);
  const revokedEvidence=revokedBundle.evidence.find((row:any)=>row.reference?.id===d.reference);
  assert.equal(revokedEvidence.review.sourceAuthorizationEligible,false);
  assert.equal(revokedEvidence.review.sourceAuthorizationReason,"authorization_revoked");
  assert.equal(revokedBundle.retrievals.find((row:any)=>row.itemId===d.reference).status,"not_run");
  assert.match(revokedBundle.retrievals.find((row:any)=>row.itemId===d.reference).reason,/authorization/);
  const revokedVerdict=verifyStoredLabel({businessId:B,entityId:E,reference:revokedEvidence.reference,identities:revokedEvidence.identities,associations:revokedEvidence.associations,review:revokedEvidence.review,item:{referenceRevision:1,vectorSha256:d.vectorSha,sourceAssetId:d.asset}});
  assert.equal(revokedVerdict.eligible,false);assert.equal(revokedVerdict.empiricalEligible,false);assert(revokedVerdict.reasons.includes("authorization_revoked"));
  const unavailable=await rpc("load_real_garment_dataset_sources",[B,E,OWNER,"owner",[d.reference,novel.reference]]) as RealGarmentSource[];
  assert.equal(unavailable[0].eligible,false);assert.equal(unavailable[0].reason,"authorization_revoked");
  const afterRevoke=realGarmentDatasetItems(unavailable,saved.document.items);assert.equal(afterRevoke.items.length,2);assert.equal(afterRevoke.exclusions.length,1);
  const nextPrepared=preparePublication({businessId:B,entityId:E,items:afterRevoke.items,gallery:{snapshotId:snapshot.id,checksum:snapshot.checksum},prior:{id:saved.id,businessId:B,entityId:E,checksum:saved.checksum,evidenceClass:saved.evidence_class,document:saved.document}});
  const nextDoc={...publicationDocument({entityId:E,priorId:saved.id,manifest:nextPrepared.manifest}),datasetProtocol:REAL_GARMENT_DATASET_PROTOCOL,sourceEvidence:"fixture"};
  const revised=await rpc("publish_verified_manifest",[B,E,OWNER,"owner",saved.id,JSON.stringify(nextDoc)]);
  assert.equal(revised.document.items.length,2);
  const fork=structuredClone(nextDoc);fork.items[1].cannotAssess=true;
  await assert.rejects(rpc("publish_verified_manifest",[B,E,OWNER,"owner",saved.id,JSON.stringify(fork)]),/registry_head_required/);
  const replay=await rpc("publish_verified_manifest",[B,E,OWNER,"owner",saved.id,JSON.stringify(nextDoc)]);assert.equal(replay.id,revised.id);assert.equal(replay.replayed,true);
  // now() is transaction-scoped: the head must follow publication ancestry rather than timestamp/hash ordering.
  await c.query("begin");
  let transactionHead:string;
  try{
   const childOneDoc={...nextDoc,priorManifestId:revised.id,items:nextDoc.items.map((entry:any,index:number)=>index===1?{...entry,cannotAssess:true}:entry)};
   const childOne=await rpc("publish_verified_manifest",[B,E,OWNER,"owner",revised.id,JSON.stringify(childOneDoc)]);
   const childTwoDoc={...childOneDoc,priorManifestId:childOne.id,items:childOneDoc.items.map((entry:any,index:number)=>index===0?{...entry,cannotAssess:false}:entry)};
   const childTwo=await rpc("publish_verified_manifest",[B,E,OWNER,"owner",childOne.id,JSON.stringify(childTwoDoc)]);
   const timestamps=(await c.query("select created_at from vision_eval_publications where manifest_id=any($1::text[]) order by manifest_id",[[childOne.id,childTwo.id]])).rows;
   assert.equal(timestamps[0].created_at.toISOString(),timestamps[1].created_at.toISOString());
   await c.query("savepoint fork_probe");
   const transactionalFork={...nextDoc,priorManifestId:childOne.id,transactionalFork:true};
   await assert.rejects(rpc("publish_verified_manifest",[B,E,OWNER,"owner",childOne.id,JSON.stringify(transactionalFork)]),/registry_head_required/);
   await c.query("rollback to savepoint fork_probe");
   transactionHead=childTwo.id;await c.query("commit");
  }catch(error){await c.query("rollback");throw error;}
  const currentDoc={...nextDoc,priorManifestId:transactionHead};
  const drop={...currentDoc,items:currentDoc.items.slice(1)};
  await assert.rejects(rpc("publish_verified_manifest",[B,E,OWNER,"owner",transactionHead,JSON.stringify(drop)]),/dataset_roster_required|holdout_membership_frozen|registry_refused/);
  const cross=structuredClone(currentDoc);cross.items[0].photographSha256="fabricated-photograph";
  await assert.rejects(rpc("publish_verified_manifest",[B,E,OWNER,"owner",transactionHead,JSON.stringify(cross)]),/eval_source_input|holdout_membership_frozen/);
  // Reuploading the same photograph under a different asset/reference/family cannot cross evaluation splits.
  const duplicatePhoto=await seedPhase7Reference(c,1200,{photoSha:d.sha});
  await c.query("reset role");await identity(duplicatePhoto.reference,"Fixture duplicate photo motif");await c.query("set role service_role");
  const duplicateReview=await begin(duplicatePhoto.reference);await judge(duplicateReview.sessionId,"Fixture duplicate photo motif");
  await source(duplicatePhoto.reference,"fixture-new-garment-declaration","phase7-leak-family");
  const newSources=await rpc("load_real_garment_dataset_sources",[B,E,OWNER,"owner",[duplicatePhoto.reference]]) as RealGarmentSource[];
  const duplicateItem=realGarmentDatasetItems(newSources).items[0];
  const originalSplit=saved.document.items[0].split;assert.notEqual(originalSplit,"excluded");
  const opposite=originalSplit==="holdout"?"development":"holdout";
  const leak=structuredClone(currentDoc);
  leak.items.push({...duplicateItem,split:opposite,sourceGroupId:duplicateItem.designFamilyId,provenance:"declared",authorizationProvenance:"self-declared"});
  leak.registry.families[duplicateItem.designFamilyId]=opposite;
  leak.registryChecksum=registryChecksum(leak.registry);
  await assert.rejects(rpc("publish_verified_manifest",[B,E,OWNER,"owner",transactionHead,JSON.stringify(leak)]),/dataset_leakage/);
  const nextGallery=await rpc("publish_motif_gallery_snapshot",[B,OWNER,"owner",E]);
  const reset={...currentDoc,priorManifestId:null,gallerySnapshotId:nextGallery.id,galleryChecksum:nextGallery.checksum};
  await assert.rejects(rpc("publish_verified_manifest",[B,E,OWNER,"owner",null,JSON.stringify(reset)]),/registry_head_required/);
  await assert.rejects(c.query("delete from vision_eval_source_events"),/permission denied/);
  await c.query("reset role");
  await assert.rejects(c.query("update vision_motif_review_decisions set human_description='overwritten' where id=$1",[accepted.id]),/history_immutable/);
  await assert.rejects(c.query("truncate vision_motif_review_sessions cascade"),/history_immutable/);
  const after=await operationalSnapshot();
  assert.deepEqual(after,before,"Every commercial table retains complete row content, not only row counts");
  console.log(`PASS unchanged complete-row hashes across ${Object.keys(before).length} commercial tables (products/item_masters, sales/sale, purchase, production, inventory, accounting, Tally and bridge)`);
  for(const role of ["anon","authenticated"]){await c.query(`set role ${role}`);await assert.rejects(rpc("list_blinded_motif_references",[B,E,REVIEWER,"manager"]),/permission denied/);await assert.rejects(c.query("select * from vision_motif_review_decisions"),/permission denied/);await c.query("reset role");}
  const grants=await c.query("select c.relname,c.relrowsecurity,has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE') writes from pg_class c where c.relname=any($1::text[])",[["vision_motif_review_sessions","vision_motif_suggestion_exposures","vision_motif_review_decisions","vision_motif_review_adjudications","vision_eval_source_events"]]);
  assert.equal(grants.rows.length,5);assert.equal(grants.rows.every(row=>row.relrowsecurity&&!row.writes),true);
  console.log(`PASS ${migrations.length} integrated migrations + security baseline; fixture authorization, source removal accounting, immutable roster and source pins, novel provenance, business/branch isolation, append-only evidence, client role denial, no operational writes`);
  console.log("NOT RUN real-garment empirical evaluation; fixtures only. Controlled pilot remains BLOCKED.");
 }finally{await cluster.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
