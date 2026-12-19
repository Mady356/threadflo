import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, ResearchError, TransientProviderError,
  type Credentials, type HttpClient,
} from "../contract";
import { isPlainObject, parseLossless } from "../json";

export const RAZORPAY_AUTH = "auth.razorpay.com";
const accountPattern = /^acc_[a-zA-Z0-9_]+$/;

function config(name: "RESEARCH_RAZORPAY_CLIENT_ID" | "RESEARCH_RAZORPAY_CLIENT_SECRET"): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ResearchError("Razorpay partner application is not configured", "provider_not_configured", 503);
  return value;
}
export const razorpayClientId = () => config("RESEARCH_RAZORPAY_CLIENT_ID");

function readOnly(value: unknown) {
  const scopes = typeof value === "string" ? value.trim().split(/\s+/) : value;
  if (!Array.isArray(scopes) || scopes.length !== 1 || scopes[0] !== "read_only")
    throw new ResearchError("Razorpay requires a confirmed exclusively read_only grant", "write_permission_refused", 403);
}

export function razorpayBearer(value: unknown): string {
  // The partner exchange documents a signed JWT bearer. Ordinary rzp_* API keys are never accepted.
  if (typeof value !== "string" || value.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value))
    throw new AuthorizationRequired("Razorpay partner OAuth bearer required");
  return value;
}

function bearerClaims(value: string) {
  try {
    const header = JSON.parse(Buffer.from(value.split(".")[0], "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));
    if (!isPlainObject(header) || typeof header.alg !== "string" || header.alg === "none" || !isPlainObject(claims)) throw new Error();
    return claims;
  } catch {
    throw new InvalidProviderResponse("Invalid Razorpay partner token metadata");
  }
}

async function authRequest(http: HttpClient, path: "/token" | "/revoke", parameters: Record<string, string>) {
  const res = await http({ method: "POST", purpose: "auth", url: `https://${RAZORPAY_AUTH}${path}`,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ client_id: razorpayClientId(), client_secret: config("RESEARCH_RAZORPAY_CLIENT_SECRET"), ...parameters }) });
  if (res.status === 429) throw new RateLimited(1000);
  if (res.status >= 500) throw new TransientProviderError("Razorpay OAuth service is unavailable");
  if (res.status !== 200) throw new AuthorizationRequired("Razorpay rejected the OAuth request");
  const body = parseLossless(res.text);
  if (!isPlainObject(body)) throw new InvalidProviderResponse("Invalid Razorpay OAuth response");
  return body;
}

export async function razorpayTokenRequest(http: HttpClient, parameters: Record<string, string>, previous?: Credentials) {
  const body = await authRequest(http, "/token", parameters);
  if (body.token_type !== "Bearer") throw new InvalidProviderResponse("Razorpay did not return a bearer token");
  const bearer = razorpayBearer(body.access_token);
  // These claims are evidence only from the authenticated token exchange. They are never accepted as client input
  // or as stand-alone proof of a merchant identity. The provider API separately authenticates the bearer.
  const claims = bearerClaims(bearer);
  if (body.scope !== undefined) readOnly(body.scope);
  if (claims.scopes !== undefined || body.scope === undefined) readOnly(claims.scopes);
  if (claims.aud !== razorpayClientId()) throw new AuthorizationRequired("Razorpay token audience did not match the partner application");

  const issuerMerchant = claims.merchant_id;
  if (typeof issuerMerchant !== "string" || !/^[a-zA-Z0-9_]{1,100}$/.test(issuerMerchant))
    throw new InvalidProviderResponse("Razorpay token omitted its merchant binding");
  const accountId = body.razorpay_account_id ?? previous?.account_id;
  if (typeof accountId !== "string" || !accountPattern.test(accountId) ||
      (previous && (issuerMerchant !== previous.issuer_merchant || accountId !== previous.account_id)))
    throw new AuthorizationRequired("Razorpay OAuth response belongs to a different merchant account");

  const ttl = typeof body.expires_in === "string" && /^\d+$/.test(body.expires_in) ? Number(body.expires_in) : body.expires_in;
  if (typeof ttl !== "number" || !Number.isSafeInteger(ttl) || ttl < 1 || ttl > 366 * 86_400 ||
      typeof body.refresh_token !== "string" || !/^[!-~]{1,8192}$/.test(body.refresh_token))
    throw new InvalidProviderResponse("Invalid Razorpay partner token expiry or rotation data");

  return { credentials: {
    access_token: bearer, refresh_token: body.refresh_token, account_id: accountId,
    issuer_merchant: issuerMerchant, granted_scope: "read_only",
  }, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
}

export function razorpayAccount(credentials: Credentials): string {
  readOnly(credentials.granted_scope);
  if (!accountPattern.test(credentials.account_id ?? "") || !credentials.issuer_merchant)
    throw new AuthorizationRequired("Razorpay OAuth account binding is missing");
  razorpayBearer(credentials.access_token);
  return credentials.account_id;
}

export async function revokeRazorpayTokens(http: HttpClient, credentials: Credentials) {
  razorpayAccount(credentials);
  // Try both even if one is already revoked. A failure remains visible in the connection lifecycle.
  const results = await Promise.allSettled([
    authRequest(http, "/revoke", { token_type_hint: "refresh_token", token: credentials.refresh_token }),
    authRequest(http, "/revoke", { token_type_hint: "access_token", token: credentials.access_token }),
  ]);
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
    if (result.value.message !== "Token Revoked") throw new InvalidProviderResponse("Razorpay did not confirm token revocation");
  }
}
