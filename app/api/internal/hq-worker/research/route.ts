import { NextRequest } from "next/server";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { founderLabels } from "@/lib/living-map/hq-logistics";
import { deleteResearch, draftRecap, editResearch, findDisagreements, gatewayAsk, researchView, saveResearch } from "@/lib/living-map/hq-research";
import { askQuestion, followUp, mapItems, questionsView, setQuestion } from "@/lib/living-map/hq-research-questions";
import { ResearchError } from "@/lib/living-map/hq-research-view";
import { gatewayModel, gatewayToken } from "@/lib/living-map/hq-slack-notes";
import { noteItems } from "@/lib/living-map/hq-slack-notes-route";
import { founderLabelFor } from "@/lib/living-map/hq-todos-view";
import { workerReply } from "@/lib/living-map/hq-worker-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Room for one model call (40 s at most).
export const maxDuration = 60;

/** Research (docs/architecture/hq-research.md): founders only, on the hosted HQ only. No connected chat's token opens it. */
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder(), config = founder && hostedHqConfig();
  if (!founder || !config || process.env.THREADFLO_HQ_CHATGPT_READER === "1" || req.headers.get("host") !== new URL(config.origin).host) return null;
  let db = null;
  try { db = hostedDatabase(); } catch { /* No usable database setting: the page says HQ can't reach it. */ }
  const token = gatewayToken(process.env, req.headers.get("x-vercel-oidc-token"));
  return { founder, db, who: { id: founder.id, label: founderLabelFor(founderLabels(), founder) }, ask: token ? gatewayAsk({ token, model: gatewayModel() }) : null };
}
const status = (code: string) => ({ unknown_entry: 404, unknown_question: 404, stale: 409, too_long: 409, questions_unstored: 503, changed: 409, too_few: 409, too_many: 429, research_unstored: 503, model_unavailable: 503, model_refused: 502 })[code] ?? 400;

export async function GET(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  // ?questions=1: what the founders asked HQ itself, with what it drew. Both founders see all of them.
  if (req.nextUrl.searchParams.get("questions") === "1") return workerReply(await questionsView(allowed.db, Boolean(allowed.ask)));
  return workerReply(await researchView(allowed.db, allowed.who.id, Boolean(allowed.ask)));
}

export async function POST(req: NextRequest) {
  const allowed = await access(req).catch(() => null);
  if (!allowed) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, allowed.founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    // A chat's text is at most 24,000 characters; in Hindi each takes three bytes.
    const body = await readEngineeringCommand(req, 128 * 1024).catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ResearchError("invalid_command");
    const { db, who, ask } = allowed;
    if (!db) return workerReply({ error: "workspace_unavailable" }, 503);
    const items = noteItems(), ids = new Set(items.map(item => item.id));
    if (body.action === "draft") return workerReply(await draftRecap(db, who, body, ask, items));
    if (body.action === "save") return workerReply(await saveResearch(db, who, body, ids));
    if (body.action === "edit") return workerReply(await editResearch(db, who, body, ids));
    if (body.action === "delete") return workerReply(await deleteResearch(db, who, body));
    if (body.action === "ask") return workerReply(await askQuestion(db, who, body, ask, mapItems(items)));
    if (body.action === "follow") return workerReply(await followUp(db, who, body, ask, mapItems(items)));
    if (body.action === "question") return workerReply(await setQuestion(db, who, body));
    if (body.action === "compare") return workerReply(await findDisagreements(db, who, ask));
    throw new ResearchError("invalid_command");
  } catch (error) {
    if (error instanceof ResearchError) return workerReply({ error: error.code }, status(error.code));
    // The class only. No chat, recap or answer ever reaches the log.
    console.error("[hq-research] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return workerReply({ error: "workspace_unavailable" }, 503);
  }
}
