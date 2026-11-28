import { cookies } from "next/headers";
import { getResearchIdentityAccessToken } from "@/lib/server/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { bindResearchIdentity, researchPool, type Db } from "./db";
import { AccessDenied, ResearchError } from "./contract";
import { requestIdentityTicket } from "./identity";
import "./adapters/index";

export const researchEnabled = () => process.env.RESEARCH_EXPLORER_ENABLED === "1";

function isLoopback(url = process.env.RESEARCH_WEB_DATABASE_URL) {
  try { return ["127.0.0.1", "localhost", "::1"].includes(new URL(url!).hostname); } catch { return false; }
}

/** Local-only identity: never in production, never with Supabase configured, never against a non-loopback research DB. */
export const devIdentityAllowed = () =>
  process.env.NODE_ENV !== "production" && !process.env.VERCEL_ENV && !process.env.VERCEL_GIT_PULL_REQUEST_ID && !isSupabaseConfigured() && process.env.RESEARCH_DEV_IDENTITY === "1" && isLoopback();

/**
 * Resolves the signed-in Threadflo user to a research identity. Being signed in (or being a founder) grants nothing:
 * data access still requires explicit per-tenant grants enforced by the database.
 */
export async function requireResearcher(): Promise<{ db: Db; actor: string }> {
  if (!researchEnabled()) throw new ResearchError("Not found", "disabled", 404);
  if (!devIdentityAllowed()) {
    const token = await getResearchIdentityAccessToken();
    if (!token) throw new ResearchError("Authentication required", "unauthenticated", 401);
    const issue = () => requestIdentityTicket(token).catch(() => {
      throw new ResearchError("Research identity unavailable", "identity_unavailable", 503);
    });
    let next = await issue();
    if (!next) throw new AccessDenied("No research access for this account");
    const actor = next.actor;
    const db = bindResearchIdentity(await researchPool(), () => {
      const initial = next;
      next = null;
      return initial ? Promise.resolve(initial) : issue();
    });
    return { db, actor };
  }
  const external = (await cookies()).get("research_dev_user")?.value || process.env.RESEARCH_DEV_USER;
  if (!external) throw new ResearchError("Authentication required", "unauthenticated", 401);
  const db = await researchPool();
  const tx = await db.connect();
  try {
    await tx.query("begin");
    await tx.query("set local role research_app");
    const id = (await tx.query("select research.researcher_for($1) as id", [external])).rows[0]?.id;
    await tx.query("commit");
    if (!id) throw new AccessDenied("No research access for this account");
    return { db, actor: id };
  } catch (error) {
    await tx.query("rollback").catch(() => undefined);
    throw error;
  } finally { tx.release(); }
}
