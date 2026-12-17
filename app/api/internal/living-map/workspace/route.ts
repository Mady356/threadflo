import { NextResponse } from "next/server";
import { componentRegistry, readComponentWork, workspaceOrigin } from "@/lib/living-map/component-workspace-server";
import { founderActivity, type FounderActivity } from "@/lib/living-map/founder-activity";
import { publishedAssessments, publishedItemGoals } from "@/lib/living-map/scoped-session-service";
import { withKnowledge } from "@/lib/living-map/knowledge-ledger";
import { requireOperatorUser } from "@/lib/observability/access";
import { requireControlRoomFounder } from "@/lib/observability/engineering-access";
import { engineeringResponseHeaders as headers } from "@/lib/observability/engineering-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const operator = await requireOperatorUser();
  if (!operator) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  const founder = await requireControlRoomFounder(operator);
  const registry = componentRegistry();
  let assessments = {};
  let itemGoals = {};
  let activity: FounderActivity | undefined;
  if (founder) {
    try {
      await withKnowledge(founder.mode, false, store => {
        assessments = publishedAssessments(store, { id: founder.id, founder: true }, registry);
        itemGoals = publishedItemGoals(store);
        try {
          activity = founderActivity(store, { id: founder.id, founder: true }, registry.components.map(c => c.id));
        } catch {
          // A failed summary must not erase the approval inbox or imply an empty queue.
          activity = undefined;
        }
      });
    } catch { return NextResponse.json({ error: "knowledge_unavailable" }, { status: 503, headers }); }
  }
  return NextResponse.json({
    assessments, itemGoals, activity, checkedAt: new Date().toISOString(),
    schemaVersion: 1, registry,
    notesAllowed: Boolean(founder),
    designFixture: Boolean(founder && process.env.THREADFLO_MAP_DESIGN_FIXTURE === "1" &&
      process.env.THREADFLO_BRAIN_MODE === "fixture" && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")),
    author: founder?.id ?? null,
    work: readComponentWork(founder?.mode === "local" ? process.env.THREADFLO_ENGINEERING_STATE_DIR : undefined, founder?.id),
    origins: founder?.mode === "local" ? [
      ...registry.findings.map(finding => workspaceOrigin({ kind: "finding", id: finding.id })),
      ...registry.investigations.map(item => workspaceOrigin({ kind: "investigation", id: item.id })),
    ] : [],
  }, { headers });
}
