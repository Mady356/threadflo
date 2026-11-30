import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Db } from "./db";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ticketPattern = /^[A-Za-z0-9_-]{43}$/;
export type ResearchIdentityTicket = { actor: string; ticket: string };

export function createIdentityBroker(db: Db, origin: string, publicKey: string, identityFetch?: typeof fetch) {
  const issuer = new URL(origin);
  if (issuer.protocol !== "https:" || issuer.pathname !== "/" || issuer.search || issuer.hash || issuer.username || issuer.password)
    throw new Error("Set a fixed HTTPS Supabase identity origin");
  const client = createClient(issuer.origin, publicKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: identityFetch ? { fetch: identityFetch } : undefined,
  });

  return async (accessToken: string): Promise<ResearchIdentityTicket | null> => {
    if (!accessToken || accessToken.length > 8192) return null;
    // Threadflo uses the project ES256 signing keys. Refuse legacy shared-secret JWTs.
    const header = accessToken.split(".")[0];
    try {
      const { alg, kid } = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
      if (alg !== "ES256" || typeof kid !== "string" || !kid) return null;
    } catch { return null; }
    const { data, error } = await client.auth.getClaims(accessToken);
    if (error || data?.header.alg !== "ES256") return null;
    const claims = data.claims;
    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== `${issuer.origin}/auth/v1` || claims.aud !== "authenticated" || claims.role !== "authenticated"
      || typeof claims.sub !== "string" || !uuid.test(claims.sub) || typeof claims.session_id !== "string" || !uuid.test(claims.session_id)
      || !Number.isSafeInteger(claims.iat) || claims.iat > now + 5
      || !Number.isSafeInteger(claims.exp) || claims.exp <= now
      || (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now))
      || !["aal1", "aal2"].includes(String(claims.aal))) return null;

    const ticket = randomBytes(32).toString("base64url");
    const digest = createHash("sha256").update(ticket).digest("hex");
    const expires = new Date(Math.min(claims.exp * 1000, Date.now() + 20_000));
    const { rows: [r] } = await db.query("select research.issue_actor_ticket($1,$2,$3) as actor", [claims.sub, digest, expires]);
    return typeof r?.actor === "string" ? { actor: r.actor, ticket } : null;
  };
}

export async function requestIdentityTicket(accessToken: string): Promise<ResearchIdentityTicket | null> {
  const endpoint = new URL(process.env.RESEARCH_IDENTITY_BROKER_ORIGIN ?? "");
  if (endpoint.protocol !== "https:" || endpoint.pathname !== "/" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
    throw new Error("Set a fixed HTTPS research identity broker origin");
  const response = await fetch(new URL("/identity/ticket", endpoint), {
    method: "POST", headers: { authorization: `Bearer ${accessToken}` }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Research identity broker unavailable");
  const value = await response.json() as Partial<ResearchIdentityTicket>;
  if (typeof value?.actor !== "string" || !uuid.test(value.actor) || typeof value.ticket !== "string" || !ticketPattern.test(value.ticket))
    throw new Error("Invalid research identity broker response");
  return { actor: value.actor, ticket: value.ticket };
}
