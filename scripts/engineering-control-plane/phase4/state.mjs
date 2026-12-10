import { randomUUID } from "node:crypto";
import { activeStates, agentId, hash, json } from "../contract.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";
import { PlanStore } from "../phase3/state.mjs";
import { contractDigest, intake, priorities } from "./contracts.mjs";
import { canWrite, fixturePath, requiredChecks } from "./workspace-policy.mjs";
import { checkedIntegrationReceipt } from "./integration-receipt.mjs";

const done = ["completed", "failed", "cancelled", "integrated", "human_review"];
const publicEvents = new Set(["goal.submitted", "contract.replanned", "verification.requested", "delivery.published", "review.started", "review.unavailable", "model.denied", "correction.requested", "correction.recorded", "delivery.failed", "delivery.retry", "ci.observed", "dispatch.claimed", "dispatch.recovered", "control.requested", "founder.note", "plan.revised", "plan.proposed",
  "knowledge.transition", "origin.captured", "origin.revalidated", "integration.checked", "plan.approved", "task.started", "task.handoff", "workspace.tool", "workspace.isolated", "model.session", "model.allowance", "model.usage",
  "acceptance.check", "review.recorded", "publication.approved", "delivery.recorded", "goal.stopped", "goal.completed"]);

export const reviewRetryReasons = ["model_tool_denied", "model_protocol_rejected", "model_turn_incomplete", "workspace_execution_unavailable"];

const correctionRetryReasons = [...reviewRetryReasons, "model_token_budget", "model_interrupted", "model_tool_budget"];

function retryableCorrection(goal, phase) {
  return goal.status === "failed" && phase.stage === "correction" && phase.approved && phase.approved === phase.plan_hash &&
    correctionRetryReasons.includes(goal.reason);
}

function checkRepairRetryOptions(goal, phase, events, tasks) {
  if (goal.status !== "failed" || !["implementation", "verification_retry"].includes(phase.stage) || !phase.approved || phase.approved !== phase.plan_hash ||
      !tasks.length || tasks.some(task => task.status !== "complete")) return null;
  const approval = events.findLastIndex(event => event.kind === "plan.approved" && event.details.digest === phase.approved);
  if (approval === -1) return null;
  const approvedEvents = events.slice(approval + 1);
  const claim = approvedEvents.findLastIndex(event => event.kind === "dispatch.claimed");
  if (claim === -1) return null;
  const execution = approvedEvents.slice(claim + 1);
  const latestRequest = approvedEvents.findLast(event => event.kind === "verification.requested");
  const retryInterruptedAtStartup = !execution.some(event => event.kind === "workspace.isolated") &&
    latestRequest?.details.reason === "retry_check_repair" && latestRequest.details.source === goal.spec.baseline;
  const failedCheckRepair = execution.findLast(event => event.kind === "model.session")?.details.stage === "correction" &&
    execution.some(event => event.kind === "acceptance.check" && event.details.passed === false);
  const savedCorrection = execution.findLastIndex(event => event.kind === "correction.recorded");
  const savedCandidateFailed = savedCorrection >= 0 && execution.slice(savedCorrection + 1).some(event =>
    event.kind === "acceptance.check" && event.details.passed === false &&
    event.details.candidate === execution[savedCorrection].details.artifact);
  const verifyOnly = phase.stage === "verification_retry" || savedCandidateFailed;
  const verifierStopped = verifyOnly && ["acceptance_failed", "budget_exhausted"].includes(goal.reason);
  const expiredBeforeClaim = goal.reason === "budget_exhausted" && goal.deadline <= approvedEvents[claim].at && retryInterruptedAtStartup;
  if (!verifierStopped && !expiredBeforeClaim &&
      (!correctionRetryReasons.includes(goal.reason) || !(retryInterruptedAtStartup || failedCheckRepair))) return null;

  // Charge the approved wall allowance for every dispatch. Intervals explicitly parked
  // between claims do not consume the allowance, even when the supervisor was offline.
  let elapsed = 0;
  let activeSince = null;
  for (const event of approvedEvents) {
    if (event.kind === "dispatch.claimed") {
      if (activeSince === null) activeSince = event.at;
    } else if (activeSince !== null &&
        ["goal.stopped", "dispatch.recovered", "goal.completed", "review.recorded"].includes(event.kind)) {
      elapsed += Math.max(0, event.at - activeSince);
      activeSince = null;
    }
  }
  const remainingWallMs = goal.spec.budget.wallMs - elapsed;
  return activeSince === null && remainingWallMs > 0 ? { remainingWallMs, verifyOnly } : null;
}

