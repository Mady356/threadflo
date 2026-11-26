/** Real PG17 timings with synthetic vectors and live, eligible fixture sources.
 * No merchant photographs, worker inference, recognition accuracy or hosted SLA. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {PLATFORM,migrationFiles,migrationText,startCluster} from './vision-real-schema-harness';

async function main(){
 const c=await startCluster('threadflo_phase7_scale');
 if(typeof c==='string'){console.log(`BLOCKED ${c}`);process.exitCode=2;return;}
 try{
  const q=async(sql:string,values:unknown[]=[]) => (await c.client.query(sql,values)).rows;
  await q(PLATFORM);for(const f of await migrationFiles(true))await q(await migrationText(f));
  const [B,G,E,U,P,A,S,L,O]=Array.from({length:9},()=>randomUUID()),sha='synthetic-phase7-scale-source';
  await q("insert into auth.users(id,email) values($1,'scale@fixture.invalid')",[U]);
  await q("insert into businesses(id,name) values($1,'Synthetic scale fixture')",[B]);
  await q("insert into business_groups(id,name,auth_business_id) values($1,'Synthetic scale fixture',$2)",[G,B]);
  await q("insert into company_entities(id,name,business_group_id) values($1,'Fixture branch',$2)",[E,G]);
  await q("insert into products(id,title,status,business_group_id,current_entity_id) values($1,'Synthetic scale source','active',$2,$3)",[P,G,E]);
  await q(`insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status,version,metadata,orientation)
   values($1,$2,$3,$4,'product','product',$5,'main',$6,'camera_still','fixture/scale',1000,'image/png','stored',1,$7,1)`,[A,B,U,E,P,randomUUID(),{original:{sha256:sha,width_px:800,height_px:1200}}]);
  await q("insert into vision_capture_sessions(id,business_id,user_id,entity_id,target_type,target_id,line_id,idempotency_key) values($1,$2,$3,$4,'product',$5,'main','phase7-scale-session')",[S,B,U,E,P]);
  await q("insert into vision_capture_session_assets(id,session_id,business_id,asset_id,view_role,generation,original_sha256,asset_version) values($1,$2,$3,$4,'motif_detail',1,$5,1)",[L,S,B,A,sha]);
  const grow=async(from:number,to:number)=>{
   await q(`insert into vision_region_observations(id,business_id,entity_id,target_type,target_id,line_id,session_id,asset_id,generation,asset_version,original_sha256,region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,review_status,revision,idempotency_key,created_by)
    select gen_random_uuid(),$1,$2,'product',$3,'main',$4,$5,1,1,$6,'motif','{"kind":"rectangle","x":0.1,"y":0.1,"width":0.2,"height":0.2}',800,1200,1,'image-normalized-v1','human','saved',1,'phase7-scale-region-'||n,$7 from generate_series($8::int,$9::int)n`,[B,E,P,S,A,sha,U,from,to]);
   await q(`insert into vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_verified,idempotency_key,created_by)
    select gen_random_uuid(),$1,$2,$3,$4,'product',o.id,1,$5,1,1,$6,o.geometry,'synthetic-crop-'||n,(select jsonb_agg(round((sin(n*0.37+i*0.31)+1.2)::numeric,4)) from generate_series(0,383)i),'synthetic-vector-'||n,'threadflo.dinov2-vits14-384','1.0.0','imagenet-resize-224-bicubic@1.0.0','bbox-crop-v1',384,'dinov2-worker',false,'phase7-scale-reference-'||n,$3
    from generate_series($7::int,$8::int)n join vision_region_observations o on o.business_id=$1 and o.idempotency_key='phase7-scale-region-'||n`,[B,E,U,S,A,sha,from,to]);
   await q(`insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision) select gen_random_uuid(),$1,$2,r.id,k,case k when 'usability' then 'usable' else 'include' end from vision_motif_references r,unnest(array['usability','inclusion'])k where r.business_id=$1 and not exists(select 1 from vision_motif_review_events e where e.reference_id=r.id)`,[B,U]);
  };
  await grow(1,10);
  const r=(await q("select * from vision_motif_references where business_id=$1 order by id limit 1",[B]))[0];
  // Query must use a different photograph: retrieval correctly excludes same-photo crops.
  const QA=randomUUID(),QS=randomUUID(),QO=randomUUID(),querySha='synthetic-phase7-independent-query';
  await q(`insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status,version,metadata,orientation)
   values($1,$2,$3,$4,'product','product',$5,'main',$6,'upload','fixture/query',1000,'image/png','stored',1,$7,1)`,[QA,B,U,E,P,randomUUID(),{original:{sha256:querySha,width_px:800,height_px:1200}}]);
  await q("insert into vision_capture_sessions(id,business_id,user_id,entity_id,target_type,target_id,line_id,idempotency_key) values($1,$2,$3,$4,'product',$5,'main','phase7-scale-query-session')",[QS,B,U,E,P]);
  await q("insert into vision_capture_session_assets(id,session_id,business_id,asset_id,view_role,generation,original_sha256,asset_version) values($1,$2,$3,$4,'motif_detail',1,$5,1)",[randomUUID(),QS,B,QA,querySha]);
  await q(`insert into vision_region_observations(id,business_id,entity_id,target_type,target_id,line_id,session_id,asset_id,generation,asset_version,original_sha256,region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,review_status,revision,idempotency_key,created_by)
   select $1,business_id,entity_id,target_type,target_id,line_id,$2,$3,1,1,$4,region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,'saved',1,'phase7-scale-query-region',created_by from vision_region_observations where id=$5`,[QO,QS,QA,querySha,r.observation_id]);
  // A stored synthetic feature enables the actual retrieval SQL; it has no measured worker execution.
  await q(`insert into visual_pipeline_runs(id,business_id,pipeline_version,status,lease_protocol,job_key,job_input,output)
   values($1,$2,'fixture-only','needs_review',1,$3,$4,$5)`,[O,B,`motif-feature:${QO}:1:threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1`,{kind:'motif_feature',observationId:QO,revision:1,sha256:querySha},{status:'extracted',vectorCanonical:JSON.stringify(r.vector)}]);
  const timed=async(fn:()=>Promise<unknown>)=>{const t=performance.now();const value=await fn();return {value,ms:Math.round(performance.now()-t)};};
  const results:unknown[]=[];let previous=10;let lastSnapshot:any;
  for(const size of [10,200,2000]){
   if(size>previous)await grow(previous+1,size);previous=size;
   const eligible=(await q("select count(*)::int n from vision_motif_references where business_id=$1 and motif_identity_evidence_eligible(business_id,entity_id,id)",[B]))[0].n;assert.equal(eligible,size);
   const pub=await timed(async()=> (await q("select publish_motif_gallery_snapshot($1,$2,'manager',$3) g",[B,U,E]))[0].g);lastSnapshot=pub.value;
   assert.equal(lastSnapshot.references.length,size);
   const samples:number[]=[];let candidates=0;
   for(let i=0;i<4;i++){
    const ret=await timed(async()=> (await q("select retrieve_motif_snapshot($1,$2,'manager',$3,$4,$5,$6) r",[B,U,E,lastSnapshot.id,QS,QO]))[0].r);
    assert.equal((ret.value as any).status,'candidates');candidates=(ret.value as any).candidates.length;assert.equal(candidates,5);samples.push(ret.ms);
   }
   const row={size,eligible,snapshotMs:pub.ms,retrievalMs:samples,candidates,evidence:'synthetic vectors; live source chain; native SQL'};results.push(row);console.log(JSON.stringify(row));
  }
  const clients=await Promise.all(Array.from({length:4},()=>c.connect()));
  const concurrent=await timed(()=>Promise.all(clients.map(async(client)=>{const actor=randomUUID();return client.query("select retrieve_motif_snapshot($1,$2,'manager',$3,$4,$5,$6) r",[B,actor,E,lastSnapshot.id,QS,QO]);})));
  assert.equal((concurrent.value as any[]).length,4);
  const frozen=JSON.stringify((await q("select document from vision_motif_gallery_snapshots where id=$1",[lastSnapshot.id]))[0].document);
  await q("update vision_motif_references set removed_at=clock_timestamp() where business_id=$1",[B]);
  const revoked=await timed(async()=> (await q("select retrieve_motif_snapshot($1,$2,'manager',$3,$4,$5,$6) r",[B,U,E,lastSnapshot.id,QS,QO]))[0].r);
  assert.deepEqual((revoked.value as any).candidates,[]);
  assert.equal(JSON.stringify((await q("select document from vision_motif_gallery_snapshots where id=$1",[lastSnapshot.id]))[0].document),frozen);
  const report={at:new Date().toISOString(),environment:'disposable PostgreSQL17.11; synthetic source and vectors; database timings only',results,concurrentFourQueriesMs:concurrent.ms,revoked2000RetrievalMs:revoked.ms,empiricalTesting:'NOT_RUN',accuracy:'NOT_EVALUATED — insufficient independently reviewed real-garment evidence'};
  await writeFile('docs/vision/phase7-scale-evidence.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
 }finally{await c.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
