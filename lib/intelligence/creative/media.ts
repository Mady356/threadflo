import sharp from "sharp";
import type { Pool, PoolClient } from "pg";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, link, unlink } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { CreativeError, transaction } from "./store";

export type MediaRequest = { id: string; prompt: string; model: string; project?: string; candidateTask?: string; parameters?: Readonly<Record<string,string|number|boolean>> };
export type Receipt = { bytes: Buffer; externalId: string | null; usage: Record<string, unknown> | null; actualMinor: number | null };
export interface MediaProvider {
  id: string;
  parameters?: Readonly<Record<string,string|number|boolean>>;
  requiresJournal?: boolean;
  generate(request: MediaRequest): Promise<Receipt>;
}
export class RejectedMedia extends Error {}

export const fixtureMediaProvider: MediaProvider = {
  id: "deterministic-fixture",
  async generate(request) {
    const colour = "#" + createHash("sha256").update(request.prompt).digest("hex").slice(0, 6);
    return { bytes: await sharp({create:{width:128,height:128,channels:3,background:colour}}).png().toBuffer(),
      externalId: request.id, usage: null, actualMinor: 0 };
  },
};

/** Provisional backdrop provider. Intentionally accepts text only and never receives product photos. */
export function provisionalOpenAIImages(apiKey: string, transport: typeof fetch = fetch): MediaProvider {
  if (!apiKey.trim()) throw new CreativeError("Configure a separate media provider credential.");
  return {
    id: "openai-images",
    parameters: {size:"1024x1024",quality:"low",n:1,format:"png"},
    requiresJournal: transport === fetch,
    async generate(request) {
      const response = await transport("https://api.openai.com/v1/images/generations", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-Client-Request-Id": request.id },
        body: JSON.stringify({ model: request.model, prompt: request.prompt, n: 1, size: "1024x1024", quality: "low", output_format: "png" }),
      });
      if ([400,401,403,404,422].includes(response.status)) throw new RejectedMedia("Provider rejected the request.");
      if (!response.ok) throw Error("Media submission outcome is uncertain.");
      const reader = response.body?.getReader();
      if (!reader) throw Error("Provider returned no image response.");
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 18_000_000) { await reader.cancel(); throw Error("Image response exceeded its limit."); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const encoded = body?.data?.[0]?.b64_json;
      if (body?.data?.length !== 1 || typeof encoded !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw Error("Provider returned an unverifiable image.");
      const bytes = Buffer.from(encoded, "base64");
      const image = sharp(bytes, {limitInputPixels: 2_000_000});
      const info = await image.metadata();
      if (info.format !== "png" || info.width !== 1024 || info.height !== 1024) throw Error("Provider returned an unexpected image format.");
      await image.stats();
      return { bytes, externalId: response.headers.get("x-request-id"), usage: body.usage ?? null, actualMinor: null };
    },
  };
}

export type Price = { version: string; source: string; date: string; provider: string; model: string; maxMinor: number; expectedMinor?: number };
type Budget = { currency: string; limit_minor: number; price: Price; prices?: Price[]; allowance_version:string };
const prefix = "intelligence_creative";
const sum = `coalesce(sum(coalesce(actual_minor,reserved_minor)) filter (where status<>'failed'),0)`;
function validBudget(budget: Budget | undefined, provider: string, model: string): budget is Budget {
  return Boolean(budget && budget.price?.provider === provider && budget.price.model === model &&
    budget.price.version && budget.price.source && /^\d{4}-\d{2}-\d{2}$/.test(budget.price.date) &&
    Number.isSafeInteger(budget.price.maxMinor) && budget.price.maxMinor > 0 && budget.limit_minor > 0 && budget.allowance_version);
}
function priceFor(budget:Budget|undefined,provider:string,model:string) {
  if (!budget) return;
  const price = budget.prices?.find(rate=>rate.provider===provider && rate.model===model) ?? budget.price;
  const priced = {...budget,price};
  return validBudget(priced,provider,model) ? priced : undefined;
}
const dig = (data:Buffer|string)=>createHash("sha256").update(data).digest("hex");

