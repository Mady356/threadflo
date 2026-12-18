import { setTimeout as delay } from "node:timers/promises";

const platforms = ["reddit", "youtube", "tiktok"];
const provider = "sft";
const api = "https://api.monid.ai";

export function isSamplePlatform(value) {
  return platforms.includes(value);
}

// The public catalog is useful even before a test workspace has credentials.
export async function inspectSocialSearch(platform, request = fetch) {
  if (!isSamplePlatform(platform)) throw new Error("Unsupported platform");
  const endpoint = `/free/${platform}/search`;
  const response = await request(`${api}/public/v1/providers/sft/endpoints/${encodeURIComponent(endpoint)}`, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Monid catalog HTTP ${response.status}`);
  const entry = await response.json();
  if (entry.provider !== provider || entry.endpoint !== endpoint) throw new Error("Unexpected catalog entry");
  return { provider, endpoint, summary: entry.summary, price: entry.price, limits: entry.offer?.limits };
}

export async function sampleSocialSearch(platform, apiKey, request = fetch) {
  if (!apiKey) throw new Error("MONID_API_KEY is missing");
  const catalog = await inspectSocialSearch(platform, request);
  // Reddit requires every keyword to match a post in its search window.
  const query = platform === "reddit" ? "baseball caps" : "baseball caps India";
  const { price, endpoint } = catalog;
  if (price?.type !== "PER_CALL" || price.amount?.value !== 0 || (price.flatFee && price.flatFee.value !== 0)) {
    throw new Error("Monid has not confirmed a free search");
  }
  const signal = AbortSignal.timeout(125000);
  async function call(path, payload) {
    const response = await request(api + path, {
      method: payload ? "POST" : "GET",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
      cache: "no-store", redirect: "error", signal,
    });
    if (response.status === 404 && payload) {
      const result = await response.json().catch(() => null);
      if (result?.status === "COMPLETED" && result.providerResponse?.httpStatus === 404) {
        return result;
      }
    }
    if (!response.ok) throw new Error(`Monid search HTTP ${response.status}`);
    return response.json();
  }
  let run = await call("/v1/run", { provider, endpoint, input: { body: { query } } });
  const runId = run.runId;
  if (typeof runId !== "string" || !runId.length) throw new Error("Missing Monid run ID");
  for (let poll = 0; poll < 36 && ["READY", "RUNNING"].includes(run.status); poll++) {
    await delay(2500, undefined, { signal });
    run = await call(`/v1/runs/${encodeURIComponent(runId)}`);
  }
  const result = { platform, endpoint, query, runId, status: run.status, observedAt: new Date().toISOString() };
  if (["READY", "RUNNING"].includes(run.status)) return result;
  const upstreamStatus = run.providerResponse?.httpStatus;
  if (run.status === "COMPLETED" && upstreamStatus === 404) return { ...result, noMatches: true, data: [] };
  if (run.status !== "COMPLETED" || upstreamStatus >= 400) {
    throw new Error(`Monid run ${runId}: ${run.status} (provider HTTP ${upstreamStatus ?? "unknown"})`);
  }
  const data = run.providerResponse?.data ?? run.output;
  if (data === undefined) throw new Error("Completed Monid run has no output");
  return { ...result, data };
}
