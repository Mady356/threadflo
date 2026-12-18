import { NextRequest } from "next/server";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { withHostedLedger } from "@/lib/living-map/hosted-ledger";
import { createEnrolment, founderControl, queueJob, revokeDevice, WorkerError, workerOverview } from "@/lib/living-map/hq-worker";
import { workerDatabase, workerFailure, workerReply } from "@/lib/living-map/hq-worker-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A founder sees and controls only handoffs from sessions they created or joined, as elsewhere in HQ. */
const readable = async (founder: string, goals: string[]) => goals.length ? withHostedLedger(false, (_ledger, store) =>
  goals.filter(goal => store.knowledgeHandoff(goal) && store.canReadKnowledgeHandoff(goal, founder))) : [];

export async function GET(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  const db = founder && workerDatabase(req);
  if (!db) return workerReply({ error: "not_found" }, 404);
  try {
    const goal = req.nextUrl.searchParams.get("goal");
    const overview = await workerOverview(db, goal);
    const allowed = new Set(await readable(founder.id, overview.jobs.map(job => job.goal)));
    return workerReply({ devices: overview.devices, jobs: overview.jobs.filter(job => allowed.has(job.goal)),
      events: goal && allowed.has(goal) ? overview.events : [] });
  } catch (error) { return workerFailure(error); }
}

export async function POST(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  const db = founder && workerDatabase(req);
  if (!db) return workerReply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, founder.origin)) return workerReply({ error: "origin_denied" }, 403);
  try {
    const body = await readEngineeringCommand(req).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new WorkerError("invalid_command", 400);
    if (body.action === "enrol_code") return workerReply(await createEnrolment(db, founder.id));
    if (body.action === "revoke_device") return workerReply({ ok: await revokeDevice(db, body.device).then(() => true) });
    const goal = String(body.goal ?? "");
    if (body.action === "queue") {
      // Queueing is the founder's explicit decision. Creating a handoff never queues it.
      const packet = await withHostedLedger(false, (_ledger, store) => {
        const knowledge = store.knowledgeHandoff(goal);
        if (!knowledge || !store.canReadKnowledgeHandoff(goal, founder.id)) throw new WorkerError("unknown_goal", 404);
        const phase = store.workspace(goal);
        if (!("stage" in phase) || phase.stage !== "handoff" || !store.knowledgeCurrent(knowledge)) throw new WorkerError("revalidation_required");
        return { goal, spec: store.get(goal).spec, knowledge };
      });
      await queueJob(db, founder.id, goal, packet);
      return workerReply({ state: "queued", control: null });
    }
    if (!(await readable(founder.id, [goal])).length) throw new WorkerError("unknown_goal", 404);
    return workerReply(await founderControl(db, founder.id, body));
  } catch (error) { return workerFailure(error); }
}