export async function mediaEstimate(pool: Pool | PoolClient, business: string, provider: string, model: string) {
  const budget = priceFor((await pool.query<Budget>(`select * from ${prefix}.budgets where business=$1`, [business])).rows[0],provider,model);
  if (!budget) throw new CreativeError("Provider pricing or maximum charge is unresolved.", 409);
  return { currency: budget.currency, maximumMinor: budget.price.maxMinor, price: budget.price, allowanceVersion:budget.allowance_version };
}

export async function mediaCostSummary(pool:Pool,business:string,project:string) {
  const {rows} = await pool.query(`select currency,allowance_version,
    coalesce(sum(reserved_minor) filter(where charges.status in ('submitting','uncertain') or (charges.status='returned' and actual_minor is null)),0) reserved,
    coalesce(sum(actual_minor),0) reported, count(*) filter(where charges.status<>'failed' and actual_minor is null) unresolved,
    count(*) filter(where overrun) overruns,
    coalesce(sum(actual_minor) filter(where t.review='approved'),0) accepted,
    coalesce(sum(actual_minor) filter(where t.review='rejected'),0) rejected
    from ${prefix}.charges left join ${prefix}.tasks t on t.id=candidate_task where charges.business=$1 and charges.project=$2 group by currency,allowance_version`,[business,project]);
  return rows;
}

function journalPath(root:string,business:string,request:string) {
  if (!isAbsolute(root) || !/^[0-9a-f-]{36}$/i.test(business) || !/^[0-9a-f-]{36}$/i.test(request)) throw Error("Invalid private receipt journal.");
  return join(root,`${business}-${request}.json`);
}

export async function journalReceipt(root:string,business:string,request:string,receipt:Receipt) {
  await mkdir(root,{recursive:true,mode:0o700});
  const final=journalPath(root,business,request), pending=final+"."+crypto.randomUUID()+".partial";
  const handle=await open(pending,"wx",0o600);
  try {
    try { await handle.writeFile(JSON.stringify({...receipt,bytes:receipt.bytes.toString("base64")})); await handle.sync(); }
    finally { await handle.close(); }
    try { await link(pending,final); }
    catch (error) { if ((error as NodeJS.ErrnoException).code!=="EEXIST") throw error; }
    const directory=await open(root,"r");
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await unlink(pending); }
}

export async function recoverMediaReceipt(pool:Pool,root:string,business:string,request:string) {
  const path=journalPath(root,business,request);
  const data=JSON.parse(await readFile(path,"utf8"));
  const receipt:Receipt={...data,bytes:Buffer.from(data.bytes,"base64")};
  await recordMediaReceipt(pool,business,request,receipt);
  await unlink(path);
}

export async function recordMediaReceipt(pool:Pool,business:string,request:string,receipt:Receipt) {
  if (!receipt.bytes.length || receipt.bytes.length>18_000_000 ||
    (receipt.actualMinor!==null && (!Number.isInteger(receipt.actualMinor) || receipt.actualMinor<0 || receipt.actualMinor>2_147_483_647)))
    throw Error("Invalid media receipt.");
  await transaction(pool,async db=>{
    await db.query(`select business from ${prefix}.budgets where business=$1 for update`,[business]);
    const {rows:[charge]}=await db.query(`select * from ${prefix}.charges where business=$1 and request=$2 for update`,[business,request]);
    if (!charge) throw new CreativeError("Media reservation unavailable.",409);
    const bytesHash=dig(receipt.bytes);
    const witness={externalId:receipt.externalId,actualMinor:receipt.actualMinor,usage:receipt.usage,bytesHash};
    const inserted=await db.query(`insert into ${prefix}.media_receipts(business,request,digest,receipt) values($1,$2,$3,$4)
      on conflict do nothing returning request`,[business,request,dig(JSON.stringify(witness)),witness]);
    if (!inserted.rowCount) return;
    const prior=charge.status==="failed"?null:charge.actual_minor;
    const actual=prior ?? receipt.actualMinor;
    const discrepancy=charge.overrun || charge.status==="failed" || (actual!==null && actual>charge.reserved_minor)
      || (prior!==null && receipt.actualMinor!==null && prior!==receipt.actualMinor)
      || (charge.external_id!==null && receipt.externalId!==null && charge.external_id!==receipt.externalId)
      || (charge.candidate_sha256!==null && charge.candidate_sha256!==bytesHash);
    await db.query(`update ${prefix}.charges set status='returned',external_id=coalesce(external_id,$3),usage=coalesce(usage,$4),actual_minor=$5,
      candidate_bytes=coalesce(candidate_bytes,$6),candidate_sha256=coalesce(candidate_sha256,$7),overrun=$8 where business=$1 and request=$2`,
      [business,request,receipt.externalId,receipt.usage,actual,receipt.bytes,bytesHash,discrepancy]);
  });
}