export class WorkspaceStore extends PlanStore {
  constructor(filename) {
    super(filename);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_supervisor (id INTEGER PRIMARY KEY CHECK(id=1), pid INTEGER NOT NULL, observed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS workspace_goals (
        goal TEXT PRIMARY KEY REFERENCES goals(id), priority INTEGER NOT NULL, stage TEXT NOT NULL DEFAULT 'discovery',
        plan TEXT, plan_hash TEXT, approved TEXT, notes TEXT NOT NULL DEFAULT '[]', edits TEXT NOT NULL DEFAULT '{}',
        pending_patch TEXT, pending_hash TEXT, review TEXT, delivery_auth TEXT, delivery TEXT
      );
      CREATE TABLE IF NOT EXISTS workspace_candidates (
        goal TEXT NOT NULL REFERENCES workspace_goals(goal), digest TEXT NOT NULL, verification_key TEXT NOT NULL, patch TEXT NOT NULL,
        source TEXT NOT NULL, review TEXT NOT NULL, PRIMARY KEY(goal,digest,verification_key)
      );
      CREATE TABLE IF NOT EXISTS workspace_tasks (
        goal TEXT NOT NULL REFERENCES workspace_goals(goal), id TEXT NOT NULL, status TEXT NOT NULL, fence INTEGER,
        handoff TEXT, PRIMARY KEY(goal,id)
      );
      CREATE TABLE IF NOT EXISTS workspace_commands (
        actor TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL, goal TEXT NOT NULL REFERENCES workspace_goals(goal),
        PRIMARY KEY(actor,key)
      );
      CREATE TABLE IF NOT EXISTS workspace_origins (
        goal TEXT PRIMARY KEY REFERENCES workspace_goals(goal), kind TEXT NOT NULL, source_id TEXT NOT NULL,
        captured TEXT NOT NULL, reviewed TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS workspace_origins_source ON workspace_origins(kind,source_id);
      CREATE TABLE IF NOT EXISTS workspace_integrations (
        id TEXT PRIMARY KEY, goal TEXT NOT NULL REFERENCES workspace_goals(goal), revision TEXT NOT NULL, receipt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS workspace_integrations_goal ON workspace_integrations(goal,revision);
      CREATE TABLE IF NOT EXISTS workspace_knowledge_handoffs (
        goal TEXT PRIMARY KEY REFERENCES workspace_goals(goal), session TEXT NOT NULL, context TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workspace_knowledge_transitions (
        source TEXT PRIMARY KEY REFERENCES workspace_goals(goal), goal TEXT NOT NULL UNIQUE REFERENCES workspace_goals(goal)
      );
      CREATE INDEX IF NOT EXISTS workspace_handoffs_session ON workspace_knowledge_handoffs(session);
    `);
  }

  pulseWorkspace(pid = process.pid, now = Date.now()) {
    this.write("INSERT INTO workspace_supervisor VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET pid=excluded.pid,observed=excluded.observed", pid, now);
  }

  disconnectWorkspace(pid = process.pid) {
    this.write("DELETE FROM workspace_supervisor WHERE id=1 AND pid=?", pid);
  }

  workspace(id) {
    const row = this.one("SELECT * FROM workspace_goals WHERE goal=?", id);
    if (!row) throw new Error("unknown_goal");
    return { ...row, plan: row.plan && JSON.parse(row.plan), notes: JSON.parse(row.notes), edits: JSON.parse(row.edits),
      review: row.review && JSON.parse(row.review), delivery: row.delivery && JSON.parse(row.delivery) };
  }

  origin(id) {
    const row = this.one("SELECT captured,reviewed FROM workspace_origins WHERE goal=?", id);
    return row ? { captured: JSON.parse(row.captured), reviewed: JSON.parse(row.reviewed) } : null;
  }

  knowledgeHandoff(id) {
    const row = this.one("SELECT context FROM workspace_knowledge_handoffs WHERE goal=?", id);
    return row ? JSON.parse(row.context) : null;
  }

  knowledgeCurrent(knowledge) {
    if (!knowledge) return true;
    const row = this.one("SELECT record FROM scoped_sessions WHERE id=?", knowledge.session);
    const session = row && JSON.parse(row.record);
    if (session?.status !== "active") return false;
    if (knowledge.pinned.completionCriteria && json(knowledge.pinned.completionCriteria) !== json(session.completionCriteria ?? [])) return false;
    if (knowledge.pinned.itemGoals && this.one(`
      SELECT 1 FROM json_each(?) pinned LEFT JOIN scoped_decisions current
        ON json_extract(current.record,'$.goalChange.item')=pinned.key
        AND json_extract(current.record,'$.goalChange.fixture')=?
        AND json_extract(current.record,'$.status')='approved'
        AND json_extract(current.record,'$.authority.mode')='ledger'
      WHERE json_extract(pinned.value,'$.revision') IS NOT json_extract(current.record,'$.authority.revision')
      LIMIT 1`, json(knowledge.pinned.itemGoals), Number(process.env.THREADFLO_BRAIN_MODE === "fixture"))) return false;
    const indexed = knowledge.pinned.decisions.some(item => item.indexed)
      ? JSON.parse(this.one("SELECT record FROM scoped_brain_index WHERE slot=1")?.record ?? "{}").records ?? [] : [];
    return knowledge.pinned.decisions.every(item => {
      if (item.indexed) return indexed.some(record => record.id === item.id && record.authority?.revision === item.authority?.revision);
      const source = this.one("SELECT record FROM scoped_decisions WHERE id=?", item.id);
      if (!source) return false;
      const record = JSON.parse(source.record);
      return record.status === "approved" && record.authority?.revision === item.authority?.revision &&
        record.authority?.mode === item.authority?.mode;
    });
  }

  canReadKnowledgeHandoff(id, actor) {
    if (!this.knowledgeHandoff(id)) return true;
    return Boolean(this.one(`SELECT s.id FROM workspace_knowledge_handoffs h
      JOIN scoped_sessions s ON h.session=s.id WHERE h.goal=? AND
      (json_extract(s.record,'$.creator')=? OR EXISTS(SELECT 1 FROM json_each(s.record,'$.participants') WHERE value=?))`, id, actor, actor));
  }

  commandReceipt(actor, command) {
    if (typeof command?.key !== "string" || !agentId.test(command.key)) return null;
    const prior = this.one("SELECT payload,goal FROM workspace_commands WHERE actor=? AND key=?", actor, command.key);
    if (!prior) return null;
    if (prior.payload !== hash(json(command))) throw new Error("idempotency_conflict");
    if (typeof prior.goal !== "string") throw new Error("unknown_goal");
    return prior.goal;
  }

  /**
   * @param {string} actor
   * @param {any} command
   * @param {any} selection
   * @param {import("../../../lib/observability/engineering-origin").RepositoryOrigin | import("../../../lib/observability/engineering-origin").CapturedOrigin | null} resolvedOrigin
   * @param {{session: string, version: number, pinned: import("../../../lib/living-map/scoped-session").SessionContext, notes: object[], transition?: { source: string, checks: string[] }} | null} knowledge
   */
  dispatch(actor, command, selection = undefined, resolvedOrigin = null, knowledge = null) {
    if (!agentId.test(command?.key ?? "") || !["submit", "approve", "cancel", "pause", "resume", "note", "revise", "replan", "revalidate_origin", "resolve", "request_changes", "authorize_delivery", "retry_delivery", "revalidate", "repair_ci"].includes(command.action)) throw new Error("invalid_command");
    const payload = hash(json(command));
    return this.transaction(() => {
      const prior = this.commandReceipt(actor, command);
      if (prior) return prior;
      const id = command.action === "submit" ? randomUUID() : command.id;
      if (!agentId.test(id ?? "")) throw new Error("invalid_command");
      if (command.action === "submit") {
        const spec = intake(command.objective, command.priority, selection);
        const linked = command.origin !== undefined;
        if (linked && (!resolvedOrigin || !sameOriginReference(command.origin, resolvedOrigin))) throw new Error("invalid_origin");
        const promoted = knowledge?.transition;
        const handoff = (Boolean(knowledge) && !promoted) || (linked && !resolvedOrigin.paths.length);
        if (knowledge && (this.one("SELECT json_extract(record, '$.version') AS version FROM scoped_sessions WHERE id=?", knowledge.session)?.version !== knowledge.version ||
          knowledge.pinned.repository !== spec.baseline || !this.knowledgeCurrent(knowledge))) throw new Error("revalidation_required");
        if (promoted) {
          const previous = this.knowledgeHandoff(promoted.source);
          if (!linked || !resolvedOrigin.paths.length || !previous || previous.transition ||
              this.workspace(promoted.source).stage !== "handoff" || this.get(promoted.source).status !== "paused" ||
              previous.session !== knowledge.session || json(previous.pinned) !== json(knowledge.pinned) ||
              json(previous.notes) !== json(knowledge.notes) || json(requiredChecks(resolvedOrigin.paths)) !== json(promoted.checks) ||
              this.one("SELECT goal FROM workspace_knowledge_transitions WHERE source=?", promoted.source))
            throw new Error("revalidation_required");
        }
        if (linked) spec.originDigest = resolvedOrigin.digest;
        if (knowledge) {
          spec.knowledgeDigest = hash(json(knowledge));
          if (!promoted) spec.budget = { turns: 0, turnMs: 0, wallMs: 0, reservePerTurn: 0, reportedTokens: 0 };
        }
        const digest = hash(json(spec));
        this.write("INSERT INTO goals(id,spec,digest,status,reason) VALUES(?,?,?,?,?)", id, json(spec), digest,
          handoff || promoted ? "paused" : "queued", handoff ? "scope_unsupported" : promoted ? "separate_discovery_required" : null);
        this.write("INSERT INTO tasks VALUES(?,?,?,?)", id, spec.repository, "", handoff ? "Founder handoff" : "Founder discovery");
        if (!handoff) this.write("INSERT INTO approvals VALUES(?,?,?,?)", id, digest, "Founder discovery", Date.now());
        this.write("INSERT INTO workspace_goals(goal,priority,stage) VALUES(?,?,?)", id, priorities[spec.priority], handoff ? "handoff" : "discovery");
        this.event(id, null, "goal.submitted");
        if (knowledge) {
          if (promoted) {
            this.write("INSERT INTO workspace_knowledge_transitions VALUES(?,?)", promoted.source, id);
            this.event(id, null, "knowledge.transition", { source: promoted.source, approvedBy: actor, checks: promoted.checks });
          }
          this.write("INSERT INTO workspace_knowledge_handoffs VALUES(?,?,?)", id, knowledge.session, json(knowledge));
          this.event(id, null, "knowledge.handoff", { session: knowledge.session });
          this.write("INSERT INTO scoped_session_activity(session,actor,at,action,reference) VALUES(?,?,?,?,?)",
            knowledge.session, actor, new Date().toISOString(), promoted ? "engineering.transition" : "engineering.handoff", id);
        }
        if (linked) {
          const packet = json(resolvedOrigin);
          this.write("INSERT INTO workspace_origins VALUES(?,?,?,?,?)", id, resolvedOrigin.kind, resolvedOrigin.id, packet, packet);
          this.event(id, null, "origin.captured", originReceipt(resolvedOrigin));
        }
      } else {
        const phase = this.workspace(id);
        const goal = this.get(id);
        if (command.digest !== goal.digest || command.fence !== goal.fence) throw new Error("stale_goal");
        if (selection && !["replan", "revalidate_origin", "cancel", "pause"].includes(command.action) &&
            (goal.spec.baseline !== selection.baseline || goal.spec.repository !== selection.repository || (goal.spec.ref ?? goal.spec.baseline) !== selection.ref)) {
          throw new Error("baseline_advanced");
        }
        const linked = this.origin(id);
        const connected = this.knowledgeHandoff(id);
        if (connected && !["cancel", "pause"].includes(command.action)) {
          if (!connected.transition || !this.knowledgeCurrent(connected) || ["revise", "replan", "revalidate_origin"].includes(command.action))
            throw new Error("revalidation_required");
        }
        if (connected && !connected.transition && command.action !== "cancel") throw new Error("revalidation_required");
        if (phase.stage === "handoff" && !["cancel", "revalidate_origin"].includes(command.action)) throw new Error("scope_unsupported");
        if (linked && !["pause", "cancel", "revalidate_origin"].includes(command.action) &&
            (!resolvedOrigin || resolvedOrigin.digest !== linked.reviewed.digest)) throw new Error("origin_changed");
        if (command.action === "replan" || command.action === "revalidate_origin") {
          if (!selection || activeStates.includes(goal.status) || goal.status === "cancelled" || this.publishing(id)) throw new Error("invalid_transition");
          const objective = command.objective?.trim() || goal.spec.objective;
          const spec = intake(objective, goal.spec.priority, selection);
          if (command.action === "revalidate_origin") {
            if (!linked || !resolvedOrigin || command.originDigest !== resolvedOrigin.digest ||
                command.originRevision !== resolvedOrigin.revision || linked.reviewed.digest === resolvedOrigin.digest ||
                (linked.captured.kind !== resolvedOrigin.kind || linked.captured.id !== resolvedOrigin.id) || !resolvedOrigin.paths.length) throw new Error("origin_changed");
            this.write("UPDATE workspace_origins SET reviewed=? WHERE goal=?", json(resolvedOrigin), id);
            this.event(id, null, "origin.revalidated", { ...originReceipt(resolvedOrigin), previous: linked.reviewed.digest });
          } else if (phase.plan && goal.spec.baseline === spec.baseline && objective === goal.spec.objective) {
            throw new Error("replan_requires_change");
          }
          if (linked) spec.originDigest = resolvedOrigin.digest;
          const digest = hash(json(spec));
          this.write("DELETE FROM execution_reads WHERE goal=?", id);
          this.write("DELETE FROM execution_paths WHERE goal=?", id);
          this.write("DELETE FROM workspace_tasks WHERE goal=?", id);
          this.write("UPDATE workspace_goals SET stage='discovery',plan=NULL,plan_hash=NULL,approved=NULL,edits='{}',pending_patch=NULL,pending_hash=NULL,review=NULL,delivery_auth=NULL,delivery=NULL WHERE goal=?", id);
          this.write("UPDATE goals SET spec=?,digest=?,status='queued',deadline=NULL,reason=NULL,fence=fence+1 WHERE id=?", json(spec), digest, id);
          this.write("INSERT INTO approvals VALUES(?,?,?,?) ON CONFLICT(goal) DO UPDATE SET digest=excluded.digest,at=excluded.at",
            id, digest, "Founder discovery", Date.now());
          this.event(id, null, "contract.replanned", { previous: goal.spec.baseline, source: spec.baseline, previousPlan: phase.plan_hash });
        } else if (command.action === "approve") {
          if (goal.status !== "planned" || !phase.plan_hash || phase.plan_hash !== command.planDigest) throw new Error("stale_goal");
          if (linked && phase.plan.tasks.some(task => task.writes.some(path => !originCanWrite(linked.reviewed, path)))) throw new Error("scope_unsupported");
          for (const path of phase.plan.reads) this.write("INSERT INTO execution_reads VALUES(?,?)", id, path);
          for (const task of phase.plan.tasks) {
            this.write("INSERT INTO workspace_tasks(goal,id,status) VALUES(?,?,'waiting')", id, task.id);
            for (const path of task.writes) this.write("INSERT INTO execution_paths VALUES(?,?)", id, path);
          }
          this.write("UPDATE workspace_goals SET stage='implementation',approved=plan_hash WHERE goal=?", id);
          this.write("UPDATE goals SET status='queued',deadline=NULL,reason=NULL WHERE id=?", id);
          this.event(id, null, "plan.approved", { digest: phase.plan_hash });
        } else if (command.action === "revise") {
          if (!["planned", "failed"].includes(goal.status) || phase.approved || !["discovery", "approval"].includes(phase.stage)) throw new Error("invalid_transition");
          const spec = intake(command.objective, goal.spec.priority, selection ?? { repository: goal.spec.repository, baseline: goal.spec.baseline, ref: goal.spec.ref ?? goal.spec.baseline });
          if (linked) spec.originDigest = linked.reviewed.digest;
          const digest = hash(json(spec));
          this.write("UPDATE goals SET spec=?,digest=?,status='queued',deadline=NULL,reason=NULL WHERE id=?", json(spec), digest, id);
          this.write("UPDATE approvals SET digest=?,at=? WHERE goal=?", digest, Date.now(), id);
          this.write("UPDATE workspace_goals SET stage='discovery',plan=NULL,plan_hash=NULL WHERE goal=?", id);
          this.event(id, null, "plan.revised");
        } else if (command.action === "note") {
          if (done.includes(goal.status) || typeof command.text !== "string" || !command.text.trim() ||
            command.text.length > 300 || phase.notes.length >= 8 || containsPrivateMaterial(command.text)) throw new Error("invalid_command");
          this.write("UPDATE workspace_goals SET notes=? WHERE goal=?", json([...phase.notes, command.text.trim()]), id);
          this.event(id, null, "founder.note", { count: phase.notes.length + 1 });
        } else if (command.action === "resolve") {
          if (goal.status !== "human_review" || command.patch !== phase.pending_hash || !["accept", "reject"].includes(command.decision)) throw new Error("invalid_transition");
          if (command.decision === "reject") this.write("UPDATE goals SET status='failed',reason='human_rejected' WHERE id=?", id);
          else {
            const e = this.latestEvidence(id, phase.pending_hash);
            if (!e?.result.passed || hash(phase.pending_patch) !== phase.pending_hash) throw new Error("artifact_unavailable");
            this.recordArtifact(e.id, { patch: phase.pending_patch, sha256: phase.pending_hash, name: "candidate.patch" });
            this.write("UPDATE goals SET status='completed',reason='human_review_accepted' WHERE id=?", id);
          }
          this.event(id, null, "review.recorded", { decision: command.decision });
        } else if (["request_changes", "repair_ci"].includes(command.action)) {
          if (!["human_review", "completed"].includes(goal.status) || !phase.pending_hash || command.patch !== phase.pending_hash ||
              this.publishing(id)) throw new Error("invalid_transition");
          let finding = command.text;
          if (command.action === "repair_ci") {
            const ci = this.deliveryEvent(id, ["ci.observed"])?.details;
            if (!ci || ci.candidate !== phase.delivery?.candidate || ci.artifact !== phase.pending_hash || ci.state !== "failure") throw new Error("ci_feedback_unavailable");
            finding = "Address the engineering checks reported by GitHub: " + ci.failures.join(", ");
          }
          this.queueCorrection(id, goal, phase, { finding, requestedBy: command.action === "repair_ci" ? "github_ci" : "founder" });
        } else if (command.action === "authorize_delivery") {
          if (goal.status !== "completed" || phase.delivery_auth || !phase.pending_hash || command.patch !== phase.pending_hash) throw new Error("invalid_transition");
          const destination = command.destination ?? "local-review";
          if (destination !== "local-review" && (!selection?.destination || destination !== selection.destination)) throw new Error("destination_unavailable");
          const accepted = this.latestEvidence(id, phase.pending_hash);
          if (!accepted?.result?.verification?.key) throw new Error("revalidation_required");
          const receipt = { repository: goal.spec.repository, source: goal.spec.baseline, patch: phase.pending_hash,
            plan: phase.approved, verification: accepted.result.verification.key, destination, at: Date.now() };
          this.write("UPDATE workspace_goals SET delivery_auth=? WHERE goal=?", json(receipt), id);
          this.event(id, null, "publication.approved", { destination: receipt.destination, patch: receipt.patch });
        } else if (command.action === "revalidate") {
          if (!["completed", "human_review"].includes(goal.status) || !phase.approved || !phase.pending_hash ||
              command.patch !== phase.pending_hash || this.publishing(id)) throw new Error("invalid_transition");
          this.event(id, null, "verification.requested", { artifact: phase.pending_hash, source: goal.spec.baseline });
          this.write("UPDATE workspace_goals SET stage='implementation',pending_patch=NULL,pending_hash=NULL,review=NULL,delivery_auth=NULL,delivery=NULL WHERE goal=?", id);
          this.write("UPDATE goals SET status='queued',reason='verification_requested',deadline=NULL WHERE id=?", id);
        } else if (command.action === "retry_delivery") {
          if (goal.status !== "completed" || !phase.delivery_auth || command.patch !== phase.pending_hash ||
              this.deliveryEvent(id, ["delivery.failed", "delivery.retry"])?.kind !== "delivery.failed") throw new Error("invalid_transition");
          this.event(id, null, "delivery.retry", { patch: phase.pending_hash });
        } else if (command.action === "resume") {
          const retry = goal.status === "failed" && reviewRetryReasons.includes(goal.reason)
            && phase.approved === phase.plan_hash && phase.approved && this.all("SELECT status FROM workspace_tasks WHERE goal=?", id)
              .every(task => task.status === "complete");
          const correctionRetry = retryableCorrection(goal, phase);
          const checkRepairRetry = goal.status === "failed" && checkRepairRetryOptions(goal, phase, this.status(id).events,
            this.all("SELECT status FROM workspace_tasks WHERE goal=?", id));
          if (goal.status !== "paused" && !retry && !correctionRetry && !checkRepairRetry) throw new Error("invalid_transition");
          if (checkRepairRetry) {
            const { remainingWallMs, verifyOnly } = checkRepairRetry;
            this.write("UPDATE goals SET deadline=? WHERE id=?", Date.now() + remainingWallMs, id);
            if (verifyOnly) {
              this.write("UPDATE workspace_goals SET stage='verification_retry',pending_patch=NULL,pending_hash=NULL,review=NULL,delivery_auth=NULL,delivery=NULL WHERE goal=?", id);
            }
            this.event(id, null, "verification.requested", { reason: "retry_check_repair", source: goal.spec.baseline, remainingWallMs, verifyOnly });
          }
          if (retry && !correctionRetry && !checkRepairRetry) {
            this.write("UPDATE workspace_goals SET stage='review_handoff' WHERE goal=?", id);
            this.write("UPDATE goals SET deadline=NULL WHERE id=?", id);
          }
          this.write("UPDATE goals SET status='queued',reason=NULL WHERE id=?", id);
          this.event(id, null, "control.requested", { action: "resume" });
        } else {
          if (done.includes(goal.status) || goal.control === "cancel" || (command.action === "pause" &&
            ![...activeStates, "queued"].includes(goal.status))) throw new Error("invalid_transition");
          if (activeStates.includes(goal.status)) this.write("UPDATE goals SET control=? WHERE id=?", command.action, id);
          else this.write("UPDATE goals SET status=?,reason=? WHERE id=?", command.action === "pause" ? "paused" : "cancelled", command.action, id);
          this.event(id, null, "control.requested", { action: command.action });
        }
      }
      this.write("INSERT INTO workspace_commands VALUES(?,?,?,?)", actor, command.key, payload, id);
      return id;
    });
  }

  latestEvidence(id, artifact) {
    const entry = this.one(`SELECT a.id,e.result FROM attempts a JOIN evidence e ON e.attempt=a.id
      WHERE a.goal=? AND e.fixture_digest=? ORDER BY a.id DESC LIMIT 1`, id, artifact);
    return entry && { ...entry, result: JSON.parse(entry.result) };
  }

  deliveryEvent(id, kinds = ["delivery.failed", "delivery.retry", "delivery.recorded", "delivery.published", "publication.approved"]) {
    const event = this.one(`SELECT kind,details FROM events WHERE goal=? AND kind IN (${kinds.map(() => "?").join(",")}) ORDER BY id DESC LIMIT 1`, id, ...kinds);
    return event && { kind: event.kind, details: JSON.parse(event.details) };
  }

  publishing(id) {
    return this.deliveryEvent(id, ["publication.started", "delivery.failed", "delivery.published"])?.kind === "publication.started";
  }

  rememberCandidate(id, goal, verdict, review, artifact) {
    this.write("INSERT OR IGNORE INTO workspace_candidates VALUES(?,?,?,?,?,?)", id, artifact.sha256,
      verdict.verification?.key ?? "legacy", artifact.patch, goal.spec.baseline, json(review));
  }

  queueCorrection(id, goal, phase, { finding, requestedBy, paths = phase.plan.tasks.flatMap(task => task.writes) }) {
    if (typeof finding !== "string" || !finding.trim() || finding.length > 1600 || containsPrivateMaterial(finding)) throw new Error("invalid_finding");
    const { count } = this.one("SELECT COUNT(*) count FROM events WHERE goal=? AND kind='correction.requested'", id);
    if (count >= 2) throw new Error("correction_budget_exhausted");
    // The old evidence and patch remain in the audit trail. Only the latest artifact can be delivered.
    for (const task of phase.plan.tasks) {
      if (task.writes.some(path => paths.includes(path))) this.write("UPDATE workspace_tasks SET status='correction_pending' WHERE goal=? AND id=?", id, task.id);
    }
    this.event(id, null, "correction.requested", { finding: finding.trim(), requestedBy, paths, source: goal.spec.baseline, artifact: phase.pending_hash });
    this.write("UPDATE workspace_goals SET stage='correction',pending_patch=NULL,pending_hash=NULL,review=NULL,delivery_auth=NULL,delivery=NULL WHERE goal=?", id);
    this.write("UPDATE goals SET status='queued',reason='changes_requested',pid=NULL,deadline=NULL WHERE id=?", id);
  }

  pendingCorrection(id) {
    const entry = this.deliveryEvent(id, ["correction.requested"]);
    if (!entry) throw new Error("correction_missing");
    return entry.details;
  }

  correctionHandoff(id, fence, attempt, edits, paths, artifact) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["verifying"]);
      if (goal.control) return false;
      const phase = this.workspace(id);
      for (const task of phase.plan.tasks) {
        if (!task.writes.some(path => paths.includes(path))) continue;
        const taskPaths = task.writes.filter(path => Object.hasOwn(edits, path));
        const handoff = { paths: taskPaths, digest: hash(json(taskPaths.map(path => [path, hash(edits[path])]))) };
        this.write("UPDATE workspace_tasks SET status='complete',fence=?,handoff=? WHERE goal=? AND id=?", fence, json(handoff), id, task.id);
        this.event(id, attempt, "task.handoff", { task: task.id, ...handoff });
      }
      this.write("UPDATE workspace_goals SET edits=?,stage='implementation' WHERE goal=?", json(edits), id);
      this.write("UPDATE attempts SET status='edit_recorded' WHERE id=?", attempt);
      this.event(id, attempt, "correction.recorded", { artifact, paths, source: goal.spec.baseline });
      return true;
    });
  }

  deliveryFailure(id, authority, reason) {
    this.transaction(() => {
      if (this.workspace(id).delivery_auth === authority) this.event(id, null, "delivery.failed", { reason });
    });
  }

  discoveredWorkspace(id, fence, attempt, plan) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["verifying"]);
      if (goal.control) return false;
      const linked = this.origin(id);
      if (linked && plan.tasks.some(task => task.writes.some(path => !originCanWrite(linked.reviewed, path)))) throw new Error("scope_unsupported");
      const digest = contractDigest(goal.spec, plan);
      this.write("UPDATE workspace_goals SET plan=?,plan_hash=?,stage='approval' WHERE goal=?", json(plan), digest, id);
      this.write("UPDATE attempts SET status='planned' WHERE id=?", attempt);
      this.write("UPDATE goals SET status='planned',reason='founder_approval_required',pid=NULL,deadline=NULL WHERE id=?", id);
      this.event(id, attempt, "plan.proposed", { digest });
      return true;
    });
  }

  taskStart(id, fence, attempt, task) {
    this.transaction(() => {
      this.owned(id, fence);
      if (!task.depends.every(dependency => this.one("SELECT status FROM workspace_tasks WHERE goal=? AND id=?", id, dependency)?.status === "complete")) {
        throw new Error("task_dependencies_unresolved");
      }
      this.write("UPDATE workspace_tasks SET status='executing',fence=? WHERE goal=? AND id=?", fence, id, task.id);
      this.event(id, attempt, "task.started", { task: task.id, owner: "Codex workspace" });
    });
  }

  handoff(id, fence, attempt, task, edits) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["verifying"]);
      if (goal.control) return false;
      const paths = Object.keys(edits).filter(path => task.writes.includes(path));
      if (!paths.length) throw new Error("task_has_no_changes");
      const handoff = { paths, digest: hash(json(paths.map(path => [path, hash(edits[path])]))) };
      this.write("UPDATE workspace_goals SET edits=? WHERE goal=?", json(edits), id);
      this.write("UPDATE workspace_tasks SET status='complete',handoff=? WHERE goal=? AND id=? AND fence=?", json(handoff), id, task.id, fence);
      this.write("UPDATE attempts SET status='edit_recorded' WHERE id=?", attempt);
      this.event(id, attempt, "task.handoff", { task: task.id, ...handoff });
      return true;
    });
  }

  settle(id, fence, attempt, verdict, review, artifact) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["verifying"]);
      if (goal.control) return false;
      if (artifact.sha256 !== hash(artifact.patch) || verdict.source !== goal.spec.baseline || verdict.artifact !== artifact.sha256) throw new Error("artifact_integrity_failed");
      this.rememberCandidate(id, goal, verdict, review, artifact);
      this.write("INSERT INTO evidence VALUES(?,?,?)", attempt, json(verdict), artifact.sha256);
      this.write("UPDATE workspace_goals SET pending_patch=?,pending_hash=?,review=? WHERE goal=?", artifact.patch, artifact.sha256, json(review), id);
      const state = !verdict.passed ? "failed" : review.result === "ready" ? "completed" : "human_review";
      const reason = !verdict.passed ? "acceptance_failed" : state === "human_review" ? "review_decision_required" : "verified";
      if (state === "completed") this.recordArtifact(attempt, artifact);
      this.write("UPDATE attempts SET status=? WHERE id=?", state, attempt);
      this.write("UPDATE goals SET status=?,pid=NULL,reason=? WHERE id=?", state, reason, id);
      this.event(id, attempt, "review.recorded", review);
      if (state === "completed") this.event(id, attempt, "goal.completed");
      if (verdict.passed && review.result === "changes_requested") {
        const count = this.one("SELECT COUNT(*) count FROM events WHERE goal=? AND kind='correction.requested'", id).count;
        if (count < 2) this.queueCorrection(id, goal, this.workspace(id), { finding: review.finding, paths: review.paths, requestedBy: "independent_reviewer" });
      }
      return true;
    });
  }

  holdForHuman(id, fence, verdict, artifact) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      if (goal.control) return false;
      if (!verdict.passed || verdict.source !== goal.spec.baseline || verdict.artifact !== artifact.sha256 ||
        hash(artifact.patch) !== artifact.sha256 || !verdict.checks.length ||
        verdict.checks.some(check => !check.passed || check.candidate !== artifact.sha256)) throw new Error("artifact_integrity_failed");
      this.write("UPDATE attempts SET status='review_interrupted',child=NULL WHERE goal=? AND fence=? AND status IN ('executing','verifying')", id, fence);
      const outcome = { result: "human_review", finding: "The independent review session did not complete. Inspect the exact patch and passing checks before making a decision." };
      this.rememberCandidate(id, goal, verdict, outcome, artifact);
      const attempt = Number(this.write("INSERT INTO attempts(goal,fence,created,status,tokens) VALUES(?,?,?,'human_review',0)",
        id, fence, Date.now()).lastInsertRowid);
      this.write("INSERT INTO evidence VALUES(?,?,?)", attempt, json(verdict), artifact.sha256);
      this.write("UPDATE workspace_goals SET pending_patch=?,pending_hash=?,review=? WHERE goal=?", artifact.patch, artifact.sha256, json(outcome), id);
      this.write("UPDATE goals SET status='human_review',reason='review_decision_required',pid=NULL WHERE id=?", id);
      this.event(id, attempt, "review.recorded", outcome);
      return true;
    });
  }

  integrationSubject(id) {
    const goal = this.get(id);
    const phase = this.workspace(id);
    const origin = this.origin(id);
    const delivery = phase.delivery;
    const authority = phase.delivery_auth && JSON.parse(phase.delivery_auth);
    const evidence = this.latestEvidence(id, phase.pending_hash)?.result;
    const scope = phase.plan?.tasks.flatMap(task => task.writes);
    if (goal.status !== "completed" || !origin || !authority || !delivery || !scope ||
        contractDigest(goal.spec, phase.plan) !== phase.approved || goal.spec.originDigest !== origin.reviewed.digest ||
        authority.repository !== goal.spec.repository || authority.plan !== phase.approved ||
        authority.source !== goal.spec.baseline || authority.patch !== phase.pending_hash ||
        delivery.source !== authority.source || delivery.sha256 !== authority.patch ||
        delivery.verification !== authority.verification || delivery.destination !== authority.destination ||
        !evidence?.passed || evidence.source !== authority.source || evidence.artifact !== authority.patch ||
        evidence.verification?.key !== authority.verification ||
        !Array.isArray(delivery.files) || !delivery.files.length || delivery.files.some(path => !canWrite(path) || !scope.includes(path))) {
      throw new Error("integration_authority_missing");
    }
    const checks = [...new Set([...phase.plan.checks, ...(delivery.files.some(fixturePath) ? ["candidate-test"] : [])])];
    if (json(evidence.verification.inputs?.checks) !== json(checks) || !Array.isArray(evidence.checks) ||
        evidence.checks.length !== checks.length || checks.some((check, index) => {
          const result = evidence.checks[index];
          return result?.check !== check || result.passed !== true || result.source !== authority.source ||
            result.candidate !== authority.patch || result.verification !== authority.verification;
        })) throw new Error("integration_authority_missing");
    const independent = phase.review?.result === "ready" && phase.review.artifact === authority.patch &&
      phase.review.source === authority.source && phase.review.verification === authority.verification;
    const humanAccepted = goal.reason === "human_review_accepted" &&
      this.deliveryEvent(id, ["review.recorded"])?.details.decision === "accept";
    if (!independent && !humanAccepted) throw new Error("integration_authority_missing");
    return { goal: id, repository: goal.spec.repository, origin: originReceipt(origin.captured), reviewedOrigin: originReceipt(origin.reviewed),
      contract: phase.approved, source: delivery.source, artifact: delivery.sha256, candidate: delivery.candidate, candidateTree: delivery.tree,
      candidateVerifier: authority.verification, review: independent ? "independent_ready" : "founder_accepted", files: delivery.files, checks };
  }

  integrationHistory(id, revision = null) {
    return this.all(`SELECT receipt FROM workspace_integrations WHERE goal=? AND (? IS NULL OR revision=?)
      ORDER BY rowid DESC LIMIT 12`, id, revision, revision).map(row => JSON.parse(row.receipt));
  }

  recordIntegration(id, packet) {
    return this.transaction(() => {
      const receipt = checkedIntegrationReceipt(this.integrationSubject(id), packet);
      const existing = this.one("SELECT receipt FROM workspace_integrations WHERE id=?", receipt.id);
      if (existing) {
        if (existing.receipt !== json(receipt)) throw new Error("integration_receipt_conflict");
        return receipt;
      }
      this.write("INSERT INTO workspace_integrations VALUES(?,?,?,?)", receipt.id, id, receipt.revision, json(receipt));
      this.event(id, null, "integration.checked", { receipt: receipt.id, artifact: receipt.subject.artifact,
        revision: receipt.revision, passed: receipt.passed });
      return receipt;
    });
  }

  integrationFor(id, selection) {
    const history = this.integrationHistory(id);
    if (!history.length) return null;
    let current;
    try { current = this.integrationSubject(id); } catch { return { status: "mismatched", receipt: history[0], history }; }
    const exact = selection?.baseline && this.integrationHistory(id, selection.baseline)
      .find(receipt => json(receipt.subject) === json(current));
    const sameArtifact = history.find(receipt => json(receipt.subject) === json(current));
    const receipt = exact || sameArtifact || history[0];
    const status = exact ? exact.passed ? "verified" : "failed" : sameArtifact ? "stale" : "mismatched";
    return { status, currentRevision: selection?.baseline ?? null, receipt, history };
  }

  viewWorkspace(id, selection) {
    const phase = this.workspace(id);
    const { goal, attempts, events, evidence } = this.status(id);
    const obligations = this.all("SELECT id,status,handoff FROM workspace_tasks WHERE goal=? ORDER BY rowid", id);
    const conflict = goal.status === "queued" ? this.scopeConflict(id) : null;
    const changedBase = selection && (selection.baseline !== goal.spec.baseline || selection.ref !== (goal.spec.ref ?? goal.spec.baseline));
    const delivery = this.deliveryEvent(id);
    const ci = this.deliveryEvent(id, ["ci.observed"])?.details;
    const currentChecks = goal.status === "verifying" ? events.slice(events.findLastIndex(event =>
      ["dispatch.claimed", "correction.recorded"].includes(event.kind)) + 1)
      .filter(event => event.kind === "acceptance.check").map(event => event.details) : [];
    const latestDispatch = events.findLastIndex(event => event.kind === "dispatch.claimed");
    const runningEvents = events.slice(latestDispatch + 1);
    const modelStage = runningEvents.findLast(event => event.kind === "model.session")?.details.stage;
    const fixingChecks = goal.status === "executing" && modelStage === "correction" && phase.stage !== "correction";
    const correction = phase.stage === "correction" ? this.pendingCorrection(id).finding : fixingChecks
      ? "Repairing required checks: " + [...new Set(runningEvents.filter(event =>
        event.kind === "acceptance.check" && !event.details.passed).map(event => event.details.check))].join(", ")
      : null;
    const checkRepairRetry = checkRepairRetryOptions(goal, phase, events, obligations);
    const latestCheck = currentChecks.at(-1);
    const latestChecks = this.latestEvidence(id, phase.pending_hash)?.result ?? (latestCheck ? {
      artifact: latestCheck.candidate, verification: { key: latestCheck.verification },
      checks: currentChecks.filter(check => check.verification === latestCheck.verification),
    } : null);
    return { id, digest: goal.digest, fence: goal.fence, objective: goal.spec.objective, source: goal.spec.baseline,
      stage: fixingChecks ? "correction" : phase.stage, correction,
      priority: goal.spec.priority, status: conflict ? "blocked" : goal.status,
      updatedAt: events.at(-1)?.at ?? null, origin: this.origin(id),
      reason: conflict ? "conflicting_workspace_scope" : goal.reason, blockedBy: conflict ? {
        id: conflict.goal, path: conflict.path, objective: this.get(conflict.goal).spec.objective,
      } : null,
      baselineUpdate: changedBase ? { approved: goal.spec.baseline, current: selection.baseline, ref: selection.ref } : null,
      plan: phase.plan, planDigest: phase.plan_hash, notes: phase.notes, approved: phase.approved,
      tasks: obligations.map(task => ({ ...task, status: task.status === "executing" && !activeStates.includes(goal.status) ? "interrupted" : task.status,
        handoff: task.handoff ? JSON.parse(task.handoff) : null })),
      budget: goal.spec.budget, attempts: attempts.length, usage: attempts.reduce((sum, attempt) => sum + attempt.tokens, 0),
      review: phase.review, artifact: phase.pending_hash, latestChecks, deliveryApproved: !!phase.delivery_auth, delivery: phase.delivery,
      destination: selection?.destination ?? null,
      correctionRetry: Boolean(retryableCorrection(goal, phase)),
      checkRepairRetry: checkRepairRetry !== null, checkRepairVerificationOnly: checkRepairRetry?.verifyOnly ?? false,
      deliveryFailure: phase.delivery_auth && delivery?.kind === "delivery.failed" ? delivery.details.reason : null,
      ci: ci?.artifact === phase.pending_hash && ci?.candidate === phase.delivery?.candidate ? ci : null,
      publication: this.deliveryEvent(id, ["delivery.published"])?.details?.artifact === phase.pending_hash &&
        this.deliveryEvent(id, ["delivery.published"])?.details.candidate === phase.delivery?.candidate
        ? this.deliveryEvent(id, ["delivery.published"]).details : null,
      integration: this.integrationFor(id, selection),
      accounting: operationalAccounting(events, attempts),
      candidates: this.all("SELECT digest,source,review FROM workspace_candidates WHERE goal=? ORDER BY rowid DESC", id)
        .map(candidate => ({ ...candidate, review: JSON.parse(candidate.review) })),
      evidence: evidence.map(row => row.result), events: events.filter(item => publicEvents.has(item.kind)).slice(-110)
        .map(({ kind, at, details }) => ({ kind, at, details })) };
  }

  linkedWork(key, selection, actor = "") {
    const entries = this.all(`SELECT o.goal FROM workspace_origins o JOIN goals g ON g.id=o.goal
      WHERE o.kind=? AND o.source_id=? ORDER BY g.rowid DESC LIMIT 9`, key.kind, key.id);
    return { more: entries.length > 8, goals: entries.slice(0, 8).filter(({ goal }) => this.canReadKnowledgeHandoff(goal, actor)).map(({ goal }) => {
      const view = this.viewWorkspace(goal, selection);
      return {
        id: view.id, objective: view.objective, status: view.status, stage: view.stage, reason: view.reason,
        updatedAt: view.updatedAt, blockedBy: view.blockedBy, baselineUpdate: view.baselineUpdate, source: view.source,
        artifact: view.artifact ?? view.latestChecks?.artifact ?? null, checks: view.latestChecks?.checks?.map(check => ({ check: check.check, passed: check.passed })) ?? [],
        review: view.review, delivery: view.delivery, deliveryApproved: view.deliveryApproved, deliveryFailure: view.deliveryFailure, ci: view.ci,
        checkRepairRetry: view.checkRepairRetry, checkRepairVerificationOnly: view.checkRepairVerificationOnly,
        publication: view.publication, captured: originReceipt(view.origin.captured), reviewedDigest: view.origin.reviewed.digest,
        correction: view.correction,
        followUp: followUpFor(view),
      };
    }) };
  }

  overviewWorkspace(id, selection) {
    const list = this.all(`SELECT g.id,g.status,json_extract(g.spec,'$.objective') objective,w.priority FROM goals g
      JOIN workspace_goals w ON w.goal=g.id ORDER BY g.rowid DESC LIMIT 60`);
    const pulse = this.one("SELECT observed FROM workspace_supervisor WHERE id=1");
    return { goals: list, selected: id ? this.viewWorkspace(id, selection) : null, baseline: selection?.baseline ?? null, online: Boolean(pulse && Date.now() - pulse.observed < 20_000) };
  }

  workspaceArtifact(id) {
    const goal = this.get(id);
    const phase = this.workspace(id);
    if (!phase.pending_patch || !phase.pending_hash || hash(phase.pending_patch) !== phase.pending_hash) throw new Error("artifact_unavailable");
    return { source: goal.spec.baseline, patch: phase.pending_patch, sha256: phase.pending_hash,
      verified: ["completed", "integrated"].includes(goal.status) };
  }
}

function operationalAccounting(events, attempts) {
  const timing = { activeMs: 0, queueMs: 0, approvalMs: 0, modelReviewMs: 0, humanReviewMs: 0, deliveryMs: 0 };
  let stage = "queueMs";
  let previous = events[0]?.at ?? Date.now();
  let retryCount = 0;
  const usage = new Map();
  for (const event of events) {
    if (stage) timing[stage] += Math.max(0, event.at - previous);
    previous = event.at;
    if (event.kind === "model.usage") usage.set(event.attempt, event.details);
    if (["plan.revised", "contract.replanned"].includes(event.kind)) retryCount++;
    if (["goal.submitted", "plan.revised", "contract.replanned", "plan.approved", "correction.requested", "verification.requested"].includes(event.kind) ||
        (event.kind === "control.requested" && event.details.action === "resume")) stage = "queueMs";
    if (event.kind === "dispatch.claimed") stage = "activeMs";
    if (event.kind === "plan.proposed") stage = "approvalMs";
    if (event.kind === "review.started") stage = "modelReviewMs";
    if (event.kind === "review.recorded") stage = event.details.result === "human_review" ? "humanReviewMs" : null;
    if (["publication.approved", "publication.started"].includes(event.kind)) stage = "deliveryMs";
    if (["goal.stopped", "goal.completed", "delivery.recorded", "delivery.published", "delivery.failed"].includes(event.kind)) stage = null;
  }
  if (stage) timing[stage] += Math.max(0, Date.now() - previous);
  const observed = [...usage.values()].reduce((sum, value) => ({
    input: sum.input + value.input, output: sum.output + value.output,
  }), { input: 0, output: 0 });
  const reserved = attempts.reduce((sum, attempt) => {
    const last = usage.get(attempt.id);
    return sum + Math.max(0, attempt.tokens - (last ? last.input + last.output : 0));
  }, 0);
  return { ...timing, observed, reserved, cost: null, discoveryRetries: retryCount };
}


function sameOriginReference(input, packet) {
  return input.kind === packet.kind && input.id === packet.id && input.digest === packet.digest && input.revision === packet.revision;
}

function originReceipt(packet) {
  return { kind: packet.kind, id: packet.id, revision: packet.revision, digest: packet.digest, capturedAt: packet.capturedAt };
}

export function originCanWrite(packet, path) {
  return canWrite(path) && (packet.paths.includes(path) || (packet.paths.length > 0 && fixturePath(path)));
}

export function followUpFor(view) {
  if (!view.origin) return null;
  const linked = view.origin.reviewed;
  return {
    state: view.integration?.status ?? (view.status === "completed" ? "awaiting_integration" : view.stage === "handoff" ? "awaiting_authority" : "awaiting_candidate"),
    outcome: view.objective, acceptance: linked.acceptance, capabilities: linked.capabilities, nodes: linked.nodes,
    candidateVerified: view.status === "completed" && view.latestChecks?.passed === true,
    candidateSource: view.source, candidateRevision: view.delivery?.candidate ?? null,
    method: "After approved integration, verify the acceptance on the integrated revision. For operational claims use the same authorized scope, representative window and sufficient coverage.",
    environment: "Approved integration checkout or separately approved non-production operator environment",
    scope: linked.nodes.length ? linked.nodes.join(", ") : linked.id,
    integration: view.integration,
    limitations: view.integration?.status === "verified"
      ? "Local checks cover the reviewed change on this commit. Deployment and comparable operational outcomes have no evidence here."
      : "Candidate checks and review establish candidate behavior. Deployment and comparable operational outcomes have no evidence here.",
  };
}
