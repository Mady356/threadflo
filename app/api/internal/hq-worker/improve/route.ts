import { NextRequest } from "next/server";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { buildIdea, dismissIdea, forgetLesson, ImproveError, improveView, lookNow, setImprove } from "@/lib/living-map/hq-improve";
import { founderLabels } from "@/lib/living-map/hq-logistics";
import { gatewayToken, NoteError } from "@/lib/living-map/hq-slack-notes";
import { founderLabelFor } from "@/lib/living-map/hq-todos-view";
import { WorkerError } from "@/lib/living-map/hq-worker";
import { improveDeps, improveSoon, workerFailure, workerReply } from "@/lib/living-map/hq-worker-http";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// Room for one model call after the answer (40 s at most).
export const maxDuration = 60;

/** HQ improves itself (docs/architecture/hq-improve.md): founders only, on the hosted HQ only. No chat's token and no Mac opens it. */
async function access(req: NextRequest) {
  const founder = await requireEngineeringFounder(), config = founder && hostedHqConfig();
  if (!founder || !config || process.env.THREADFLO_HQ_CHATGPT_READER === "1" || req.headers.get("host") !== new URL(config.origin).host) return null;
  return { founder, db: hostedDatabase(), who: { id: founder.id, label: founderLabelFor(founderLabels(), { id: founder.id, email: founder.email }) } };
}
const status: Record<string, number> = { improve_unstored: 503, unknown_idea: 409, unknown_lesson: 409, improve_off: 409, improve_held: 409, already_looking: 409 };

export async function GET(req: NextRequest) {
  try {
    const allowed = await access(req);
    if (!allowed) return workerReply({ error: "not_found" }, 404);
    await improveSoon(allowed.db, req, null);
    return workerReply(await improveView(allowed.db, allowed.who.id, Boolean(gatewayToken(process.env, req.headers.get("x-vercel-oidc-token")))));
  } catch (error) { return workerFailure(error); }
}

export async function POST(req: NextRequest) {
  try {
    const allowed = await access(req);
    if (!allowed) return workerReply({ error: "not_found" }, 404);
    if (!sameOriginEngineeringCommand(req, allowed.founder.origin)) return workerReply({ error: "origin_denied" }, 403);
    const body = await readEngineeringCommand(req).catch(() => null), { db, who } = allowed;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new WorkerError("invalid_command", 400);
    switch (body.action) {
      case "set": return workerReply(await setImprove(db, who, body));
      case "look": return workerReply(await lookNow(db, who, improveDeps(db, req)));
      case "build": return workerReply(await buildIdea(db, who, body, improveDeps(db, req)));
      case "dismiss": return workerReply(await dismissIdea(db, who, body));
      case "forget": return workerReply(await forgetLesson(db, who, body));
      default: throw new WorkerError("invalid_command", 400);
    }
  } catch (error) {
    return workerFailure(error instanceof ImproveError ? new WorkerError(error.code, status[error.code] ?? 400) : error instanceof NoteError ? new WorkerError(error.code, 400) : error);
  }
}
