import { NextRequest, NextResponse } from "next/server";
import { componentRegistry, readComponentWork, workspaceOrigin } from "@/lib/living-map/component-workspace-server";
import { founderActivity, type FounderActivity } from "@/lib/living-map/founder-activity";
import { founderName, founderToday, recordVisit, type FounderToday } from "@/lib/living-map/founder-feed";
import { publishedAssessments, publishedItemGoals } from "@/lib/living-map/scoped-session-service";
import { withEngineeringLedger } from "@/lib/living-map/engineering-ledger";
import { requireOperatorUser } from "@/lib/observability/access";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { engineeringResponseHeaders as headers, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Opening Today posts here once. The reply is the same snapshot as GET, and the
// founder's visit is recorded afterwards. Polling refreshes use GET and never write.
export async function POST(req: NextRequest) {
  return snapshot(req);
}

export async function GET() {
  return snapshot();
}

async function snapshot(visit?: NextRequest) {
  const operator = await requireOperatorUser();
  if (!operator) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  const founder = await requireEngineeringFounder(operator);
  if (visit && !founder) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  if (visit && founder && !sameOriginEngineeringCommand(visit, founder.origin)) return NextResponse.json({ error: "origin_denied" }, { status: 403, headers });
  const registry = componentRegistry();
  let assessments = {};
  let itemGoals = {};
  let activity: FounderActivity | undefined;
  let today: FounderToday | undefined;
  let due = false;
  if (founder) {
    const name = founderName(operator);
    try {
      await withEngineeringLedger(false, store => {
        assessments = publishedAssessments(store, { id: founder.id, founder: true }, registry);
        itemGoals = publishedItemGoals(store);
        try {
          activity = founderActivity(store, { id: founder.id, founder: true }, registry.components.map(c => c.id));
        } catch {
          // A failed summary must not erase the approval inbox or imply an empty queue.
          activity = undefined;
        }
        try {
          ({ due, ...today } = founderToday(store, { id: founder.id, founder: true }, registry.components.map(c => c.id), name));
        } catch { today = undefined; }
      });
    } catch { return NextResponse.json({ error: "knowledge_unavailable" }, { status: 503, headers }); }
    // The list above was read against the earlier visit. A failed write leaves Today readable and is retried on the next open.
    if (visit && due) await withEngineeringLedger(true, store => recordVisit(store, founder.id, name)).catch(() => undefined);
  }
  return NextResponse.json({
    assessments, itemGoals, activity, today, checkedAt: new Date().toISOString(),
    schemaVersion: 1, registry,
    notesAllowed: Boolean(founder),
    designFixture: Boolean(founder && process.env.THREADFLO_MAP_DESIGN_FIXTURE === "1" &&
      process.env.THREADFLO_BRAIN_MODE === "fixture" && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")),
    author: founder?.id ?? null,
    work: readComponentWork(founder ? process.env.THREADFLO_ENGINEERING_STATE_DIR : undefined, founder?.id),
    origins: founder ? [
      ...registry.findings.map(finding => workspaceOrigin({ kind: "finding", id: finding.id })),
      ...registry.investigations.map(item => workspaceOrigin({ kind: "investigation", id: item.id })),
    ] : [],
  }, { headers });
}
