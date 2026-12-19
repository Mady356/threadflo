import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { artifactFor, CreativeError, retain, transaction, type Project } from "./store";
import { privateCreativeStorage, type AssetKey } from "./autonomous-storage";

type DB=Pool|PoolClient;
type Access="read"|"write"|"delete";
export type ObjectStorage=ReturnType<typeof privateCreativeStorage>;
export type ObjectFactory=(backend:string,authorize:(key:AssetKey,action:Access)=>Promise<void>)=>ObjectStorage;
type Asset=Awaited<ReturnType<typeof artifactFor>>;
const schema="intelligence_creative";
const limit=18_000_000;
const digest=(data:Buffer)=>createHash("sha256").update(data).digest("hex");
function artifactIdentity(project:string,run:unknown,kind:string,position:unknown,bytes:Buffer) {
  const seed=createHash("sha256").update(JSON.stringify([project,run,kind,position,digest(bytes)])).digest("hex");
  return `${seed.slice(0,8)}-${seed.slice(8,12)}-5${seed.slice(13,16)}-8${seed.slice(17,20)}-${seed.slice(20,32)}`;
}
const classes=["photo","logo","reference_clip","audio"];

export function configuredPilotObjects(backend:string,authorize:(key:AssetKey,action:Access)=>Promise<void>) {
  if (backend!=="supabase-private") throw new CreativeError("The approved private storage backend is unavailable.",503);
  const url=process.env.THREADFLO_AD_STORAGE_URL, key=process.env.THREADFLO_AD_STORAGE_KEY;
  if (!url || !key || !/^https:\/\/[^/?#]+$/.test(url))
    throw new CreativeError("Configure the private advertising storage account on the server.",503);
  return privateCreativeStorage(createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}).storage,authorize);
}

export function pilotAssets(pool:Pool,project:Project,backend:string,factory:ObjectFactory,authorize:()=>Promise<void>) {
  async function metadata(db:DB,id:string) {
    const {rows:[row]}=await db.query<Omit<Asset,"bytes">&{backend:string|null;size:number|null;digest:string|null;revoked:boolean}>(`
      select a.id,a.kind,a.sha256,a.mime,a.lineage,a.lineage ? 'revokedAt' revoked,o.backend,o.size,o.digest
      from ${schema}.artifacts a left join ${schema}.ad_pilot_objects o on o.artifact=a.id where a.project=$1 and a.id=$2`,[project.id,id]);
    if (!row || row.revoked || (row.backend && (row.backend!==backend || row.digest!==row.sha256 || !row.size || row.size>limit)))
      throw new CreativeError("Private creative artifact unavailable.",404);
    return row;
  }
  const identity=(row:{id:string;sha256:string}):AssetKey=>({business:project.business,project:project.id,artifact:row.id,sha256:row.sha256});
  function store(db:DB) {
    return factory(backend,async (key,action)=>{
      await authorize();
      if (key.business!==project.business || key.project!==project.id) throw new CreativeError("Private artifact scope changed.",403);
      const row=await metadata(db,key.artifact);
      if (row.sha256!==key.sha256 || (action==="read" && !row.backend)) throw new CreativeError("Private artifact binding changed.",409);
    });
  }
  async function promote(db:PoolClient,asset:Asset) {
    const row=await metadata(db,asset.id);
    if (row.backend) return;
    if (!asset.bytes.length || asset.bytes.length>limit || digest(asset.bytes)!==asset.sha256)
      throw new CreativeError("Invalid staged artifact payload.",409);
    // Existing staging remains intact if the external write or its verification fails.
    const objects=store(db), key=identity(asset);
    await objects.store(key,asset.bytes,asset.mime);
    await db.query(`insert into ${schema}.ad_pilot_objects(artifact,backend,size,digest) values($1,$2,$3,$4)
      on conflict(artifact) do nothing`,[asset.id,backend,asset.bytes.length,asset.sha256]);
    const bytes=await objects.read(key);
    if (digest(bytes)!==asset.sha256 || bytes.length!==asset.bytes.length)
      throw new CreativeError("Private artifact could not be verified.",409);
    await db.query(`delete from ${schema}.artifact_payloads where artifact=$1`,[asset.id]);
  }
  return {
    async read(id:string,migrate=false) {
      await authorize();
      let row=await metadata(pool,id);
      if (!row.backend && migrate) {
        await transaction(pool,async db=>{
          await db.query(`select id from ${schema}.artifacts where project=$1 and id=$2 for update`,[project.id,id]);
          if (!(await metadata(db,id)).backend) await promote(db,await artifactFor(db,project.id,id));
        });
        row=await metadata(pool,id);
      }
      if (!row.backend) return artifactFor(pool,project.id,id);
      const bytes=await store(pool).read(identity(row));
      if (bytes.length!==row.size || digest(bytes)!==row.sha256) throw new CreativeError("Private artifact content changed.",409);
      return {id:row.id,kind:row.kind,sha256:row.sha256,mime:row.mime,lineage:row.lineage,bytes};
    },
    async temporaryAccess(id:string) {
      await authorize();
      const row=await metadata(pool,id);
      return store(pool).temporaryAccess(identity(row));
    },
    async retain(db:PoolClient,task:string|null,file:Parameters<typeof retain>[3]) {
      if (typeof file.lineage.run!=="string") throw new CreativeError("The artifact requires an immutable production run.",409);
      const id=await retain(db,project.id,task,file,artifactIdentity(project.id,file.lineage.run,file.kind,file.lineage.position,file.bytes));
      const row=await metadata(db,id);
      await promote(db,{...row,bytes:file.bytes});
      return id;
    },
    async purgeAbandoned(days:number) {
      // Mark-and-delete while retaining lineage. A failed deletion can be retried.
      if (!Number.isInteger(days) || days<1 || days>3650) throw new CreativeError("Select a configured retention period.");
      const {rows}=await pool.query<{id:string}>(`select a.id from ${schema}.artifacts a join ${schema}.ad_pilot_objects o on o.artifact=a.id
        join ${schema}.ad_runs r on r.id::text=a.lineage->>'run' and r.project=a.project
        where a.project=$1 and a.task is null and a.kind in ('candidate','support_clip')
        and r.status in ('failed','cancelled') and r.created_at<now()-$2::int*interval '1 day'
        and not exists(select 1 from ${schema}.ad_scenes s join ${schema}.ad_runs other on s.run=other.id where other.id<>r.id
          and other.status not in ('cancelled','failed') and (s.artifact=a.id or s.clip=a.id)) limit 100`,[project.id,days]);
      for (const {id} of rows) await transaction(pool,async db=>{
        const row=await metadata(db,id);
        if (row.backend && !classes.includes(row.kind)) {
          await store(db).remove(identity(row));
          await db.query(`delete from ${schema}.ad_pilot_objects where artifact=$1`,[id]);
        }
      });
      return rows.length;
    },
  };
}
export type PilotAssets=ReturnType<typeof pilotAssets>;

export async function pilotAssetFor(pool:Pool,project:Project,id:string,authorize:()=>Promise<void>) {
  if (project.fixture) return artifactFor(pool,project.id,id);
  const {rows:[row]}=await pool.query<{backend:string}>(`select o.backend from ${schema}.ad_pilot_objects o
    join ${schema}.artifacts a on a.id=o.artifact where a.project=$1 and o.artifact=$2`,[project.id,id]);
  return row?pilotAssets(pool,project,row.backend,configuredPilotObjects,authorize).read(id):artifactFor(pool,project.id,id);
}
