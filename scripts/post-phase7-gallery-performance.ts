/** Disposable PG17 gallery measurements. Synthetic source chains/vectors, no images or model work.
 * This does not measure authentication, HTTP/Storage latency, recognition accuracy, or a hosted SLA. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import os from 'node:os';
import {PLATFORM, migrationFiles, migrationText, startCluster} from './vision-real-schema-harness';

const OUTPUT='docs/integration/evidence/gallery-performance.json';
const round=(n:number)=>Math.round(n*100)/100;
const stats=(values:number[])=>{
 const v=[...values].sort((a,b)=>a-b);
 const percentile=(p:number)=>v[Math.max(0,Math.ceil(v.length*p)-1)];
 return {samples:values,min:Math.min(...v),median:percentile(.5),p95:percentile(.95),max:Math.max(...v)};
};
const command=(file:string,args:string[])=>{try{return execFileSync(file,args,{encoding:'utf8',maxBuffer:2_000_000}).trim();}catch{return 'UNAVAILABLE';}};
const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const cpus=()=>os.cpus().map(c=>({...c.times}));
type CpuTimes=ReturnType<typeof cpus>;
const cpuDelta=(before:CpuTimes,after:CpuTimes)=>{
 let total=0,idle=0;
 after.forEach((c,i)=>{for(const key of Object.keys(c) as (keyof typeof c)[])total+=c[key]-before[i][key];idle+=c.idle-before[i].idle;});
 return round(total?100*idle/total:0);
};
const resources=(label:string)=>({label,at:new Date().toISOString(),loadAverage:os.loadavg(),freeMemoryBytes:os.freemem(),
 topCpuProcesses:command('ps',['-axo','pcpu=,pmem=,comm=','-r']).split('\n').slice(0,12).map(line=>{
  const match=line.trim().match(/^(\S+)\s+(\S+)\s+(.+)$/);return match?{cpuPercent:Number(match[1]),memoryPercent:Number(match[2]),executable:match[3].split('/').pop()}:line;
 }),vmStat:command('vm_stat',[])});

async function main(){
 const startedAt=new Date().toISOString();
 const cluster=await startCluster('threadflo_post_phase7_gallery');
 if(typeof cluster==='string'){
  await mkdir('docs/integration/evidence',{recursive:true});
  await writeFile(OUTPUT,JSON.stringify({at:startedAt,status:'BLOCKED',reason:cluster},null,2)+'\n');
  console.log(`BLOCKED ${cluster}`);process.exitCode=2;return;
 }
 const cpuSamples:{at:string,idlePercent:number,freeMemoryBytes:number,loadAverage:number[]}[]=[];
 let previousCpu=cpus();
 const sampler=setInterval(()=>{const current=cpus();cpuSamples.push({at:new Date().toISOString(),idlePercent:cpuDelta(previousCpu,current),freeMemoryBytes:os.freemem(),loadAverage:os.loadavg()});previousCpu=current;},1000);
 try{
  const q=async(sql:string,values:unknown[]=[]) => (await cluster.client.query(sql,values)).rows;
  const before=resources('before-migrations');
  await q(PLATFORM);
  const files=await migrationFiles(true);assert.equal(files.length,142);
  const migrationManifest=[];
  for(const file of files){const original=await readFile(file.url,'utf8');await q(await migrationText(file));migrationManifest.push({name:file.name,sha256:sha(original)});}
  const database=(await q(`select version() as version,current_setting('shared_buffers') as shared_buffers,current_setting('work_mem') as work_mem,current_setting('jit') as jit,current_setting('max_parallel_workers_per_gather') as max_parallel_workers_per_gather`))[0];
  const [B,G,E,U,P,QA,QS,QO]=Array.from({length:8},()=>randomUUID());
  const querySha='synthetic-post-phase7-query-photograph';
  await q("insert into auth.users(id,email) values($1,'gallery-benchmark@fixture.invalid')",[U]);
  await q("insert into businesses(id,name) values($1,'Synthetic gallery performance')",[B]);
  await q("insert into business_groups(id,name,auth_business_id) values($1,'Synthetic gallery performance',$2)",[G,B]);
  await q("insert into company_entities(id,name,business_group_id) values($1,'Synthetic gallery branch',$2)",[E,G]);
  await q("insert into products(id,title,status,business_group_id,current_entity_id) values($1,'Synthetic gallery fixture','active',$2,$3)",[P,G,E]);
  await q('create temporary table source_map(n integer primary key,asset_id uuid,session_id uuid,observation_id uuid,sha text)');
  const grow=async(from:number,to:number)=>{
   await q("insert into source_map select n,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'synthetic-post-phase7-source-photo-'||n from generate_series($1::integer,$2::integer)n",[from,to]);
   await q(`insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status,version,metadata,orientation)
    select m.asset_id,$1,$2,$3,'product','product',$4,'main',gen_random_uuid(),'upload','fixture/gallery/'||m.n,1000,'image/png','stored',1,jsonb_build_object('original',jsonb_build_object('sha256',m.sha,'width_px',800,'height_px',1200)),1 from source_map m where m.n between $5 and $6`,[B,U,E,P,from,to]);
   await q(`insert into vision_capture_sessions(id,business_id,user_id,entity_id,target_type,target_id,line_id,idempotency_key)
    select session_id,$1,$2,$3,'product',$4,'main','gallery-source-session-'||n from source_map where n between $5 and $6`,[B,U,E,P,from,to]);
   await q(`insert into vision_capture_session_assets(id,session_id,business_id,asset_id,view_role,generation,original_sha256,asset_version)
    select gen_random_uuid(),session_id,$1,asset_id,'motif_detail',1,sha,1 from source_map where n between $2 and $3`,[B,from,to]);
   await q(`insert into vision_region_observations(id,business_id,entity_id,target_type,target_id,line_id,session_id,asset_id,generation,asset_version,original_sha256,region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,review_status,revision,idempotency_key,created_by)
    select observation_id,$1,$2,'product',$3,'main',session_id,asset_id,1,1,sha,'motif','{"kind":"rectangle","x":0.1,"y":0.1,"width":0.2,"height":0.2}',800,1200,1,'image-normalized-v1','human','saved',1,'gallery-region-'||n,$4 from source_map where n between $5 and $6`,[B,E,P,U,from,to]);
   await q(`insert into vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_verified,idempotency_key,created_by)
    select gen_random_uuid(),$1,$2,$3,m.session_id,'product',m.observation_id,1,m.asset_id,1,1,m.sha,o.geometry,'synthetic-crop-'||n,(select jsonb_agg(round((sin(n*0.37+i*0.31)+1.2)::numeric,4)) from generate_series(0,383)i),'synthetic-vector-'||n,'threadflo.dinov2-vits14-384','1.0.0','imagenet-resize-224-bicubic@1.0.0','bbox-crop-v1',384,'dinov2-worker',false,'gallery-reference-'||n,$3 from source_map m join vision_region_observations o on o.id=m.observation_id where n between $4 and $5`,[B,E,U,from,to]);
   await q(`insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision)
    select gen_random_uuid(),$1,$2,r.id,k,case k when 'usability' then 'usable' else 'include' end from vision_motif_references r,unnest(array['usability','inclusion'])k where r.business_id=$1 and not exists(select 1 from vision_motif_review_events e where e.reference_id=r.id)`,[B,U]);
  };
  await grow(1,10);
  const reference=(await q('select * from vision_motif_references where business_id=$1 order by id limit 1',[B]))[0];
  await q(`insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status,version,metadata,orientation)
   values($1,$2,$3,$4,'product','product',$5,'main',$6,'upload','fixture/gallery/query',1000,'image/png','stored',1,$7,1)`,[QA,B,U,E,P,randomUUID(),{original:{sha256:querySha,width_px:800,height_px:1200}}]);
  await q("insert into vision_capture_sessions(id,business_id,user_id,entity_id,target_type,target_id,line_id,idempotency_key) values($1,$2,$3,$4,'product',$5,'main','gallery-query-session')",[QS,B,U,E,P]);
  await q("insert into vision_capture_session_assets(id,session_id,business_id,asset_id,view_role,generation,original_sha256,asset_version) values($1,$2,$3,$4,'motif_detail',1,$5,1)",[randomUUID(),QS,B,QA,querySha]);
  await q(`insert into vision_region_observations(id,business_id,entity_id,target_type,target_id,line_id,session_id,asset_id,generation,asset_version,original_sha256,region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,review_status,revision,idempotency_key,created_by)
   select $1,business_id,entity_id,target_type,target_id,line_id,$2,$3,1,1,$4,region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,'saved',1,'gallery-query-region',created_by from vision_region_observations where id=$5`,[QO,QS,QA,querySha,reference.observation_id]);
  await q(`insert into visual_pipeline_runs(id,business_id,pipeline_version,status,lease_protocol,job_key,job_input,output)
   values($1,$2,'synthetic-performance-only','needs_review',1,$3,$4,$5)`,[randomUUID(),B,`motif-feature:${QO}:1:threadflo.dinov2-vits14-384@1.0.0:imagenet-resize-224-bicubic@1.0.0:bbox-crop-v1`,{kind:'motif_feature',observationId:QO,revision:1,sha256:querySha},{status:'extracted',vectorCanonical:JSON.stringify(reference.vector)}]);
  const timed=async<T>(fn:()=>Promise<T>)=>{const begin=performance.now();const value=await fn();return {value,ms:round(performance.now()-begin)};};
  const retrieveSql="select retrieve_motif_snapshot($1,$2,'manager',$3,$4,$5,$6) r";
  const publishSql="select publish_motif_gallery_snapshot($1,$2,'manager',$3) g";
  const results=[];let previous=10;let snapshot:any;
  const checkpoints=[resources('before-timed-samples')];
  for(const size of [10,200,2000]){
   if(size>previous)await grow(previous+1,size);previous=size;
   await q('analyze');
   const eligible=(await q('select count(*)::integer n from vision_motif_references where business_id=$1 and motif_identity_evidence_eligible(business_id,entity_id,id)',[B]))[0].n;assert.equal(eligible,size);
   const publication=await timed(async()=>(await q(publishSql,[B,U,E]))[0].g);snapshot=publication.value;assert.equal(snapshot.references.length,size);
   const publicationRepeat=[];
   for(let i=0;i<4;i++){const repeat=await timed(async()=>(await q(publishSql,[B,U,E]))[0].g);assert.equal(repeat.value.id,snapshot.id);publicationRepeat.push(repeat.ms);}
   const first=await timed(async()=>(await q(retrieveSql,[B,U,E,snapshot.id,QS,QO]))[0].r);assert.equal(first.value.candidates.length,5);
   const samples=[];
   for(let i=0;i<12;i++){
    const retrieval=await timed(async()=>(await q(retrieveSql,[B,U,E,snapshot.id,QS,QO]))[0].r);
    assert.equal(retrieval.value.status,'candidates');assert.equal(retrieval.value.candidates.length,5);assert.equal(retrieval.value.identityAccepted,false);samples.push(retrieval.ms);
   }
   const row={size,eligible,firstPublicationMs:publication.ms,repeatedIdempotentPublicationMs:stats(publicationRepeat),firstRetrievalMs:first.ms,warmRetrievalMs:stats(samples),candidates:5};results.push(row);console.log(JSON.stringify(row));checkpoints.push(resources(`after-size-${size}`));
  }
  const clients=await Promise.all(Array.from({length:4},()=>cluster.connect()));
  const concurrentRounds=[];
  for(let roundIndex=0;roundIndex<3;roundIndex++){
   const batch=await timed(()=>Promise.all(clients.map(async client=>{const one=await timed(()=>client.query(retrieveSql,[B,randomUUID(),E,snapshot.id,QS,QO]));assert.equal(one.value.rows[0].r.candidates.length,5);return one.ms;})));
   concurrentRounds.push({wallMs:batch.ms,individualMs:batch.value});
  }
  const functionDefinitions=(await q(`select p.oid::regprocedure::text as signature,pg_get_functiondef(p.oid) as definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('retrieve_motif_snapshot','retrieve_motif_snapshot_phase7_previous','publish_motif_gallery_snapshot','motif_identity_evidence_eligible') order by signature`));
  const previousDefinition=functionDefinitions.find(row=>row.signature.startsWith('retrieve_motif_snapshot_phase7_previous('))?.definition as string;
  assert.ok(previousDefinition);
  // Extract the exact installed ranking SELECT, preserving all live-source filters and JSON cosine work.
  let scoringSql=previousDefinition.slice(previousDefinition.indexOf('with allowed as ('),previousDefinition.indexOf('return jsonb_build_object',previousDefinition.indexOf('with allowed as ('))).trim();
  assert.ok(scoringSql.startsWith('with allowed as ('));
  scoringSql=scoringSql.replace(/\binto result\b/,'').replaceAll('snapshot_row.document','$1::jsonb').replaceAll('observation.original_sha256','$5::text').replaceAll('observation.asset_id','$4::uuid').replaceAll('observation.id','$6::uuid').replace(/\bp_business\b/g,'$2::uuid').replace(/\bp_entity\b/g,'$3::uuid').replace(/\bquery_vector\b/g,'$7::jsonb');
  const scoringParameters=[snapshot,B,E,QA,querySha,QO,JSON.stringify(reference.vector)];
  const scoringRows=await q(scoringSql,scoringParameters);
  const scoringCandidates=Object.values(scoringRows[0])[0];
  assert.deepEqual(scoringCandidates,(await q(retrieveSql,[B,U,E,snapshot.id,QS,QO]))[0].r.candidates);
  const scoringPlan=(await q('explain (analyze,buffers,format json) '+scoringSql,scoringParameters))[0]['QUERY PLAN'];
  const wrapperPlan=(await q('explain (analyze,buffers,format json) '+retrieveSql,[B,U,E,snapshot.id,QS,QO]))[0]['QUERY PLAN'];
  const frozen=JSON.stringify((await q('select document from vision_motif_gallery_snapshots where id=$1',[snapshot.id]))[0].document);
  const referenceCountBefore=(await q('select count(*)::int n from vision_motif_references where business_id=$1',[B]))[0].n;
  const revocation=await timed(()=>q('update vision_motif_references set removed_at=clock_timestamp() where business_id=$1',[B]));
  const revokedSamples=[];
  for(let i=0;i<12;i++){const retrieval=await timed(async()=>(await q(retrieveSql,[B,U,E,snapshot.id,QS,QO]))[0].r);assert.deepEqual(retrieval.value.candidates,[]);assert.equal(retrieval.value.status,'no_reliable_match');revokedSamples.push(retrieval.ms);}
  assert.equal(JSON.stringify((await q('select document from vision_motif_gallery_snapshots where id=$1',[snapshot.id]))[0].document),frozen);
  assert.equal((await q('select count(*)::int n from vision_motif_references where business_id=$1',[B]))[0].n,referenceCountBefore);
  const revokedSnapshot=await timed(async()=>(await q(publishSql,[B,U,E]))[0].g);assert.equal(revokedSnapshot.value.references.length,0);
  checkpoints.push(resources('after-timed-samples'));
  clearInterval(sampler);
  const idle=cpuSamples.map(sample=>sample.idlePercent);
  const report={status:'PASS',startedAt,finishedAt:new Date().toISOString(),testedCommit:command('git',['rev-parse','HEAD']),runnerSha256:sha(await readFile('scripts/post-phase7-gallery-performance.ts','utf8')),command:'PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/post-phase7-gallery-performance.ts',
   environment:{os:`${os.type()} ${os.release()} ${os.arch()}`,machineModel:command('sysctl',['-n','hw.model']),logicalCpus:os.cpus().length,totalMemoryBytes:os.totalmem(),node:process.version,database,platformLimit:'Native harness provides Supabase auth/storage stubs and real[] stand-in for unrelated 016 pgvector column; gallery scoring itself uses the unmodified JSONB SQL, not pgvector.',network:'loopback only; disposable cluster removed in finally',databaseActor:'postgres; SQL function paths, not JWT/RLS/browser latency',source:'synthetic metadata and 384-dimensional vectors, 2000 distinct source photographs/sessions/regions; no photograph bytes or model inference',cache:'ANALYZE after each growth; first retrieval plus 12 warm reads; cache not flushed; first SQL access is not an OS cold-cache claim'},
   migrationCount:files.length,migrationManifestSha256:sha(JSON.stringify(migrationManifest)),migrationManifest,results,concurrentFourClients:{gallerySize:2000,rounds:concurrentRounds,distinctActors:true,sameQueryPhotograph:true,limitation:'Same-query exposure advisory-lock key includes actor, so distinct actors model four independent employees; same-actor serialization not measured.'},
   revocation:{referenceCount:referenceCountBefore,softRemovalUpdateMs:revocation.ms,retrievalMs:stats(revokedSamples),historicalSnapshotUnchanged:true,referenceRowsPreserved:true,newPublicationMs:revokedSnapshot.ms,newPublicationMembers:0},
   resourceObservation:{before,checkpoints,cpuSamples,idlePercent:idle.length?stats(idle):null,limitation:'Desktop background processes remain. CPU aggregate and load averages are observations, not isolation guarantees. No production extrapolation.'},
   plans:{scoringPlanFile:'gallery-performance-scoring-plan.json',wrapperPlanFile:'gallery-performance-wrapper-plan.json',scoringSqlFile:'gallery-performance-scoring.sql',note:'Scoring SELECT extracted from installed previous function and checked for identical candidate JSON. EXPLAIN instruments this scoring query; called eligibility PL/pgSQL internals remain opaque. Wrapper Result node is not a complete internal SQL plan.'},
   functionDefinitions: functionDefinitions.map(row=>({signature:row.signature,sha256:sha(row.definition)})),empiricalTesting:'NOT_RUN',accuracy:'NOT_EVALUATED — insufficient independently reviewed real-garment evidence',productionSla:'NOT_ESTABLISHED',independentlyRerun:false};
  await mkdir('docs/integration/evidence',{recursive:true});
  await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');
  await writeFile('docs/integration/evidence/gallery-performance-scoring-plan.json',JSON.stringify(scoringPlan,null,2)+'\n');
  await writeFile('docs/integration/evidence/gallery-performance-wrapper-plan.json',JSON.stringify(wrapperPlan,null,2)+'\n');
  await writeFile('docs/integration/evidence/gallery-performance-scoring.sql',scoringSql+'\n');
  console.log(JSON.stringify({status:report.status,results,concurrentFourClients:report.concurrentFourClients,revocation:report.revocation,cpuIdle:report.resourceObservation.idlePercent}));
 }finally{clearInterval(sampler);await cluster.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
