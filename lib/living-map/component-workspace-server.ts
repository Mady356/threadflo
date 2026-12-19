import { execFileSync } from "node:child_process";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { localOriginRevision, supportsOriginExecution } from "@/lib/observability/engineering-origin";
import { openState } from "@/scripts/engineering-control-plane/local-state.mjs";
import { currentBaseline, git, gitEnv, repository, safeGit } from "@/scripts/engineering-control-plane/phase4/baseline.mjs";
import { WorkspaceStore, followUpFor } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import { projectComponentRegistry, type ComponentOrigin } from "./component-workspace";

const sha = /^[a-f0-9]{40}$/;
export function componentRegistry() {
  let local: { root: string; revision: string } | null = null;
  if (process.env.SATVASEEKR_APP_ENV === "development" && !process.env.VERCEL) {
    try {
      const root = repository(process.cwd());
      const revision = localOriginRevision(root);
      execFileSync("/usr/bin/git", [...safeGit, "diff", "--quiet", "--no-ext-diff", revision, "--", "lib/living-map/graph.ts"],
        { cwd: root, env: { ...gitEnv, NODE_ENV: "development" }, timeout: 1500, stdio: "ignore" });
      local = { root, revision };
    } catch { /* An unpinned checkout still serves registry descriptions. */ }
  }
  const manualHqBuild = hostedHqConfig() ? process.env.THREADFLO_HQ_SOURCE_SHA : undefined;
  const build = process.env.VERCEL_GIT_COMMIT_SHA ?? manualHqBuild ?? "";
  const revision = local?.revision ?? (sha.test(build) ? build : null);
  const ancestry = new Map<string, boolean>();
  const changes = new Map<string, Set<string> | null>();
  return projectComponentRegistry(revision, (source, paths) => {
    if (source === revision && !local) return [];
    if (!local || !sha.test(source)) return null;
    if (!ancestry.has(source)) {
      try {
        git(local.root, "merge-base", "--is-ancestor", source, local.revision);
        ancestry.set(source, true);
      } catch { ancestry.set(source, false); }
    }
    if (!ancestry.get(source)) return null;
    if (!changes.has(source)) {
      try {
        const paths = git(local.root, "diff", "--no-ext-diff", "--name-only", "--no-renames", "-z", source, "--");
        changes.set(source, new Set(paths.split("\0").filter(Boolean)));
      } catch { changes.set(source, null); }
    }
    const changed = changes.get(source);
    return changed ? paths.filter(path => [...changed].some(file => file === path || file.startsWith(path + "/"))) : null;
  });
}

type Event = { at: number; kind: string; details: Record<string, unknown> };
const eventLabels: Record<string, string> = {
  "goal.submitted": "Goal submitted",
  "plan.approved": "Scoped plan approved",
  "review.recorded": "Candidate review recorded",
  "publication.approved": "Delivery authorized",
  "delivery.recorded": "Local review branch created",
  "delivery.published": "Draft review published",
  "integration.checked": "Integration checks recorded",
};
const eventKinds = [...Object.keys(eventLabels), "acceptance.check"];

function componentHistory(view: ReturnType<WorkspaceStore["viewWorkspace"]>, chain: Event[]) {
  const origin = view.origin?.captured;
  const evidence = view.evidence as { source?: string; artifact?: string; passed?: boolean; checks?: unknown[] }[];
  const events = chain.flatMap(({ at, kind, details }) => {
    const summary = eventLabels[kind];
    if (!summary) return [];
    const revision = [details.revision, details.candidate, details.source]
      .find(item => typeof item === "string" && sha.test(item));
    const result = typeof details.result === "string" ? details.result
      : typeof details.passed === "boolean" ? details.passed ? "passed" : "failed" : null;
    const artifact = [details.artifact, details.sha256, details.patch]
      .find(item => typeof item === "string" && /^[a-f0-9]{64}$/.test(item));
    const contract = kind === "plan.approved" && typeof details.digest === "string" && /^[a-f0-9]{64}$/.test(details.digest)
      ? details.digest : null;
    return [{ at: new Date(at).toISOString(), kind, summary, revision: typeof revision === "string" ? revision : null,
      result, artifact: typeof artifact === "string" ? artifact : null, contract }];
  });
  return {
    observation: origin?.observation ? { at: origin.observation.observedAt, state: origin.observation.state,
      environment: origin.observation.environment, scope: origin.observation.scope } : null,
    origin: origin ? { at: origin.capturedAt, revision: origin.revision, state: origin.recordedStatus, digest: origin.digest } : null,
    candidates: evidence.flatMap(item => {
      if (!item.artifact || !item.source) return [];
      const last = chain.findLast(event => event.kind === "acceptance.check" && event.details.candidate === item.artifact);
      return [{ artifact: item.artifact, revision: item.source, passed: item.passed === true,
        checkCount: item.checks?.length ?? 0, at: last ? new Date(last.at).toISOString() : null }];
    }).slice(-12),
    events,
  };
}

const recentLimit = 35;
export function readComponentWork(directory: string | undefined, actor?: string) {
  if (!directory) return { available: false as const, goals: [], more: false };
  try {
    const store = openState(directory, WorkspaceStore).store as WorkspaceStore;
    try {
      let selection: ReturnType<typeof currentBaseline> | undefined;
      try { selection = currentBaseline(); } catch { /* Keep historical work visible when the pin is unavailable. */ }
      const rows = store.all(`SELECT o.goal AS id, o.kind, o.source_id AS source FROM workspace_origins o
        JOIN goals g ON g.id=o.goal ORDER BY g.rowid DESC LIMIT ?`, recentLimit + 1) as { id: string; kind: ComponentOrigin["kind"]; source: string }[];
      const goals = rows.slice(0, recentLimit).filter(row => store.canReadKnowledgeHandoff(row.id, actor ?? "")).map(row => {
        const view = store.viewWorkspace(row.id, selection);
        const origin = { kind: row.kind, id: row.source };
        const history = store.all(`SELECT at,kind,details FROM events WHERE goal=?
          AND kind IN (${eventKinds.map(() => "?").join(",")}) ORDER BY id`, row.id, ...eventKinds) as (Omit<Event, "details"> & { details: string })[];
        return { id: view.id, objective: view.objective, status: view.status, reason: view.reason, updatedAt: view.updatedAt,
          origin, history: componentHistory(view, history.map(event => ({ ...event, details: JSON.parse(event.details) }))),
          followUp: followUpFor(view), review: view.review?.result ?? null,
          blockedBy: view.blockedBy?.objective ?? null };
      });
      return { available: true as const, goals, more: rows.length > recentLimit };
    } finally { store.close(); }
  } catch {
    return { available: false as const, goals: [], more: false };
  }
}

export type ComponentWork = ReturnType<typeof readComponentWork>;
export type ComponentGoal = ComponentWork["goals"][number];
export const workspaceOrigin = (origin: ComponentOrigin) => ({ ...origin, executable: supportsOriginExecution(origin) });
