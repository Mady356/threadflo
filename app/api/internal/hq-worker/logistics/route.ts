import { NextRequest } from "next/server";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { workerReply } from "@/lib/living-map/hq-worker-http";
import { slackFounders } from "@/lib/living-map/hq-slack-notes";
import { deleteEntry, logisticsStatus, logisticsView, saveEntry } from "@/lib/living-map/hq-logistics";
import { settingsStatus } from "@/lib/living-map/hq-logistics-settings";
import { LogisticsError } from "@/lib/living-map/hq-logistics-view";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Logistics (docs/architecture/hq-logistics.md): founders only, on the hosted HQ only, like the rest of the founder API.
 * Unlike the Mac queue, the page still answers when the database is missing or unreachable, because Keys & settings
 * are read from this deployment itself.
 */
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  const config = founder && hostedHqConfig();
  if (!founder || !config || process.env.THREADFLO_HQ_CHATGPT_READER === "1" || req.headers.get("host") !== new URL(config.origin).host) return null;
  let db = null;
  try { db = hostedDatabase(); } catch { /* No usable database setting: shown in Keys & settings. */ }
  return { founder, db };
}

/** The founders' labels: from the Slack founders setting when it is set, else the two founders. */
const people = () => { const founders = slackFounders(); return founders ? [...founders.values()] : ["mady", "advik"]; };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export async function GET(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  const settings = settingsStatus(process.env, { oidc: Boolean(req.headers.get("x-vercel-oidc-token")) });
  return workerReply(await logisticsView(allowed.db, { people: people(), settings, today: today() }));
}

export async function POST(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, allowed.founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    const body = await readEngineeringCommand(req, 16_384).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new LogisticsError("invalid_command");
    if (!allowed.db) throw new LogisticsError("logistics_unstored");
    if (body.action === "save") return workerReply(await saveEntry(allowed.db, allowed.founder.id, body, people()));
    if (body.action === "delete") return workerReply(await deleteEntry(allowed.db, allowed.founder.id, body));
    throw new LogisticsError("invalid_command");
  } catch (error) {
    if (error instanceof LogisticsError) return workerReply({ error: error.code }, logisticsStatus(error.code));
    // The class only. What the founder typed never reaches the log.
    console.error("[hq-logistics] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return workerReply({ error: "workspace_unavailable" }, 503);
  }
}
