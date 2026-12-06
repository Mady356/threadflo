import { NextRequest, NextResponse } from "next/server";
import { engineeringResponseHeaders, readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { engineeringGoalId, requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { currentBaseline } from "@/scripts/engineering-control-plane/phase4/baseline.mjs";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = engineeringResponseHeaders;
const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });
const errors: Record<string, number> = { invalid_command: 400, invalid_objective: 400, unknown_goal: 404, stale_goal: 409,
  idempotency_conflict: 409, invalid_transition: 409, artifact_unavailable: 409, baseline_advanced: 409,
  baseline_configuration_required: 503, baseline_not_approved: 409, invalid_finding: 400, revalidation_required: 409,
  correction_budget_exhausted: 409, replan_requires_change: 409, destination_unavailable: 409, ci_feedback_unavailable: 409 };

function fail(error: unknown) {
  const code = error instanceof Error && Object.hasOwn(errors, error.message) ? error.message : "workspace_unavailable";
  return reply({ error: code }, errors[code] ?? 503);
}

function withWorkspace<T>(run: (store: WorkspaceStore) => T) {
  const directory = process.env.THREADFLO_ENGINEERING_STATE_DIR;
  if (!directory) throw new Error("workspace_unavailable");
  const { store } = openState(directory, WorkspaceStore);
  try { return run(store as WorkspaceStore); }
  finally { store.close(); }
}

function selection() {
  const base = currentBaseline();
  const destination = process.env.THREADFLO_ENGINEERING_REVIEW_DESTINATION;
  return { ...base, destination: destination && /^github:[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]+#[A-Za-z0-9/_-]+$/.test(destination)
    ? destination : undefined };
}

export async function GET(req: NextRequest) {
  if (!await requireEngineeringFounder()) return reply({ error: "not_found" }, 404);
  const id = req.nextUrl.searchParams.get("id");
  if (id !== null && !engineeringGoalId.test(id)) return reply({ error: "invalid_command" }, 400);
  try {
    if (req.nextUrl.searchParams.has("patch")) {
      if (!id) return reply({ error: "invalid_command" }, 400);
      return reply(withWorkspace(store => store.workspaceArtifact(id)));
    }
    return reply(withWorkspace(store => store.overviewWorkspace(id, selection())));
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return reply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, founder.origin)) {
    return reply({ error: "origin_denied" }, 403);
  }
  try {
    const body = await readEngineeringCommand(req);
    const pin = selection();
    return reply(withWorkspace(store => store.viewWorkspace(store.dispatch(founder.id, body, pin), pin)));
  } catch (error) { return fail(error); }
}
