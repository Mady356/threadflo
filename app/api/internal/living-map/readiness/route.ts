import { NextRequest, NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { requireEngineeringFounder } from "@/lib/observability/engineering-goals";
import { engineeringResponseHeaders as headers, sameOriginEngineeringCommand } from "@/lib/observability/engineering-http";
import { authorityMode } from "@/lib/living-map/decision-authority";
import type { FounderReadiness } from "@/lib/living-map/founder-readiness";
import { brainStatus, scopedClientSetup } from "@/lib/living-map/scoped-session-service";
import { SharedKnowledge } from "@/lib/living-map/shared-knowledge";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { modelTurn } from "@/scripts/engineering-control-plane/phase4/app-server.mjs";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";

import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { withHostedLedger } from "@/lib/living-map/hosted-ledger";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

export async function GET() {
  const operator = await requireOperatorUser();
  if (!operator) return reply({ error: "not_found" }, 404);
  const founder = await requireEngineeringFounder(operator);
  const readiness: FounderReadiness = {
    founder: founder ? "verified" : "authorization_required", ledger: "unavailable", brain: null,
    brainWrite: "setup_required", chatgpt: "unverified", scopedClient: "setup_required", worker: "unavailable",
  };
  if (!founder) return reply(readiness);
  if (hostedHqConfig()) {
    try {
      readiness.brain = await withHostedLedger(false, store => brainStatus(store));
      readiness.ledger = "available";
    } catch { /* Report unavailable when the managed ledger cannot be read. */ }
    return reply(readiness);
  }
  readiness.scopedClient = scopedClientSetup();
  try {
    const directory = process.env.THREADFLO_ENGINEERING_STATE_DIR!;
    const { store } = openState(directory, SharedKnowledge);
    try {
      readiness.ledger = "available";
      readiness.brain = brainStatus(store as SharedKnowledge);
      const mode = authorityMode();
      readiness.brainWrite = mode === "fixture" ? "fixture" : mode === "unconfigured" ? "setup_required"
        : !readiness.brain.sectionReady ? "section_required" : "authorization_required";
    } finally { store.close(); }
    const { store: goals } = openState(directory, WorkspaceStore);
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
  if (hostedHqConfig()) return reply({ state: "probe_unavailable" }, 409);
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
