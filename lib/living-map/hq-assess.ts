import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import type { SharedKnowledge } from "./shared-knowledge";
import type { WorkspaceStore } from "@/scripts/engineering-control-plane/phase4/state.mjs";
import type { ComponentRegistry } from "./component-workspace";
import { itemGoal } from "./directory-items";
import { agentName } from "./hq-work";
import { transaction, WorkerError } from "./hq-worker";
import { judgeable, manifestoFor, sourceUrl } from "./manifesto";
import { assessPolicy, readVerdict, verdictProposal, verdictStale } from "./manifesto-verdict";
import { publishedItemGoals, sessionAccess, sessionCommand, type KnowledgeActor } from "./scoped-session-service";

/**
 * Judge jobs: a founder asks two agents on a Mac to judge one map item against its manifesto
 * (docs/architecture/hq-shared-worker.md, "Judging an item against its manifesto").
 * No schema change: the packet is JSON, and `kind: "assess"` tells it from a handoff. The job goes through the
 * same queue, the same plan digest and both approvals. Nothing here starts an agent, approves a plan or sets a rating.
 */

const jobs = "threadflo_hq.worker_jobs";
const open = ["queued", "claimed", "discovery", "awaiting_plan_approval", "running", "candidate_ready", "paused", "stalled"];
export const assessTitle = (name: string) => `Judge ${name} against its manifesto`;
const boundary = "Read only. Two different agents each judge every \"Done means\" criterion and cite files at this commit. " +
  "Nothing is changed, pushed, merged or deployed. The verdict is a suggestion until a founder approves a rating.";

/** The packet a Mac receives. Every field is fixed by HQ: the item, its manifesto file and revision, and the deployed commit. */
export function assessPacket(goal: string, component: string, pin: { repository: string; baseline: string }) {
  const manifesto = manifestoFor(component);
  if (!manifesto) throw new WorkerError("unknown_component", 404);
  // An item nobody wrote criteria for cannot be judged.
  if (!judgeable(manifesto)) throw new WorkerError("no_criteria");
  if (!/^[0-9a-f]{40}$/.test(pin.baseline)) throw new WorkerError("baseline_configuration_required", 503);
  return { goal, kind: "assess" as const,
    spec: { objective: assessTitle(manifesto.name) + "\n" + boundary, priority: "normal", baseline: pin.baseline, repository: pin.repository,
      ref: pin.baseline, policy: assessPolicy, component, manifestoPath: manifesto.path, manifestoRevision: manifesto.revision },
    knowledge: { pinned: { components: [component] } } };
}

/** Queues one judge job with a fresh goal id. One open judge job for an item at a time. */
export async function queueAssessment(db: Pool, founder: string, component: unknown, pin: { repository: string; baseline: string | null }) {
  if (typeof component !== "string" || component.length > 100) throw new WorkerError("invalid_command", 400);
  const goal = randomUUID();
  const packet = assessPacket(goal, component, { repository: pin.repository, baseline: pin.baseline ?? "" });
  return transaction(db, async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["hq-assess:" + component]);
    const { rowCount } = await client.query(`SELECT 1 FROM ${jobs} WHERE packet->>'kind'='assess' AND packet->'spec'->>'component'=$1
      AND state = ANY($2) LIMIT 1`, [component, open]);
    if (rowCount) throw new WorkerError("already_queued");
    await client.query(`INSERT INTO ${jobs}(goal, packet, repository, queued_by) VALUES ($1, $2, $3, $4)`,
      [goal, JSON.stringify(packet), packet.spec.repository, founder]);
    return { goal, state: "queued", control: null };
  });
}

/** Judge jobs are about the map, not a session: every founder may read and control them. */
export async function assessGoals(db: Pool, goals: string[]) {
  if (!goals.length) return [];
  const { rows } = await db.query<{ goal: string }>(`SELECT goal FROM ${jobs} WHERE goal = ANY($1::uuid[]) AND packet->>'kind'='assess'`, [goals]);
  return rows.map(row => row.goal);
}

