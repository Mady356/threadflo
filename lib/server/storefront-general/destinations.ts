import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { InvestigationBudget, StorefrontTarget } from "@/lib/intelligence/storefront-v2/types";

export const DEFAULT_INVESTIGATION_BUDGET: InvestigationBudget = {
  maxPages: 8, maxInteractions: 40, maxRuntimeMs: 45_000, maxModelCalls: 0, maxModelTokens: 0,
};
const LIMITS: Record<keyof InvestigationBudget, [number, number]> = {
  maxPages: [1, 16], maxInteractions: [1, 80], maxRuntimeMs: [1000, 90_000], maxModelCalls: [0, 8], maxModelTokens: [0, 16_000],
};
const FORBIDDEN = /(?:^|\/)(?:api|admin|account|accounts|login|log-in|signin|sign-in|register|signup|sign-up|checkout|checkouts|cart|carts|basket|payment|payments|orders|customers|oauth|auth|delete|remove|update|add|create|edit|destroy|submit|logout|unsubscribe)(?:[/._-]|$)/i;
const MUTATING_QUERY = /^(?:action|operation|do|method|_method|delete|remove|add|update|cart|basket|checkout|login|token|ticket|code|session|auth|password|email)$/i;

export function normalizeInvestigationBudget(input: Partial<InvestigationBudget> = {}): InvestigationBudget {
  const result = { ...DEFAULT_INVESTIGATION_BUDGET };
  for (const key of Object.keys(LIMITS) as (keyof InvestigationBudget)[]) {
    const value = input[key] ?? result[key], [min, max] = LIMITS[key];
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid investigation budget: ${key}`);
    result[key] = value;
  }
  if ((result.maxModelCalls === 0) !== (result.maxModelTokens === 0)) throw new Error("Model calls and token budget must both be zero or explicitly bounded");
  return result;
}

/** Conservative public-IP admission. Public approval never authorizes LAN/metadata access. */
export function publicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 ||
      a === 192 && (b === 168 || b === 0 || b === 88) || a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19 || b === 51) ||
      a === 203 && b === 0);
  }
  if (version === 6) {
    const value = address.toLowerCase();
    if (value.startsWith("::ffff:")) return publicAddress(value.slice(7));
    return /^[23][0-9a-f]{0,3}:/.test(value) && !/^(?:2001:(?:db8|0|2|10):|2002:)/.test(value);
  }
  return false;
}

export function admittedURL(raw: string, target: StorefrontTarget): URL {
  let url: URL, origin: URL;
  try { url = new URL(raw, target.startUrl); origin = new URL(target.origin); } catch { throw new Error("Unsupported storefront destination"); }
  let decodedPath: string;
  try { decodedPath = decodeURIComponent(url.pathname).normalize("NFKC"); } catch { throw new Error("The public storefront path encoding is invalid"); }
  if (url.username || url.password || url.origin !== origin.origin || origin.href !== `${origin.origin}/` || url.hash ||
      /%2f|%5c|%00|%25|\\/i.test(url.pathname) || /[\\\u0000-\u001f]/.test(decodedPath) || decodedPath.includes("..") || FORBIDDEN.test(decodedPath)) throw new Error("Destination is outside the approved public storefront");
  if (!target.allowedPathPrefixes.some(prefix => url.pathname === prefix.replace(/\/$/, "") || url.pathname.startsWith(prefix)))
    throw new Error("Destination is outside the approved storefront path");
  if ([...url.searchParams.keys()].some(key => MUTATING_QUERY.test(key))) throw new Error("Private or mutating query is not a shopping inspection destination");
  if (target.kind === "controlled_test") {
    if (origin.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(origin.hostname) || !origin.port || Number(origin.port) < 1024 ||
        target.allowedPathPrefixes.some(prefix => !/^\/storefront-lab\/[a-z0-9_-]+\/$/i.test(prefix))) throw new Error("Controlled tests require a registered loopback storefront-lab path");
  } else if (origin.protocol !== "https:" || origin.port || ["localhost", "localhost.localdomain"].includes(origin.hostname) || isIP(origin.hostname.replace(/^\[|\]$/g, ""))) {
    throw new Error("Public storefronts require a reviewed HTTPS domain");
  }
  return url;
}

export async function validateTarget(target: StorefrontTarget, now = Date.now()) {
  if (!target.id || !target.name || !target.approval?.id || !Number.isFinite(Date.parse(target.approval.expiresAt)) || Date.parse(target.approval.expiresAt) <= now ||
      !target.allowedPathPrefixes.length || target.allowedPathPrefixes.some(prefix => !prefix.startsWith("/") || !prefix.endsWith("/") || prefix.includes("..")))
    throw new Error("A current server-owned storefront approval is required");
  admittedURL(target.startUrl, target);
  if (target.kind === "approved_public") {
    if (target.robotsPolicy !== "allowed") throw new Error("Public inspection requires reviewed site-policy permission");
    await validatePublicDNS(new URL(target.origin).hostname);
  }
}

export async function validatePublicDNS(hostname: string) {
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(row => !publicAddress(row.address))) throw new Error("Public destination resolved outside the approved public network");
  return addresses;
}
