import { after, NextRequest } from "next/server";
import { answerSlackEvent, slackBodyLimit, slackConfig } from "@/lib/living-map/hq-slack";
import { slackFounders } from "@/lib/living-map/hq-slack-notes";
import { matchItems, plansDeps } from "@/lib/living-map/hq-slack-notes-route";
import { heardMessage } from "@/lib/living-map/hq-slack-plans";
import { kickCloud, stepsSoon, workerDatabase, workerReply } from "@/lib/living-map/hq-worker-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Room for a task after the answer: one model call (20 s at most) and the replies in Slack.
export const maxDuration = 60;

/**
 * Slack's Events API: what people write in the founders' channel (docs/architecture/hq-slack.md). No founder session:
 * Slack signs every request with the signing secret, and the middleware lets only this path through, only on the HQ
 * host. An ordinary message is only shown in HQ. A founder's `@HQ …`, or a founder's reply in a task's thread, starts or changes
 * a task (hq-slack-plans.ts). No message approves or cancels anything: that takes a button.
 */
export async function POST(req: NextRequest) {
  const config = slackConfig();
  let db: ReturnType<typeof workerDatabase> = null;
  try { db = config && workerDatabase(req); } catch { return workerReply({ error: "workspace_unavailable" }, 503); }
  if (!config || !db) return workerReply({ error: "not_found" }, 404);
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > slackBodyLimit) return workerReply({ error: "too_large" }, 413);
  try {
    const raw = await req.text();
    const founders = slackFounders(), oidc = req.headers.get("x-vercel-oidc-token"), known = db;
    const answer = await answerSlackEvent(db, config, raw, { timestamp: req.headers.get("x-slack-request-timestamp"),
      signature: req.headers.get("x-slack-signature") }, { items: matchItems, ...(founders && { heard: event => heardMessage(known, event, plansDeps(known, config, founders, oidc)) }), later: task => { const all = async () => { try { return await task(); } finally { kickCloud(known); await stepsSoon(known, req); } }; try { after(all); } catch { void all(); } } });
    return workerReply(answer.body, answer.status);
  } catch (error) {
    // The failure class only. Message text, user ids and secrets never reach the log.
    console.error("[hq-slack] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return workerReply({ error: "workspace_unavailable" }, 503);
  }
}
