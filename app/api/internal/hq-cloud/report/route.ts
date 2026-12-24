import type { NextRequest } from "next/server";
import { cloudConfig } from "@/lib/living-map/hq-cloud-config";
import { cloudLimits, cloudReport, CloudRefusal } from "@/lib/living-map/hq-cloud";
import { noticeFrom } from "@/lib/living-map/hq-notify";
import { announce, redrawPlan, workerDatabase, workerFailure, workerReply } from "@/lib/living-map/hq-worker-http";
import { readEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** What a cloud session tells HQ about its one job (docs/architecture/hq-cloud.md). The key in the body is its only proof. */
export async function POST(req: NextRequest) {
  try {
    const db = workerDatabase(req);
    if (!db) return workerReply({ error: "not_found" }, 404);
    const body = await readEngineeringCommand(req, cloudLimits.body).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return workerReply({ error: "refused", say: "Send one JSON object." }, 400);
    const { say, notice } = await cloudReport(db, body as Record<string, unknown>, cloudConfig());
    if (notice) {
      announce(db, noticeFrom(notice.route, notice.input, notice.output));
      redrawPlan(db, notice.input.goal);
    }
    return workerReply({ ok: true, say });
  } catch (error) {
    if (error instanceof CloudRefusal) return workerReply({ error: error.code, say: error.say }, error.status);
    return workerFailure(error);
  }
}
