import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";

// Engineering records only; no merchant source bytes, real model inference or empirical labels.
export const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
export const B=id(1), B2=id(2), G=id(3), E=id(4), E2=id(5), OWNER=id(10), REVIEWER=id(11), REVIEWER2=id(12), ADJUDICATOR=id(13), P1=id(20);
export const GEOMETRY={kind:"rectangle",x:0.1,y:0.1,width:0.2,height:0.2};
export async function seedPhase7Fixture(client: pg.Client) {
 await client.query("insert into auth.users(id,email) select u,u::text||'@phase7.synthetic.test' from unnest($1::uuid[]) u",[[OWNER,REVIEWER,REVIEWER2,ADJUDICATOR]]);
 await client.query("insert into businesses(id,name) values($1,'Phase 7 engineering fixture'),($2,'Other fixture')",[B,B2]);
 await client.query("insert into business_groups(id,name) values($1,'Synthetic group')",[G]);
 await client.query("insert into company_entities(id,name,business_group_id) values($1,'Synthetic branch',$3),($2,'Other branch',$3)",[E,E2,G]);
 await client.query("insert into products(id,title,status,business_group_id,current_entity_id,category,metadata) values($1,'Synthetic fixture saree','active',$2,$3,'saree','{}')",[P1,G,E]);
}
export async function seedPhase7Reference(client: pg.Client,n: number,options: {photoSha?:string; reviewed?:boolean; business?:string; entity?:string; pinnedCheckpoint?:boolean}={}) {
 const business=options.business||B,entity=options.entity||E;
 const [reference,session,asset,link,observation,job]=[id(n),id(n+1),id(n+2),id(n+3),id(n+4),id(n+5)];
 const sha=options.photoSha||createHash("sha256").update(`fixture-photo-${n}`).digest("hex");
 const vector=Array.from({length:384},(_,index)=>Number((Math.sin(n*0.07+index*0.31)+1.2).toFixed(4)));
 const vectorSha=createHash("sha256").update(JSON.stringify(vector)).digest("hex");
 await client.query(`insert into capture_assets(id,business_id,user_id,entity_id,mode,target_type,target_id,line_id,page_id,capture_method,original_path,expected_size,expected_mime,status,version,metadata,orientation)
  values($1,$2,$3,$4,'product','product',$5,'main',$6,'upload',$7,1000,'image/jpeg','stored',1,$8,1)`,[asset,business,OWNER,entity,P1,randomUUID(),`synthetic-phase7/${asset}`,JSON.stringify({original:{sha256:sha,width_px:1200,height_px:800}})]);
 await client.query(`insert into vision_capture_sessions(id,business_id,user_id,entity_id,target_type,target_id,line_id,workflow,idempotency_key)
  values($1,$2,$3,$4,'product',$5,'main','capturing',$6)`,[session,business,OWNER,entity,P1,`synthetic-session-${n}`]);
 await client.query(`insert into vision_capture_session_assets(id,session_id,business_id,asset_id,view_role,generation,asset_version,original_sha256)
  values($1,$2,$3,$4,'motif_detail',1,1,$5)`,[link,session,business,asset,sha]);
 await client.query(`insert into vision_region_observations(id,business_id,entity_id,target_type,target_id,line_id,session_id,asset_id,generation,asset_version,original_sha256,region_type,geometry,image_width,image_height,orientation,coordinate_space,annotation_source,review_status,revision,idempotency_key,created_by)
  values($1,$2,$3,'product',$4,'main',$5,$6,1,1,$7,'motif',$8,1200,800,1,'image-normalized-v1','human','saved',1,$9,$10)`,[observation,business,entity,P1,session,asset,sha,JSON.stringify(GEOMETRY),`synthetic-observation-${n}`,OWNER]);
 await client.query(`insert into vision_motif_references(id,business_id,entity_id,owner_id,session_id,target_type,observation_id,revision,asset_id,generation,asset_version,original_sha256,geometry,crop_sha256,vector,vector_sha256,model_id,model_version,preprocessing,recipe,dimension,source,checkpoint_verified,checkpoint_sha256,idempotency_key,created_by)
  values($1,$2,$3,$4,$5,'product',$6,1,$7,1,1,$8,$9,$10,$11,$12,'threadflo.dinov2-vits14-384','1.0.0','imagenet-resize-224-bicubic@1.0.0','bbox-crop-v1',384,'dinov2-worker',$14,$15,$13,$4)`,[reference,business,entity,OWNER,session,observation,asset,sha,JSON.stringify(GEOMETRY),createHash("sha256").update(`crop-${n}`).digest("hex"),JSON.stringify(vector),vectorSha,`synthetic-ref-${n}`,options.pinnedCheckpoint===true,options.pinnedCheckpoint ? "b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9" : null]);
 if(options.reviewed!==false) for(const [kind,decision] of [["usability","usable"],["inclusion","include"]]) await client.query("insert into vision_motif_review_events(id,business_id,actor_id,reference_id,kind,decision) values($1,$2,$3,$4,$5,$6)",[randomUUID(),business,OWNER,reference,kind,decision]);
 return {reference,session,asset,link,observation,job,sha,vector,vectorSha,business,entity};
}
