/**
 * SYNTHETIC reference adapter: Razorpay-style partner OAuth with a read-only scope.
 *  - requests scope read_only; a token granted read_write is refused (forbiddenPermissions)
 *  - only declared GET list endpoints are reachable, with declared query parameter names
 * Never registered in production; talks only to the simulator.
 */
import { AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError, type AdapterContext, type HttpResponse, type ResearchAdapter } from "../../contract";
import { isPlainObject, parseLossless } from "../../json";

export const RZP_API = "api.synthetic-razorpay.test";
export const RZP_AUTH = "auth.synthetic-razorpay.test";

function check(res: HttpResponse) {
  if (res.status === 401) throw new AuthorizationRequired();
  if (res.status === 429) throw new RateLimited(1000);
  if (res.status >= 500) throw new TransientProviderError(`razorpay ${res.status}`);
  if (res.status !== 200) throw new InvalidProviderResponse(`razorpay returned ${res.status}`);
  const b = parseLossless(res.text);
  if (!isPlainObject(b)) throw new InvalidProviderResponse("not an object");
  return b as Record<string, any>;
}
const get = (ctx: AdapterContext, path: string) => ctx.http({ url: `https://${RZP_API}${path}`, headers: { authorization: `Bearer ${ctx.credentials.access_token}` } }).then(check);

export const syntheticRazorpayPartner: ResearchAdapter = {
  manifest: {
    id: "example.razorpay-partner",
    displayName: "Razorpay-style partner OAuth (SYNTHETIC reference)",
    adapterVersion: "0.1.0",
    contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: true,
    kind: "api",
    auth: { method: "oauth2", requiredPermissions: ["read_only"], forbiddenPermissions: ["read_write"], readOnlyCredentials: "yes", notes: "Partner OAuth read_only scope; plain API keys are full-access and are not accepted by this reference adapter." },
    endpoints: [
      { host: RZP_API, method: "GET", path: "/v1/payments", query: ["count", "skip", "from", "to"] },
      { host: RZP_API, method: "GET", path: "/v1/token/info" },
      { host: RZP_AUTH, method: "POST", path: "/token", purpose: "auth" },
    ],
    rateLimit: { requestsPerSecond: 1000, maxRetries: 2, baseBackoffMs: 5 },
    capabilities: { oauth: true, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: [{
      key: "payments", label: "Payments", objectTypes: ["payment"],
      identity: { field: "id", semantics: "pay_… id, unique per merchant", scope: "account" },
      pagination: { kind: "offset", maxPageSize: 100, reportsTotal: false },
      history: { available: true, note: "synthetic" },
      incremental: { supported: false, note: "from/to range only" },
      deletion: { semantics: "unknown", note: "payments are not deleted; refunds are separate objects" },
      listCompleteness: "detail", consistency: "none",
    }],
    sensitivePaths: ["email", "contact", "vpa", "card", "bank"],
    limitations: ["Synthetic reference only."],
  },
  async validate(ctx) {
    const t = await get(ctx, "/v1/token/info");
    return { externalAccountId: String(t.razorpay_account_id), displayName: `Razorpay ${t.razorpay_account_id}`, grantedPermissions: String(t.scope ?? "").split(/\s+/).filter(Boolean) };
  },
  async fetchPage(ctx, req) {
    const skip = typeof req.cursor === "number" ? req.cursor : 0;
    const b = await get(ctx, `/v1/payments?count=${req.pageSize}&skip=${skip}`);
    if (!Array.isArray(b.items)) throw new InvalidProviderResponse("items[] missing");
    return {
      records: b.items.map((p: any) => ({ objectType: "payment", externalId: String(p.id), payload: p, completeness: "detail" as const })),
      nextCursor: b.items.length === req.pageSize ? skip + req.pageSize : null,
    };
  },
  oauth: {
    authorizationUrl: ({ state, redirectUri, codeChallenge }) => `https://${RZP_AUTH}/authorize?${new URLSearchParams({ response_type: "code", client_id: "synthetic", scope: "read_only", state, redirect_uri: redirectUri, code_challenge: codeChallenge })}`,
    async exchangeCode({ code, redirectUri, codeVerifier, http }) {
      const res = await http({ method: "POST", purpose: "auth", url: `https://${RZP_AUTH}/token`, body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier }) });
      if (res.status !== 200) throw new AuthorizationRequired("code rejected");
      const t = JSON.parse(res.text);
      return { credentials: { access_token: t.access_token, refresh_token: t.refresh_token } };
    },
  },
};
