import type { Pool, PoolClient } from "pg";
import { open, lstat, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import { isIP } from "node:net";
import { join, isAbsolute } from "node:path";
import { providerSet } from "./autonomous-providers";
import { providerOperation } from "./pilot-dispatch";
import { pilotGrant, type CredentialName, type PilotLease } from "./pilot-authority";
import { CreativeError, transaction, type Project } from "./store";
import type { Price } from "./media";

export type SecretFor=(provider:CredentialName,account:string)=>Promise<string>;
type OperatorCheck=(operator:string,business:string,branch:string)=>Promise<void>;
type Runtime={journal:string;secretFor:SecretFor;operator:OperatorCheck;transport:typeof fetch;canDispatch?:()=>boolean};

export function privatePilotCredentials(root:string):SecretFor {
  if (!isAbsolute(root)) throw new CreativeError("Use an absolute private pilot credential directory.",409);
  return async (provider,account)=>{
    if (!/^[a-zA-Z0-9_.:-]{1,100}$/.test(account)) throw new CreativeError("Invalid configured provider account.",409);
    const directory=await lstat(root);
    if (!directory.isDirectory() || directory.mode & 0o077) throw new CreativeError("Pilot credentials require a private directory.",409);
    const path=join(root,`${provider}-${account}.key`);
    const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW).catch(()=>null);
    if (!file) throw new CreativeError("The selected provider credential is unavailable.",409);
    try {
      const secret=await file.stat();
      if (!secret.isFile() || (secret.mode&0o077) || secret.size>4096)
        throw new CreativeError("The selected provider credential is unavailable.",409);
      const value=(await file.readFile("utf8")).trim();
      if (!value || /[\r\n]/.test(value)) throw new CreativeError("The selected provider credential is invalid.",409);
      return value;
    } finally { await file.close(); }
  };
}

function matchProvider(url:URL,method:string,hosts:string[],sources:readonly string[]) {
  if (url.protocol!=="https:" || url.username || url.password || url.port || isIP(url.hostname) || url.hostname.endsWith(".local"))
    throw new CreativeError("Provider endpoint does not match the authorised contract.",403);
  if (url.origin==="https://api.openai.com" && method==="POST" && ["/v1/responses","/v1/images/generations"].includes(url.pathname))
    return "openai";
  if (url.origin==="https://api.dev.runwayml.com" &&
      ((method==="POST" && url.pathname==="/v1/image_to_video") || (method==="GET" && /^\/v1\/tasks\/[\w-]+$/.test(url.pathname))))
    return "runway";
  if (url.origin==="https://www.googleapis.com" && method==="GET" && url.pathname==="/youtube/v3/search" && sources.includes("youtube"))
    return "youtube";
  if (method==="GET" && ((url.origin==="https://en.wikipedia.org" && url.pathname==="/w/rest.php/v1/search/page" && sources.includes("wikimedia")) ||
      hosts.includes(url.hostname))) return null;
  throw new CreativeError("Provider endpoint does not match the authorised contract.",403);
}