/** The finished verdict of one judge job, with what the packet pinned. The receipt must agree with the packet. */
export async function finishedVerdict(db: Pool, goal: string) {
  const { rows: [job] } = await db.query(`SELECT state, candidate, packet->'spec' AS spec FROM ${jobs} WHERE goal=$1 AND packet->>'kind'='assess'`, [goal]);
  if (!job) throw new WorkerError("unknown_goal", 404);
  const verdict = job.state === "awaiting_delivery" ? readVerdict(job.candidate) : null;
  if (!verdict || verdict.component !== job.spec.component || verdict.manifestoRevision !== job.spec.manifestoRevision ||
      verdict.base !== job.spec.baseline) throw new WorkerError("invalid_transition");
  return verdict;
}

// A stable id per job and purpose, so pressing the button twice records one proposal.
function derived(goal: string, purpose: string) {
  const hex = createHash("sha256").update(`hq-assess.${purpose}.${goal}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * "Use as suggested rating": records a verdict as an ordinary assessment proposal and submits it for approval, through
 * `sessionCommand` exactly as the session screen does. It never approves. A founder still approves the exact revision.
 * The proposal goes into the founder's active session for the item, or a new one that covers only that item and that
 * the other founders known to HQ can also open.
 */
export async function proposeFromVerdict(db: Pool, founder: string, goal: string, registry: ComponentRegistry,
    ledger: <T>(run: (store: SharedKnowledge, goals: WorkspaceStore) => T) => Promise<T>) {
  const verdict = await finishedVerdict(db, goal);
  const manifesto = manifestoFor(verdict.component);
  // The rating would describe a manifesto that has since changed.
  if (verdictStale(verdict, manifesto?.revision)) throw new WorkerError("verdict_stale");
  const item = registry.components.find(component => component.id === verdict.component);
  const registered = item && itemGoal(item);
  if (!item || !registered) throw new WorkerError("not_rateable");
  const proposal = verdictProposal(verdict, agentName);
  const safe = (value: string | null) => value !== null && !containsPrivateMaterial(value) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
  const unmet = verdict.criteria.filter(criterion => criterion.verdict !== "met").map(criterion => criterion.id);
  const milestone = proposal.milestone === null ? null : safe(proposal.milestone) ? proposal.milestone : `Meet ${unmet.join(", ")} in the manifesto.`;
  const cited = verdict.criteria.flatMap(criterion => criterion.evidence).filter(evidence => !evidence.path.startsWith("withheld"));
  const evidence = [...new Set([sourceUrl(verdict.base, verdict.manifestoPath),
    ...cited.map(one => sourceUrl(verdict.base, one.path, one.lines))])].filter(url => url.length <= 500).slice(0, 8);
  const actor: KnowledgeActor = { id: founder, founder: true };
  const decisionId = derived(goal, "decision");
  return ledger((store, goals) => {
    const existing = store.decision(decisionId);
    if (existing) return { sessionId: existing.sessionId, decisionId, status: existing.status };
    let session = store.sessions(item.id).find(one => one.status === "active" && one.writable.includes(item.id) && sessionAccess(one, actor));
    if (!session) {
      const sessionId = derived(goal, "session");
      // The other founders HQ knows join the new session, so either founder can read and approve the proposal.
      const participants = store.visits().map(visit => visit.founder).filter(id => id !== founder && /^[0-9a-f-]{36}$/.test(id)).slice(0, 11);
      sessionCommand(store, goals, actor, registry, { action: "create", key: derived(goal, "create"), session: sessionId, input: {
        title: ("Rating for " + item.name).slice(0, 100), objective: assessTitle(item.name) + ", then decide its rating.",
        components: [item.id], writable: [item.id], participants } });
      session = store.session(sessionId) ?? undefined;
    }
    if (!session) throw new WorkerError("workspace_unavailable", 503);
    const current = publishedItemGoals(store, item.id)[item.id] ?? { text: registered, revision: null };
    sessionCommand(store, goals, actor, registry, { action: "propose_assessment", key: derived(goal, "propose"), session: session.id,
      version: session.version, input: { id: decisionId, item: item.id, goal: current.text, ...(current.revision && { goalRevision: current.revision }),
        score: proposal.score, rationale: proposal.rationale, evidence, milestone } });
    sessionCommand(store, goals, actor, registry, { action: "submit_decision", key: derived(goal, "submit"), session: session.id,
      version: session.version + 1, input: { id: decisionId, version: 1 } });
    return { sessionId: session.id, decisionId, status: "awaiting_approval" };
  });
}
