import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CreativeError, projectFor, transaction, type CreativeOwner } from "./store";

const limit=18_000_000;
const digest=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export type AssetKey={business:string;project:string;artifact:string;sha256:string};
type Authorize=(key:AssetKey,action:"read"|"write"|"delete")=>Promise<void>;

/** Private Supabase bucket. Only the authorised server adapter has object credentials.
 * Callers must bind key and action to current tenant, project and artifact metadata. */
export function privateCreativeStorage(storage:SupabaseClient["storage"],authorize:Authorize) {
  const bucket=storage.from("threadflo-creative-private");
  async function readBounded(object:string,maximum=limit) {
    const download=bucket.download(object);
    if (typeof download.asStream==="function") {
      const {data,error}=await download.asStream();
      if (error || !data) throw new CreativeError("Private artifact unavailable.",404);
      const reader=data.getReader(),chunks:Uint8Array[]=[];
      let size=0;
      try {
        for (;;) {
          const {done,value}=await reader.read();
          if (done) break;
          size+=value.length;
          if (size>maximum) {await reader.cancel(); throw new CreativeError("Private artifact exceeded its storage bound.",409);}
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      if (!size) throw new CreativeError("Private artifact unavailable.",404);
      return Buffer.concat(chunks);
    }
    const {data,error}=await download;
    if (error || !data || !data.size || data.size>maximum) throw new CreativeError("Private artifact unavailable.",404);
    return Buffer.from(await data.arrayBuffer());
  }
  function path(key:AssetKey) {
    if (![key.business,key.project,key.artifact].every(value=>uuid.test(value)) || !/^[a-f\d]{64}$/.test(key.sha256))
      throw new CreativeError("Invalid creative artifact identity.");
    return [key.business,key.project,key.artifact,key.sha256].join("/");
  }
  return {
    async store(key:AssetKey,bytes:Buffer,mime:string) {
      const object=path(key);
      await authorize(key,"write");
      if (!bytes.length || bytes.length>limit || digest(bytes)!==key.sha256 || !/^(image\/(png|jpeg|webp)|video\/mp4|audio\/wav)$/.test(mime))
        throw new CreativeError("Invalid creative artifact payload.");
      const {error}=await bucket.upload(object,bytes,{contentType:mime,upsert:false,cacheControl:"60"});
      if (error) {
        // A lost successful upload can be retried without replacing the original.
        const existing=await readBounded(object,bytes.length).catch(()=>null);
        if (!existing || existing.length!==bytes.length || digest(existing)!==key.sha256)
          throw new CreativeError("Private artifact storage is unavailable.",503);
      }
    },
    async read(key:AssetKey) {
      const object=path(key);
      await authorize(key,"read");
      const bytes=await readBounded(object);
      if (digest(bytes)!==key.sha256) throw new CreativeError("Private artifact digest mismatch.",409);
      return bytes;
    },
    async temporaryAccess(key:AssetKey) {
      const object=path(key);
      await authorize(key,"read");
      const {data,error}=await bucket.createSignedUrl(object,60);
      if (error || !data?.signedUrl) throw new CreativeError("Private artifact unavailable.",404);
      return data.signedUrl;
    },
    async remove(key:AssetKey) {
      const object=path(key);
      await authorize(key,"delete");
      const {error}=await bucket.remove([object]);
      if (error) throw new CreativeError("Private artifact deletion could not be confirmed.",503);
    },
  };
}

/** Remove payloads from old abandoned runs only. Keep lineage and monetary evidence. */
export async function expireUnfinishedCreativePayloads(db:Pool,owner:CreativeOwner,id:string,days=30) {
  if (!Number.isInteger(days) || days<1 || days>3650) throw new CreativeError("Invalid artifact retention period.");
  return transaction(db,async client=>{
    await projectFor(client,owner,id,true);
    const {rowCount}=await client.query(`delete from intelligence_creative.artifact_payloads p
      using intelligence_creative.artifacts a,intelligence_creative.ad_runs r
      where a.id=p.artifact and a.project=$1 and r.project=$1 and a.lineage->>'run'=r.id::text
      and r.status in ('failed','cancelled') and r.created_at<now()-$2::int*interval '1 day'
      and a.task is null and a.kind in ('candidate','support_clip')
      and not exists (select 1 from intelligence_creative.ad_scenes s join intelligence_creative.ad_runs other on s.run=other.id
        where other.id<>r.id and other.status not in ('failed','cancelled') and (s.artifact=a.id or s.clip=a.id))`,[id,days]);
    await client.query(`update intelligence_creative.ad_operations o set result=null
      from intelligence_creative.ad_runs r where r.id=o.run and r.project=$1 and r.status in ('failed','cancelled')
      and r.created_at<now()-$2::int*interval '1 day' and (o.name like 'image-%' or o.name like 'clip-%')`,[id,days]);
    return rowCount??0;
  });
}
