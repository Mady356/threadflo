import { createHash } from "node:crypto";
import { currentOrigin, originKey, supportsOriginExecution } from "@/lib/observability/engineering-origin";
import { currentBaseline } from "@/scripts/engineering-control-plane/phase4/baseline.mjs";
import { canWrite, requiredChecks } from "@/scripts/engineering-control-plane/phase4/workspace-policy.mjs";
import { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { memberIds } from "./graph";
import type { ScopedSession, SessionContext, TransitionPreview } from "./scoped-session";

export function engineeringTransition(goals: WorkspaceStore, session: ScopedSession, handoff: string, finding: string) {
  const knowledge = goals.knowledgeHandoff(handoff);
  if (!knowledge || knowledge.session !== session.id || knowledge.transition || goals.viewWorkspace(handoff).stage !== "handoff" ||
      goals.viewWorkspace(handoff).status !== "paused" || session.status !== "active") throw new Error("scope_unsupported");
  const pinned = knowledge.pinned as SessionContext;
  const baseline = currentBaseline();
  if (baseline.baseline !== pinned.repository || JSON.stringify(pinned) !== JSON.stringify(session.pinned) ||
      !goals.knowledgeCurrent(knowledge)) throw new Error("revalidation_required");
  if (!pinned.findings.some(item => item.id === finding)) throw new Error("scope_unsupported");
  const key = originKey("finding", finding);
  if (!supportsOriginExecution(key)) throw new Error("scope_unsupported");
  const origin = currentOrigin(key);
  if (origin.revision !== baseline.baseline || !origin.paths.length || !origin.paths.every(canWrite) ||
      !pinned.components.every(component => [component, ...memberIds(component)].some(node => origin.nodes.includes(node))))
    throw new Error("scope_unsupported");
  const proof = { handoff, finding, baseline: baseline.baseline, paths: origin.paths, checks: requiredChecks(origin.paths) };
  const digest = createHash("sha256").update(JSON.stringify({ ...proof, context: knowledge, origin: origin.digest })).digest("hex");
  const preview: TransitionPreview = { ...proof, digest };
  return { preview, baseline, origin, knowledge: { ...knowledge, version: session.version } };
}
