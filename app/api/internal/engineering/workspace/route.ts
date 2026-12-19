import { NextRequest, NextResponse } from "next/server";
import { engineeringResponseHeaders, readEngineeringCommand, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { engineeringGoalId, requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { captureOrigin, currentOrigin, originKey, originSelection, type OriginKey } from "@/lib/observability/engineering-origin";
import { verifySessionDecisions } from "@/lib/living-map/session-decision-verification";
import { SharedKnowledge } from "@/lib/living-map/shared-knowledge";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { currentBaseline } from "@/scripts/engineering-control-plane/phase4/baseline.mjs";
import { followUpFor, WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";

import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { withHostedLedger } from "@/lib/living-map/hosted-ledger";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = engineeringResponseHeaders;
const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });
const errors: Record<string, number> = { invalid_command: 400, invalid_objective: 400, unknown_goal: 404, stale_goal: 409,
  idempotency_conflict: 409, invalid_transition: 409, artifact_unavailable: 409, baseline_advanced: 409,
  baseline_configuration_required: 503, baseline_not_approved: 409, invalid_finding: 400, revalidation_required: 409,
  invalid_origin: 400, origin_not_found: 404, origin_changed: 409, origin_source_unavailable: 503, scope_unsupported: 409,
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

function currentRecord(key: OriginKey) {
  try { return currentOrigin(key); }
  catch (error) {
    if (error instanceof Error && ["origin_not_found", "origin_source_unavailable"].includes(error.message)) return null;
    throw error;
  }
}

function goalView(store: WorkspaceStore, id: string, pin: ReturnType<typeof selection> | undefined, actor: string) {
  if (!store.canReadKnowledgeHandoff(id, actor)) throw new Error("unknown_goal");
  const goal = store.viewWorkspace(id, pin);
  const current = goal.origin ? currentRecord(goal.origin.captured) : null;
  return { ...goal, knowledge: store.knowledgeHandoff(id), currentOrigin: current, followUp: followUpFor(goal) };
}

export async function GET(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return reply({ error: "not_found" }, 404);
  const id = req.nextUrl.searchParams.get("id");
  if (id !== null && !engineeringGoalId.test(id)) return reply({ error: "invalid_command" }, 400);
  try {
    if (hostedHqConfig()) {
      const parameters = req.nextUrl.searchParams;
      if ([...parameters.keys()].some(key => key !== "id") || parameters.getAll("id").length > 1) {
        return reply({ error: "scope_unsupported" }, 409);
      }
      return await withHostedLedger(false, (_ledger, store) => {
        if (id && !store.knowledgeHandoff(id)) return reply({ error: "unknown_goal" }, 404);
        const overview = store.overviewWorkspace(null, undefined);
        const goals = overview.goals.filter(item => store.knowledgeHandoff(item.id) && store.canReadKnowledgeHandoff(item.id, founder.id));
        const selected = id ? goalView(store, id, undefined, founder.id) : null;
        return reply({ ...overview, goals, selected, online: false });
      });
    }
    if (req.nextUrl.searchParams.has("patch")) {
      if (!id) return reply({ error: "invalid_command" }, 400);
      return reply(withWorkspace(store => {
        if (!store.canReadKnowledgeHandoff(id, founder.id)) throw new Error("unknown_goal");
        return store.workspaceArtifact(id);
      }));
    }
    const parameters = req.nextUrl.searchParams;
    const pin = selection();
    if (parameters.has("originKind") || parameters.has("originId")) {
      if (id !== null || [...parameters.keys()].sort().join() !== "originId,originKind") throw new Error("invalid_origin");
      const key = originKey(parameters.get("originKind"), parameters.get("originId"));
      return reply(withWorkspace(store => ({
        ...store.linkedWork(key, pin, founder.id), current: currentRecord(key), baseline: pin.baseline,
        online: store.overviewWorkspace(null, pin).online,
      })));
    }
    return reply(withWorkspace(store => {
      const overview = store.overviewWorkspace(null, pin);
      return { ...overview, goals: overview.goals.filter(item => store.canReadKnowledgeHandoff(item.id, founder.id)),
        selected: id ? goalView(store, id, pin, founder.id) : null };
    }));
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return reply({ error: "not_found" }, 404);
  if (hostedHqConfig()) return reply({ error: "scope_unsupported" }, 409);
  if (!sameOriginEngineeringCommand(req, founder.origin)) {
    return reply({ error: "origin_denied" }, 403);
  }
  try {
    const body = await readEngineeringCommand(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid_command");
    const prior = withWorkspace(store => store.commandReceipt(founder.id, body));
    const pin = selection();
    if (prior) return reply(withWorkspace(store => goalView(store, prior, pin, founder.id)));
    let packet = null;
    if (body.action === "submit" && body.origin !== undefined) {
      const requested = originSelection(body.origin);
      packet = await captureOrigin(requested, currentOrigin(requested));
      const latest = currentOrigin(requested);
      if (latest.revision !== packet.revision || latest.digest !== packet.digest) throw new Error("origin_changed");
    } else if (body.action !== "submit" && engineeringGoalId.test(body.id ?? "") && !["pause", "cancel"].includes(body.action)) {
      const knowledge = withWorkspace(store => {
        if (!store.canReadKnowledgeHandoff(body.id, founder.id)) throw new Error("unknown_goal");
        return store.knowledgeHandoff(body.id);
      });
      if (knowledge?.transition && body.action !== "note") {
        const { root, store } = openState(process.env.THREADFLO_ENGINEERING_STATE_DIR!, SharedKnowledge);
        try { await verifySessionDecisions(store as SharedKnowledge, root, knowledge.pinned); }
        catch { throw new Error("revalidation_required"); }
        finally { store.close(); }
      }
      const link = withWorkspace(store => store.origin(body.id));
      if (link) {
        const latest = currentOrigin(link.captured);
        packet = body.action === "revalidate_origin" ? await captureOrigin({
          ...originKey(latest.kind, latest.id), revision: latest.revision, digest: latest.digest,
        }, latest) : latest;
      }
    }
    return reply(withWorkspace(store => {
      if (body.action !== "submit" && engineeringGoalId.test(body.id ?? "") && !store.canReadKnowledgeHandoff(body.id, founder.id)) throw new Error("unknown_goal");
      return goalView(store, store.dispatch(founder.id, body, pin, packet), pin, founder.id);
    }));
  } catch (error) { return fail(error); }
}
