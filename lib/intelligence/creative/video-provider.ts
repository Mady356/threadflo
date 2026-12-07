export type VideoRequest = { id:string; image:Buffer; prompt:string };
export type VideoProgress = {state:"waiting"|"failed"} | {state:"returned"; url:string};
export interface VideoProvider {
  id: string;
  submit(input:VideoRequest):Promise<string>;
  poll(id:string):Promise<VideoProgress>;
  fetchVideo?(url:string):Promise<Buffer>;
}
const base = "https://api.dev.runwayml.com/v1";
const jobId = /^[a-z\d-]{1,100}$/i;

async function boundedBytes(res:Response, limit:number) {
  if (!res.ok || !res.body) throw Error("Provider response unavailable.");
  const reader = res.body.getReader();
  const chunks:Uint8Array[] = [];
  let size=0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size>limit) { await reader.cancel(); throw Error("Provider response exceeds the configured limit."); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}

/** Provisional contract. The isolated worker registers fixture providers only. */
export function runwayClip(key:string, approvedOutputHosts:readonly string[], transport:typeof fetch=fetch):VideoProvider {
  if (!key.trim()) throw Error("A separate video provider credential is required.");
  const request = (path:string, init?:RequestInit) => transport(base+path,{...init,redirect:"error",
    signal:AbortSignal.timeout(20_000),headers:{Authorization:`Bearer ${key}`,"Content-Type":"application/json","X-Runway-Version":"2024-11-06"}});
  return {
    id:"runway-gen4.5",
    async submit(input) {
      if (!input.image.length || input.image.length>3_000_000 || !input.prompt.trim() || input.prompt.length>500) throw Error("Video reference exceeds its approved bounds.");
      const res = await request("/image_to_video",{method:"POST",body:JSON.stringify({model:"gen4.5",
        promptImage:`data:image/png;base64,${input.image.toString("base64")}`,promptText:input.prompt,ratio:"1280:720",duration:4})});
      const json = JSON.parse((await boundedBytes(res,100_000)).toString());
      if (typeof json.id!=="string" || !jobId.test(json.id)) throw Error("Video submission outcome is uncertain.");
      return json.id;
    },
    async poll(id) {
      if (!jobId.test(id)) throw Error("Invalid video job identifier.");
      const json = JSON.parse((await boundedBytes(await request(`/tasks/${id}`),100_000)).toString());
      if (["PENDING","THROTTLED","RUNNING"].includes(json.status)) return {state:"waiting"};
      if (["FAILED","CANCELED"].includes(json.status)) return {state:"failed"};
      if (json.status==="SUCCEEDED" && Array.isArray(json.output) && json.output.length===1 && typeof json.output[0]==="string")
        return {state:"returned",url:json.output[0]};
      throw Error("Unverified video job result.");
    },
    async fetchVideo(raw) {
      const url = new URL(raw);
      if (url.protocol!=="https:" || url.username || url.password || url.port || !approvedOutputHosts.includes(url.hostname))
        throw Error("Video asset host is outside the approved provider configuration.");
      const bytes = await boundedBytes(await transport(url,{redirect:"error",signal:AbortSignal.timeout(30_000)}),18_000_000);
      if (bytes.subarray(4,8).toString()!=="ftyp") throw Error("Expected a bounded MP4 output.");
      return bytes;
    },
  };
}

export const fixtureClipProvider:VideoProvider = {
  id:"synthetic-async-clip",
  async submit(input) { return `fixture-${input.id}`; },
  async poll(id) { return {state:"returned",url:`fixture:${id}`}; }
};