export async function reserveChargedMedia(pool: Pool, input: {
  business: string; request: MediaRequest; provider: Pick<MediaProvider,"id"|"requiresJournal"|"parameters">; authorized: boolean;
  confirmed: Awaited<ReturnType<typeof mediaEstimate>>; journal?:string;
  fence?:(db:PoolClient)=>Promise<void>;
}) {
  const { business, request, provider, confirmed, journal } = input;
  if (!input.authorized || !request.prompt.trim() || request.prompt.length > 1600 || (provider.requiresJournal && !journal))
    throw new CreativeError("Media generation requires configured authority and a bounded request.",403);
  if (journal) journalPath(journal,business,request.id);
  const parameters={...(request.parameters??{}),...provider.parameters};
  const identity=dig(JSON.stringify([provider.id,request.model,request.prompt,request.project??null,request.candidateTask??null,Object.entries(parameters).sort()]));
  const replay = await transaction(pool,async db=>{
    const budget=priceFor((await db.query<Budget>(`select * from ${prefix}.budgets where business=$1 for update`,[business])).rows[0],provider.id,request.model);
    const existing=(await db.query(`select request_hash,status from ${prefix}.charges where business=$1 and request=$2`,[business,request.id])).rows[0];
    if (existing) {
      if (existing.request_hash!==identity) throw new CreativeError("Media request identity changed.",409);
      return existing.status as string;
    }
    if (!budget || budget.currency!==confirmed.currency ||
        budget.allowance_version!==confirmed.allowanceVersion || budget.price.version!==confirmed.price.version ||
        budget.price.source!==confirmed.price.source || budget.price.date!==confirmed.price.date ||
        budget.price.model!==confirmed.price.model || budget.price.provider!==confirmed.price.provider ||
        budget.price.maxMinor!==confirmed.maximumMinor)
      throw new CreativeError("Pricing or allowance changed. Confirm a current estimate.",409);
    await input.fence?.(db);
    if (request.project && !(await db.query(`select 1 from ${prefix}.projects where id=$1 and business=$2`,[request.project,business])).rowCount)
      throw new CreativeError("Project is outside this media allowance.",403);
    if (request.candidateTask && !(await db.query(`select 1 from ${prefix}.tasks where id=$1 and project=$2 and kind='candidate'`,[request.candidateTask,request.project])).rowCount)
      throw new CreativeError("Candidate is outside this media request.",403);
    const blocked=(await db.query(`select 1 from ${prefix}.charges where business=$1 and
      (overrun or status='uncertain' or (status='submitting' and submitted_at<now()-interval '2 minutes' and external_id is null)) limit 1`,[business])).rowCount;
    if (blocked) throw new CreativeError("Reconcile the uncertain submission or pricing discrepancy before starting another request.",409);
    const spent=(await db.query(`select ${sum} spend from ${prefix}.charges where business=$1 and currency=$2 and allowance_version=$3`,
      [business,budget.currency,budget.allowance_version])).rows[0].spend;
    if (BigInt(spent)+BigInt(budget.price.maxMinor)>BigInt(budget.limit_minor)) throw new CreativeError("Media allowance is insufficient.",409);
    await db.query(`insert into ${prefix}.charges(business,request,request_hash,price,currency,reserved_minor,status,allowance_version,project,parameters,candidate_task)
      values($1,$2,$3,$4,$5,$6,'submitting',$7,$8,$9,$10)`,
      [business,request.id,identity,budget.price,budget.currency,budget.price.maxMinor,budget.allowance_version,request.project??null,parameters,request.candidateTask??null]);
    return null;
  });
  return {replay, parameters};
}

