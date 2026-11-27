import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/server/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { researchPool, type Db } from "./db";
import { AccessDenied, ResearchError } from "./contract";
import { pinnedHttpsTransport, type Transport } from "./http";
import "./adapters/index";

export const researchEnabled = () => process.env.RESEARCH_EXPLORER_ENABLED === "1";

function isLoopback(url = process.env.RESEARCH_DATABASE_URL) {
  try { return ["127.0.0.1", "localhost", "::1"].includes(new URL(url!).hostname); } catch { return false; }
}

/** Local-only identity: never in production, never with Supabase configured, never against a non-loopback research DB. */
export const devIdentityAllowed = () =>
  process.env.NODE_ENV !== "production" && !isSupabaseConfigured() && process.env.RESEARCH_DEV_IDENTITY === "1" && isLoopback();

/**
 * Resolves the signed-in Threadflo user to a research identity. Being signed in (or being a founder) grants nothing:
 * data access still requires explicit per-tenant grants enforced by the database.
 */
export async function requireResearcher(): Promise<{ db: Db; actor: string }> {
  if (!researchEnabled()) throw new ResearchError("Not found", "disabled", 404);
  let external: string | null = null;
  if (devIdentityAllowed()) external = (await cookies()).get("research_dev_user")?.value || process.env.RESEARCH_DEV_USER || null;
  else external = (await getCurrentUser())?.id ?? null;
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
  } finally { tx.release(); }
}

let devTransport: Transport | null = null;
/** Synthetic simulators in local development only; real providers always use the pinned HTTPS transport. */
export async function providerTransport(): Promise<Transport> {
  if (process.env.NODE_ENV === "production" || process.env.RESEARCH_SIMULATORS !== "1") return pinnedHttpsTransport;
  if (!devTransport) {
    const { StorefrontSim, LedgerSim, simulatorTransport, applyDevFaults } = await import("./simulators/index");
    const storefront = new StorefrontSim(), ledger = new LedgerSim();
    const inner = simulatorTransport({ storefront, ledger });
    devTransport = async (req, limits) => {
      storefront.codes.add("synthetic-auth-code");
      applyDevFaults(storefront, ledger);
      return inner(req, limits);
    };
  }
  return devTransport;
}

