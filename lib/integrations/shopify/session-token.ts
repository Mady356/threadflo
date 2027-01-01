/**
 * The signed token Shopify gives an app's extension, sent with each of its questions. It proves which shop somebody is signed in to.
 * Shopify calls it an ID token now, and a session token before. The checks are the ones on Shopify's page, read 1 January 2027:
 * https://shopify.dev/docs/apps/build/authentication-authorization/id-tokens ("ID token claims")
 * It calls nobody. Who is signed in (sub) is not looked at.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const PART = /^[A-Za-z0-9_-]+$/, SHOP = /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com)$/;
const read = (part: string) => { try { const value = JSON.parse(Buffer.from(part, "base64url").toString("utf8")); return value && typeof value === "object" ? value as Record<string, unknown> : null; } catch { return null; } };
/** The shop's own address, or null for anything that is not a good token of this app, now. */
export function shopOfToken(token: string, app: { clientId: string; clientSecret: string }, now = Date.now()): string | null {
  const parts = token.split(".");
  if (!app.clientId || !app.clientSecret || token.length > 4096 || parts.length !== 3 || !parts.every(part => PART.test(part))) return null;
  const expected = createHmac("sha256", app.clientSecret).update(`${parts[0]}.${parts[1]}`).digest(), given = Buffer.from(parts[2], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected) || read(parts[0])?.alg !== "HS256") return null;
  const said = read(parts[1]), shop = typeof said?.dest === "string" ? SHOP.exec(said.dest)?.[1] : undefined, seconds = now / 1000;
  return said && shop && said.aud === app.clientId && said.iss === `${said.dest}/admin` && typeof said.exp === "number" && said.exp > seconds && typeof said.nbf === "number" && said.nbf <= seconds ? shop : null;
}
