import { NextResponse } from "next/server";
import { componentRegistry, readComponentWork, workspaceOrigin } from "@/lib/living-map/component-workspace-server";
import { founderActivity, type FounderActivity } from "@/lib/living-map/founder-activity";
import { SharedKnowledge } from "@/lib/living-map/shared-knowledge";
import { publishedAssessments, publishedItemGoals } from "@/lib/living-map/scoped-session-service";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { requireOperatorUser } from "@/lib/observability/access";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { engineeringResponseHeaders as headers } from "@/lib/observability/engineering-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const operator = await requireOperatorUser();
  if (!operator) return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  const founder = await requireEngineeringFounder(operator);
  const registry = componentRegistry();
  let assessments = {};
  let itemGoals = {};
  let activity: FounderActivity | undefined;
  if (founder) {
    try {
      const { store } = openState(process.env.THREADFLO_ENGINEERING_STATE_DIR, SharedKnowledge);
      try {
        assessments = publishedAssessments(store as SharedKnowledge, { id: founder.id, founder: true }, registry);
        itemGoals = publishedItemGoals(store as SharedKnowledge);
        try {
          activity = founderActivity(store as SharedKnowledge, { id: founder.id, founder: true }, registry.components.map(c => c.id));
        } catch {
          // A failed summary must not erase the approval inbox or imply an empty queue.
          activity = undefined;
        }
      }
      finally { store.close(); }
    } catch { return NextResponse.json({ error: "knowledge_unavailable" }, { status: 503, headers }); }
  }
  return NextResponse.json({
    assessments, itemGoals, activity, checkedAt: new Date().toISOString(),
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