export async function bindPilotProvider(db:Pool,project:Project,run:PilotLease,runtime:Runtime,authorize:()=>Promise<void>) {
  if (!isAbsolute(runtime.journal)) throw new CreativeError("A durable private provider journal is required.",409);
  await mkdir(runtime.journal,{recursive:true,mode:0o700});
  const journal=await lstat(runtime.journal);
  if (!journal.isDirectory() || journal.mode&0o077) throw new CreativeError("A durable private provider journal is required.",409);
  const first=await pilotGrant(db,project,run);
  const settings=first.quote.settings;
  await runtime.operator(first.operator,project.business,project.branch);
  const transport:typeof fetch=async (input,init)=>{
    const url=new URL(String(input)),method=(init?.method??"GET").toUpperCase();
    let dispatched:Promise<Response>|undefined;
    await transaction(db,async client=>{
      // Close the dispatch gate under the same project/grant locks used by revoke.
      // Never retain those locks while awaiting provider execution.
      await client.query("select business from intelligence_creative.budgets where business=$1 for share",[project.business]);
      const grant=await pilotGrant(client,project,run,true);
      await authorize();
      await runtime.operator(grant.operator,project.business,project.branch);
      const name=matchProvider(url,method,settings.outputHosts,settings.researchSources);
      const headers=new Headers(init?.headers);
      if (name) {
        const account=settings.accounts[name];
        if (!account) throw new CreativeError("The provider account is outside this grant.",403);
        const secret=await runtime.secretFor(name,account);
        if (name==="youtube") headers.set("x-goog-api-key",secret);
        else headers.set("Authorization",`Bearer ${secret}`);
      }
      const operation=providerOperation.getStore();
      if (!operation) throw new CreativeError("An authorised provider operation is required.",403);
      if (method==="POST") {
        const provider=url.hostname==="api.openai.com"?(url.pathname==="/v1/responses"?"openai-responses":"openai-images"):"runway-gen4.5";
        const model=provider==="openai-responses"?settings.textModel:provider==="openai-images"?settings.imageModel:"gen4.5";
        if (JSON.parse(String(init?.body)).model!==model) throw new CreativeError("The provider model changed before dispatch.",409);
        const {rowCount}=await client.query(`update intelligence_creative.ad_operations o set dispatched_at=clock_timestamp()
          from intelligence_creative.charges c where c.request=o.id and c.business=$1 and c.status='submitting'
          and o.id=$2 and o.run=$3 and o.provider=$4 and o.model=$5 and o.status='intent' and o.dispatched_at is null`,
        [project.business,operation,run.id,provider,model]);
        if (!rowCount) throw new CreativeError("An unused monetary reservation for this operation is required.",403);
      } else {
        const mediaRead=name==="runway" || settings.outputHosts.includes(url.hostname);
        const {rows:[activity]}=await client.query(`select provider,status,external_id from intelligence_creative.ad_operations
          where id=$1 and run=$2`,[operation,run.id]);
        if (!activity || (mediaRead&&(activity.provider!=="runway-gen4.5" || activity.status!=="accepted" || !activity.external_id ||
          (name==="runway"&&!url.pathname.endsWith("/"+activity.external_id)))) ||
          (!mediaRead&&(!activity.provider.split("+").includes(name??"wikimedia")||activity.status!=="intent")))
          throw new CreativeError("Provider read is outside the persisted operation.",403);
      }
      // Recheck expiration after any credential read. clock_timestamp() is live inside this transaction.
      await pilotGrant(client,project,run);
      if (runtime.canDispatch && !runtime.canDispatch()) throw new CreativeError("The provider worker is stopping.",409);
      dispatched=runtime.transport(input,{...init,headers,redirect:"error"});
      void dispatched.catch(()=>{});
    });
    if (!dispatched) throw new CreativeError("Provider request was not dispatched.",409);
    return dispatched;
  };

  const providers=providerSet({transport,openAIKey:"resolved-at-dispatch",runwayKey:"resolved-at-dispatch",
    mode:"authorised",journal:runtime.journal,allowanceVersion:settings.allowanceVersion,textModel:settings.textModel,
    imageModel:settings.imageModel,outputHosts:settings.outputHosts,researchSources:settings.researchSources});
  return {
    ...providers,
    storageBackend:settings.objectBackend,
    reservationFence:async(client:PoolClient,provider:string,model:string,price:Price)=>{
      const grant=await pilotGrant(client,project,run,true);
      const line=grant.quote.lines.find(row=>row.rate.price.provider===provider && row.rate.price.model===model);
      if (!line || line.rate.price.version!==price.version || line.rate.maximumMinor!==price.maxMinor)
        throw new CreativeError("This provider operation is outside the approved estimate.",409);
      const {rows:[used]}=await client.query(`select count(*) filter(where c.price->>'provider'=$2 and c.price->>'model'=$3)::int calls,
        coalesce(sum(c.reserved_minor),0)::int maximum from intelligence_creative.charges c
        join intelligence_creative.ad_operations o on o.id=c.request where o.run=$1 and c.business=$4`,[run.id,provider,model,project.business]);
      if (used.calls>=line.quantity || used.maximum+price.maxMinor>grant.quote.maximumMinor)
        throw new CreativeError("The merchant-approved operation count or maximum charge was exhausted.",409);
    },
  };
}
