import { createHmac, timingSafeEqual } from "node:crypto";
import { AuthorizationRequired, InvalidProviderResponse, RateLimited, ResearchError, TransientProviderError, type HttpClient } from "../contract";
import { isPlainObject, parseLossless } from "../json";

export const SHOPIFY_TOKEN_PATH = "/admin/oauth/access_token";
export const SHOP_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/;
const CALLBACK_TTL_MS = 90_000;

function config(name: "RESEARCH_SHOPIFY_CLIENT_ID" | "RESEARCH_SHOPIFY_CLIENT_SECRET"): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ResearchError("Shopify application is not configured", "provider_not_configured", 503);
  return value;
}
export const shopifyClientId = () => config("RESEARCH_SHOPIFY_CLIENT_ID");

export function verifyShopifyCallback(query: string | undefined, code: string, host: string, now = Date.now()) {
  const refused = () => new ResearchError("Shopify callback signature or shop binding is invalid", "invalid_callback", 400);
  if (!query || !SHOP_DOMAIN.test(host)) throw refused();
  const params = new URLSearchParams(query);
  const keys = [...params.keys()];
  const supplied = params.get("hmac") ?? "";
  const timestamp = params.get("timestamp") ?? "";
  // Shared state lookup already binds this exact callback's state to the actor, tenant, provider and requested host.
  if (new Set(keys).size !== keys.length || params.get("shop") !== host || params.get("code") !== code ||
      !params.get("state") || !/^\d{10}$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > CALLBACK_TTL_MS ||
      !/^[0-9a-f]{64}$/i.test(supplied)) throw refused();
  params.delete("hmac");
  params.delete("signature");
  const sorted = new URLSearchParams([...params.entries()].sort(([left], [right]) => left.localeCompare(right)));
  const message = sorted.toString().replaceAll("+", "%20");
  const expected = createHmac("sha256", config("RESEARCH_SHOPIFY_CLIENT_SECRET")).update(message).digest();
  if (!timingSafeEqual(expected, Buffer.from(supplied, "hex"))) throw refused();
}

export function readShopifyScopes(value: unknown): string[] {
  const scopes = typeof value === "string" ? value.split(",").map((scope) => scope.trim()).filter(Boolean) : value;
  if (!Array.isArray(scopes) || !scopes.length) throw new AuthorizationRequired("Shopify did not confirm its granted scopes");
  if (scopes.some((scope) => typeof scope !== "string" || !/^read_[a-z0-9_]+$/.test(scope)))
    throw new ResearchError("Shopify grant is not exclusively read-only", "write_permission_refused", 403);
  return [...new Set(scopes)];
}

export const oauthToken = (value: unknown): string => {
  if (typeof value !== "string" || !/^[!-~]{1,4096}$/.test(value)) throw new AuthorizationRequired("Shopify OAuth token is missing or malformed");
  return value;
};

export async function shopifyTokenRequest(http: HttpClient, host: string, params: Record<string, string | number>) {
  const res = await http({ method: "POST", purpose: "auth", url: `https://${host}${SHOPIFY_TOKEN_PATH}`,
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ client_id: shopifyClientId(), client_secret: config("RESEARCH_SHOPIFY_CLIENT_SECRET"), ...params }) });
  if (res.status === 429) throw new RateLimited(1000);
  if (res.status >= 500) throw new TransientProviderError("Shopify token service is unavailable");
  if (res.status !== 200) throw new AuthorizationRequired("Shopify rejected the OAuth grant");
  const body = parseLossless(res.text);
  if (!isPlainObject(body)) throw new InvalidProviderResponse("Invalid Shopify token response");
  const expires = body.expires_in;
  const refreshExpires = body.refresh_token_expires_in;
  if (typeof expires !== "number" || !Number.isSafeInteger(expires) || expires < 1 || expires > 86_400 ||
      typeof refreshExpires !== "number" || !Number.isSafeInteger(refreshExpires) || refreshExpires < 1 || refreshExpires > 366 * 86_400)
    throw new InvalidProviderResponse("Invalid Shopify offline token expiry");
  const scopes = readShopifyScopes(body.scope);
  return { credentials: {
    access_token: oauthToken(body.access_token), refresh_token: oauthToken(body.refresh_token), granted_scope: scopes.join(","),
    refresh_expires_at: new Date(Date.now() + refreshExpires * 1000).toISOString(),
  }, expiresAt: new Date(Date.now() + expires * 1000).toISOString() };
}