export async function runChargedMedia(pool:Pool,input: Parameters<typeof reserveChargedMedia>[1] & {provider:MediaProvider}) {
  const {business,request,provider,journal}=input;
  const {replay,parameters}=await reserveChargedMedia(pool,input);
  if (replay) return {status:replay,replay:true};
  let receipt:Receipt;
  try { receipt=await provider.generate({...request,parameters}); }
  catch (error) {
    const status=error instanceof RejectedMedia?"failed":"uncertain";
    await pool.query(`update ${prefix}.charges set status=$3 where business=$1 and request=$2 and status='submitting'`,[business,request.id,status]);
    return {status,replay:false};
  }
  let savedJournal=false;
  if (journal) {
    try { await journalReceipt(journal,business,request.id,receipt); savedJournal=true; }
    catch { /* Use the database directly if the private journal cannot be written. */ }
  }
  try {
    if (journal && savedJournal) await recoverMediaReceipt(pool,journal,business,request.id);
    else await recordMediaReceipt(pool,business,request.id,receipt);
  } catch {
    // A durable journal may hold the receipt. Never retry the provider call.
    await pool.query(`update ${prefix}.charges set status='uncertain' where business=$1 and request=$2 and status='submitting'`,[business,request.id]).catch(()=>{});
    return {status:"uncertain",replay:false};
  }
  return {status:"returned",replay:false};
}

export async function reconcileMedia(pool: Pool, business: string, request: string, proof: {
  operator:string; providerReference:string; billedMinor:number; disposition:"billed"|"confirmed_not_submitted"; revisedPriceVersion?:string;
}) {
  if (!proof.operator.trim() || !proof.providerReference.trim() || !Number.isInteger(proof.billedMinor) ||
      proof.billedMinor<0 || proof.billedMinor>2_147_483_647 || (proof.disposition==="confirmed_not_submitted" && proof.billedMinor!==0))
    throw new CreativeError("Verified billing evidence is required.");
  return transaction(pool,async db=>{
    const {rows:[budget]}=await db.query<Budget>(`select * from ${prefix}.budgets where business=$1 for update`,[business]);
    const {rows:[charge]}=await db.query(`select *,submitted_at<now()-interval '2 minutes' stale from ${prefix}.charges
      where business=$1 and request=$2 for update`,[business,request]);
    const billed=proof.disposition==="billed";
    if (!charge || !(charge.status==="uncertain" || (charge.status==="submitting" && charge.stale) ||
      (billed && charge.status==="returned" && (charge.actual_minor===null || charge.overrun))))
      throw new CreativeError("No unresolved charge is available for reconciliation.",409);
    const pricingResolved=Boolean(billed && charge.overrun && proof.revisedPriceVersion && (budget?.price.version===proof.revisedPriceVersion || budget?.prices?.some(rate=>rate.version===proof.revisedPriceVersion && rate.provider===charge.price.provider && rate.model===charge.price.model)) &&
      charge.price.version!==proof.revisedPriceVersion && budget?.currency===charge.currency && budget?.allowance_version===charge.allowance_version);
    const overrun=!pricingResolved && (charge.overrun || proof.billedMinor>charge.reserved_minor);
    const witness={type:"operator_reconciliation",...proof};
    await db.query(`insert into ${prefix}.media_receipts(business,request,digest,receipt)
      values($1,$2,$3,$4) on conflict do nothing`,[business,request,dig(JSON.stringify(witness)),witness]);
    await db.query(`update ${prefix}.charges set status=$3,actual_minor=$4,reconciliation=$5,overrun=$6 where business=$1 and request=$2`,
      [business,request,billed?"returned":"failed",proof.billedMinor,proof,overrun]);
  });
}
