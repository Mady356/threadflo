import { createHash } from "node:crypto";
import type { Search, Source } from "./autonomous-plan";

const endpoint="https://www.googleapis.com/youtube/v3/search";
const clean=(value:unknown,max:number)=>typeof value==="string"
  ?value.replace(/<[^>]*>/g," ").replace(/[\u0000-\u001f]/g," ").replace(/\s+/g," ").trim().split(" ").slice(0,22).join(" ").slice(0,max):"";

/** Public video metadata only. The transport supplies the approved server API key. */
export async function youtubeResearch(search:Search,now:string,transport:typeof fetch):Promise<Source[]> {
  const url=new URL(endpoint);
  url.search=new URLSearchParams({part:"snippet",type:"video",maxResults:"3",safeSearch:"strict",
    q:search.query+" product styling",fields:"items(id/videoId,snippet(title,description,publishedAt))"}).toString();
  const res=await transport(url,{redirect:"error",signal:AbortSignal.timeout(8_000)});
  if (!res.ok || !res.body) throw Error("Public creative discovery is unavailable.");
  const reader=res.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.length;
      if (size>128_000) {await reader.cancel(); throw Error("Public creative evidence exceeded its response bound.");}
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const {items}=JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!Array.isArray(items)) throw Error("Unexpected public creative evidence.");
  return items.slice(0,3).flatMap(item=>{
    const videoId=item?.id?.videoId, title=clean(item?.snippet?.title,100);
    if (typeof videoId!=="string" || !/^[\w-]{11}$/.test(videoId) || !title) return [];
    const date=item.snippet?.publishedAt;
    return [{id:createHash("sha256").update("youtube:"+videoId).digest("hex").slice(0,14),tool:search.tool,
      question:search.question,operation:"YouTube Data API search.list",identity:title,url:`https://www.youtube.com/watch?v=${videoId}`,
      observedAt:typeof date==="string" && Number.isFinite(Date.parse(date))?new Date(date).toISOString():null,
      retrievedAt:now,summary:clean(item.snippet?.description,180)||title,
      limitation:"Public video metadata only. Advertiser identity, paid delivery, customer sentiment and performance are unverified."}];
  });
}
