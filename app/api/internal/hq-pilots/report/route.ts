import type { NextRequest } from "next/server";
import { appKey, handleReport, maximumPilotBytes, pilotsStored } from "@/lib/hq-pilots/store";
import { PilotsError } from "@/lib/hq-pilots/view";
import { workerDatabase, workerReply } from "@/lib/living-map/hq-worker-http";
import { readEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The merchant app reports here (docs/architecture/hq-pilots.md): it asks which businesses are in the pilot, and sends
 * their counts. The key is checked before the body is read. HQ never calls the app.
 */
export async function POST(req: NextRequest) {
  try {
    const db = workerDatabase(req);
    if (!db) return workerReply({ error: "not_found" }, 404);
    // A missing table is HQ's fault, not the key's: the app says so on its next run instead of giving the key up.
    if (!(await appKey(db, req.headers.get("authorization")))) return await pilotsStored(db) ? workerReply({ error: "unauthorized" }, 401) : workerReply({ error: "pilots_unstored" }, 503);
    const body = await readEngineeringCommand(req, maximumPilotBytes).catch(() => null);
    return workerReply(await handleReport(db, body));
  } catch (error) {
    if (error instanceof PilotsError) return workerReply({ error: error.code }, error.status);
    // The class only. No count and no id reaches the log.
    console.error("[hq-pilots] unavailable", (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
    return workerReply({ error: "unavailable" }, 503);
  }
}
