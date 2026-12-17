import { NextRequest, NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { requireControlRoomFounder } from "@/lib/observability/engineering-access";
import { withKnowledge } from "@/lib/living-map/knowledge-ledger";
import { engineeringResponseHeaders as headers, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { authorityMode } from "@/lib/living-map/decision-authority";
import type { FounderReadiness } from "@/lib/living-map/founder-readiness";
import { brainStatus, scopedClientSetup } from "@/lib/living-map/scoped-session-service";
import { SharedKnowledge } from "@/lib/living-map/shared-knowledge";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { modelTurn } from "@/scripts/engineering-control-plane/phase4/app-server.mjs";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

export async function GET() {
  const operator = await requireOperatorUser();
  if (!operator) return reply({ error: "not_found" }, 404);
  const founder = await requireControlRoomFounder(operator);
  const readiness: FounderReadiness = {
    founder: founder ? "verified" : "authorization_required", ledger: "unavailable", brain: null,
    brainWrite: "setup_required", chatgpt: "unverified", scopedClient: "setup_required", worker: "unavailable",
  };
  if (!founder) return reply(readiness);
  readiness.scopedClient = scopedClientSetup();
  try {
    await withKnowledge(founder.mode, false, store => {
      readiness.ledger = "available";
      readiness.brain = brainStatus(store);
      const mode = authorityMode();
      readiness.brainWrite = mode === "fixture" ? "fixture" : mode === "unconfigured" ? "setup_required"
        : !readiness.brain.sectionReady ? "section_required" : "authorization_required";
    });
    // The engineering worker runs on the founder's machine; hosted readiness reports it unavailable.
    if (founder.mode !== "local") return reply(readiness);
    const { store: goals } = openState(process.env.THREADFLO_ENGINEERING_STATE_DIR!, WorkspaceStore);
    try { readiness.worker = (goals as WorkspaceStore).overviewWorkspace(null, undefined).online ? "online" : "offline"; }
    finally { goals.close(); }
  } catch { /* Preserve any status already established against the private ledger. */ }
  return reply(readiness);
}

let probing = false;
export async function POST(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return reply({ error: "not_found" }, 404);
  if (!sameOriginEngineeringCommand(req, founder.origin)) return reply({ error: "origin_denied" }, 403);
  if (probing) return reply({ error: "probe_in_progress" }, 409);
  probing = true;
  try {
    const { root, store } = openState(process.env.THREADFLO_ENGINEERING_STATE_DIR!, SharedKnowledge);
    store.close();
    const result = await modelTurn({ directory: root, probeOnly: true, timeout: 12000,
      prompt: undefined, handle: undefined, outputSchema: undefined, signal: req.signal });
    return reply(result);
  } catch {
    return reply({ state: "probe_unavailable" });
  } finally { probing = false; }
}
