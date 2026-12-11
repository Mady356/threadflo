import sharp from "sharp";
import type { Pool } from "pg";
import { createHash } from "node:crypto";
import { CreativeError, transaction } from "./store";

export type MediaRequest = { id: string; prompt: string; model: string };
type Receipt = { bytes: Buffer; externalId: string | null; usage: Record<string, unknown> | null; actualMinor: number | null };
export interface MediaProvider {
  id: string;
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

type Price = { version: string; source: string; date: string; provider: string; model: string; maxMinor: number };
type Budget = { currency: string; limit_minor: number; price: Price };
const prefix = "intelligence_creative";
function validBudget(budget: Budget | undefined, provider: string, model: string): budget is Budget {
  return Boolean(budget && budget.price?.provider === provider && budget.price.model === model &&
    budget.price.version && budget.price.source && /^\d{4}-\d{2}-\d{2}$/.test(budget.price.date) &&
    Number.isSafeInteger(budget.price.maxMinor) && budget.price.maxMinor > 0 && budget.limit_minor > 0);
}

export async function mediaEstimate(pool: Pool, business: string, provider: string, model: string) {
  const budget = (await pool.query<Budget>(`select * from ${prefix}.budgets where business=$1`, [business])).rows[0];
  if (!validBudget(budget, provider, model)) throw new CreativeError("Provider pricing or maximum charge is unresolved.", 409);
  return { currency: budget.currency, maximumMinor: budget.price.maxMinor, price: budget.price };
}

/** Internal use only. The caller must supply deployment-owned media authority and a separately confirmed estimate. */
export async function runChargedMedia(pool: Pool, input: {
  business: string; request: MediaRequest; provider: MediaProvider; authorized: boolean; confirmed: Awaited<ReturnType<typeof mediaEstimate>>;
}) {
  const { business, request, provider, confirmed } = input;
  if (!input.authorized || !request.prompt.trim() || request.prompt.length > 1600)
    throw new CreativeError("Media generation is unavailable without configured authority and a bounded prompt.", 403);
  const hash = createHash("sha256").update(JSON.stringify([provider.id, request.model, request.prompt])).digest("hex");
  const reserved = await transaction(pool, async db => {
    const budget = (await db.query<Budget>(`select * from ${prefix}.budgets where business=$1 for update`, [business])).rows[0];
    if (!validBudget(budget, provider.id, request.model) || budget.currency !== confirmed.currency ||
      budget.price.version !== confirmed.price.version || budget.price.maxMinor !== confirmed.maximumMinor)
      throw new CreativeError("Pricing changed or is unresolved. Confirm a current estimate.", 409);
    const existing = (await db.query(`select request_hash,status,external_id,actual_minor from ${prefix}.charges where business=$1 and request=$2`, [business,request.id])).rows[0];
    if (existing) {
      if (existing.request_hash !== hash) throw new CreativeError("Media request identity changed.", 409);
      return { replay: true as const, status: existing.status };
    }
    const totals = (await db.query(`select coalesce(sum(coalesce(actual_minor, reserved_minor)) filter (where status<>'failed'),0) spend,
      count(*) filter (where status='uncertain' or (status='submitting' and submitted_at < now()-interval '2 minutes')) unresolved
      from ${prefix}.charges where business=$1`, [business])).rows[0];
    if (Number(totals.unresolved)) throw new CreativeError("Reconcile the uncertain submission before starting another request.", 409);
    if (Number(totals.spend) + budget.price.maxMinor > budget.limit_minor) throw new CreativeError("Media allowance is insufficient.", 409);
    await db.query(`insert into ${prefix}.charges(business,request,request_hash,price,currency,reserved_minor,status)
      values($1,$2,$3,$4,$5,$6,'submitting')`, [business,request.id,hash,budget.price,budget.currency,budget.price.maxMinor]);
    return { replay: false as const };
  });
  if (reserved.replay) return { status: reserved.status as string, replay: true };
  let receipt: Receipt;
  try {
    receipt = await provider.generate(request);
    if (!receipt.bytes.length || receipt.bytes.length > 18_000_000 ||
       (receipt.actualMinor !== null && (!Number.isSafeInteger(receipt.actualMinor) || receipt.actualMinor < 0))) throw Error("Invalid receipt.");
  } catch (error) {
    const status = error instanceof RejectedMedia ? "failed" : "uncertain";
    await pool.query(`update ${prefix}.charges set status=$3 where business=$1 and request=$2 and status='submitting'`, [business,request.id,status]);
    return { status, replay: false };
  }
  // A received candidate is billed even if creative review later rejects it. A
  // provider that reports token counts without a charge keeps the reservation held.
  await pool.query(`update ${prefix}.charges set status='returned',external_id=$3,usage=$4,actual_minor=$5,candidate_bytes=$6,candidate_sha256=$7
    where business=$1 and request=$2 and status='submitting'`,
    [business,request.id,receipt.externalId,receipt.usage,receipt.actualMinor,receipt.bytes,createHash("sha256").update(receipt.bytes).digest("hex")]);
  return { status: "returned", replay: false };
}

/** Billing/operator reconciliation, kept off the request UI. A verified provider receipt is required. */
export async function reconcileMedia(pool: Pool, business: string, request: string, proof: {
  operator: string; providerReference: string; billedMinor: number; disposition: "billed" | "confirmed_not_submitted";
}) {
  if (!proof.operator.trim() || !proof.providerReference.trim() || !Number.isSafeInteger(proof.billedMinor) || proof.billedMinor < 0 ||
    (proof.disposition === "confirmed_not_submitted" && proof.billedMinor !== 0)) throw new CreativeError("Verified billing evidence is required.");
  return transaction(pool, async db => {
    await db.query(`select business from ${prefix}.budgets where business=$1 for update`, [business]);
    const result = await db.query(`update ${prefix}.charges set status=$3,actual_minor=$4,reconciliation=$5
      where business=$1 and request=$2 and (status='uncertain' or (status='returned' and actual_minor is null and $3='returned')
        or (status='submitting' and submitted_at<now()-interval '2 minutes'))`,
      [business,request,proof.disposition === "billed" ? "returned" : "failed",proof.billedMinor,proof]);
    if (!result.rowCount) throw new CreativeError("No unresolved charge is available for reconciliation.", 409);
  });
}
