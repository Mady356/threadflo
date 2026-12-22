import { after, NextRequest } from "next/server";
import { componentRegistry } from "@/lib/living-map/component-workspace-server";
import { atlas } from "@/lib/living-map/atlas";
import { answerSlackEvent, slackBodyLimit, slackConfig, type MatchItem } from "@/lib/living-map/hq-slack";
import { workerDatabase, workerReply } from "@/lib/living-map/hq-worker-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The map's items with the names a founder would write: the registry name and the name shown on the map. */
function items(): MatchItem[] {
  return componentRegistry().components.map(item => ({ id: item.id, names: [item.name, atlas[item.id]?.name ?? ""].filter(Boolean) }));
}

/**
 * Slack's Events API: what people write in the founders' channel (docs/architecture/hq-slack.md). No founder session:
 * Slack signs every request with the signing secret, and the middleware lets only this path through, only on the HQ
 * host. What is kept is shown in HQ and nothing else: no message approves, queues, cancels or runs anything.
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
    const answer = await answerSlackEvent(db, config, raw, { timestamp: req.headers.get("x-slack-request-timestamp"),
      signature: req.headers.get("x-slack-signature") }, { items, later: task => { try { after(task); } catch { void task(); } } });
    return workerReply(answer.body, answer.status);
  } catch (error) {
    // The failure class only. Message text, user ids and secrets never reach the log.
    console.error("[hq-slack] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return workerReply({ error: "workspace_unavailable" }, 503);
  }
}
