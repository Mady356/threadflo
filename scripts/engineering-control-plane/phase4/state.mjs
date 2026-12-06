import { randomUUID } from "node:crypto";
import { activeStates, agentId, hash, json } from "../contract.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";
import { PlanStore } from "../phase3/state.mjs";
import { contractDigest, intake, priorities } from "./contracts.mjs";

const done = ["completed", "failed", "cancelled", "integrated", "human_review"];
const publicEvents = new Set(["dispatch.claimed", "dispatch.recovered", "control.requested", "founder.note", "plan.revised", "plan.proposed",
  "plan.approved", "task.started", "task.handoff", "workspace.tool", "workspace.isolated", "model.session", "model.usage",
  "acceptance.check", "review.recorded", "publication.approved", "delivery.recorded", "goal.stopped", "goal.completed"]);

export const reviewRetryReasons = ["model_tool_denied", "model_protocol_rejected", "model_turn_incomplete", "workspace_execution_unavailable"];

export class WorkspaceStore extends PlanStore {
  constructor(filename) {
    super(filename);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_goals (
        goal TEXT PRIMARY KEY REFERENCES goals(id), priority INTEGER NOT NULL, stage TEXT NOT NULL DEFAULT 'discovery',
        plan TEXT, plan_hash TEXT, approved TEXT, notes TEXT NOT NULL DEFAULT '[]', edits TEXT NOT NULL DEFAULT '{}',
        pending_patch TEXT, pending_hash TEXT, review TEXT, delivery_auth TEXT, delivery TEXT
      );
      CREATE TABLE IF NOT EXISTS workspace_tasks (
        goal TEXT NOT NULL REFERENCES workspace_goals(goal), id TEXT NOT NULL, status TEXT NOT NULL, fence INTEGER,
        handoff TEXT, PRIMARY KEY(goal,id)
      );
      CREATE TABLE IF NOT EXISTS workspace_commands (
        actor TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL, goal TEXT NOT NULL REFERENCES workspace_goals(goal),
        PRIMARY KEY(actor,key)
      );
    `);
  }

  workspace(id) {
    const row = this.one("SELECT * FROM workspace_goals WHERE goal=?", id);
    if (!row) throw new Error("unknown_goal");
    return { ...row, plan: row.plan && JSON.parse(row.plan), notes: JSON.parse(row.notes), edits: JSON.parse(row.edits),
      review: row.review && JSON.parse(row.review), delivery: row.delivery && JSON.parse(row.delivery) };
  }

  dispatch(actor, command) {
    if (!agentId.test(command?.key ?? "") || !["submit", "approve", "cancel", "pause", "resume", "note", "revise", "resolve", "authorize_delivery"].includes(command.action)) throw new Error("invalid_command");
    const payload = hash(json(command));
    return this.transaction(() => {
      const prior = this.one("SELECT payload,goal FROM workspace_commands WHERE actor=? AND key=?", actor, command.key);
      if (prior) {
        if (prior.payload !== payload) throw new Error("idempotency_conflict");
        return prior.goal;
      }
      const id = command.action === "submit" ? randomUUID() : command.id;
      if (!agentId.test(id ?? "")) throw new Error("invalid_command");
      if (command.action === "submit") {
        const spec = intake(command.objective, command.priority);
        const digest = hash(json(spec));
        this.write("INSERT INTO goals(id,spec,digest,status) VALUES(?,?,?,'queued')", id, json(spec), digest);
        this.write("INSERT INTO tasks VALUES(?,?,?,?)", id, spec.repository, "", "Founder discovery");
        this.write("INSERT INTO approvals VALUES(?,?,?,?)", id, digest, "Founder discovery", Date.now());
        this.write("INSERT INTO workspace_goals(goal,priority) VALUES(?,?)", id, priorities[spec.priority]);
        this.event(id, null, "goal.submitted");
      } else {
        const phase = this.workspace(id);
        const goal = this.get(id);
        if (command.digest !== goal.digest || command.fence !== goal.fence) throw new Error("stale_goal");
        if (command.action === "approve") {
          if (goal.status !== "planned" || !phase.plan_hash || phase.plan_hash !== command.planDigest) throw new Error("stale_goal");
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
          const spec = intake(command.objective, goal.spec.priority);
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
            const e = this.one(`SELECT a.id,e.result FROM attempts a JOIN evidence e ON e.attempt=a.id
              WHERE a.goal=? ORDER BY a.id DESC LIMIT 1`, id);
            if (!e || !JSON.parse(e.result).passed || hash(phase.pending_patch) !== phase.pending_hash) throw new Error("artifact_unavailable");
            this.recordArtifact(e.id, { patch: phase.pending_patch, sha256: phase.pending_hash, name: "candidate.patch" });
            this.write("UPDATE goals SET status='completed',reason='human_review_accepted' WHERE id=?", id);
          }
          this.event(id, null, "review.recorded", { decision: command.decision });
        } else if (command.action === "authorize_delivery") {
          if (goal.status !== "completed" || phase.delivery_auth || !phase.pending_hash || command.patch !== phase.pending_hash) throw new Error("invalid_transition");
          const receipt = { repository: goal.spec.repository, source: goal.spec.baseline, patch: phase.pending_hash,
            plan: phase.approved, destination: "local-review", at: Date.now() };
          this.write("UPDATE workspace_goals SET delivery_auth=? WHERE goal=?", json(receipt), id);
          this.event(id, null, "publication.approved", { destination: receipt.destination, patch: receipt.patch });
        } else if (command.action === "resume") {
          const retry = goal.status === "failed" && reviewRetryReasons.includes(goal.reason)
            && phase.approved === phase.plan_hash && phase.approved && this.all("SELECT status FROM workspace_tasks WHERE goal=?", id)
              .every(task => task.status === "complete");
          if (goal.status !== "paused" && !retry) throw new Error("invalid_transition");
          if (retry) {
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

  discoveredWorkspace(id, fence, attempt, plan) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["verifying"]);
      if (goal.control) return false;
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
      if (artifact.sha256 !== hash(artifact.patch)) throw new Error("artifact_integrity_failed");
      this.write("INSERT INTO evidence VALUES(?,?,?)", attempt, json(verdict), artifact.sha256);
      this.write("UPDATE workspace_goals SET pending_patch=?,pending_hash=?,review=? WHERE goal=?", artifact.patch, artifact.sha256, json(review), id);
      const state = !verdict.passed ? "failed" : review.result === "ready" ? "completed" : "human_review";
      const reason = !verdict.passed ? "acceptance_failed" : state === "human_review" ? "review_decision_required" : "verified";
      if (state === "completed") this.recordArtifact(attempt, artifact);
      this.write("UPDATE attempts SET status=? WHERE id=?", state, attempt);
      this.write("UPDATE goals SET status=?,pid=NULL,reason=? WHERE id=?", state, reason, id);
      this.event(id, attempt, "review.recorded", review);
      if (state === "completed") this.event(id, attempt, "goal.completed");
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
      const attempt = Number(this.write("INSERT INTO attempts(goal,fence,created,status,tokens) VALUES(?,?,?,'human_review',0)",
        id, fence, Date.now()).lastInsertRowid);
      this.write("INSERT INTO evidence VALUES(?,?,?)", attempt, json(verdict), artifact.sha256);
      this.write("UPDATE workspace_goals SET pending_patch=?,pending_hash=?,review=? WHERE goal=?", artifact.patch, artifact.sha256, json(outcome), id);
      this.write("UPDATE goals SET status='human_review',reason='review_decision_required',pid=NULL WHERE id=?", id);
      this.event(id, attempt, "review.recorded", outcome);
      return true;
    });
  }

  viewWorkspace(id) {
    const phase = this.workspace(id);
    const { goal, attempts, events, evidence } = this.status(id);
    const obligations = this.all("SELECT id,status,handoff FROM workspace_tasks WHERE goal=? ORDER BY rowid", id);
    const conflict = goal.status === "queued" ? this.scopeConflict(id) : null;
    return { id, digest: goal.digest, fence: goal.fence, objective: goal.spec.objective, source: goal.spec.baseline,
      stage: phase.stage, priority: goal.spec.priority, status: conflict ? "blocked" : goal.status,
      reason: conflict ? "conflicting_workspace_scope" : goal.reason, blockedBy: conflict?.goal ?? null,
      plan: phase.plan, planDigest: phase.plan_hash, notes: phase.notes, approved: phase.approved,
      tasks: obligations.map(task => ({ ...task, status: task.status === "executing" && !activeStates.includes(goal.status) ? "interrupted" : task.status,
        handoff: task.handoff ? JSON.parse(task.handoff) : null })),
      budget: goal.spec.budget, attempts: attempts.length, usage: attempts.reduce((sum, attempt) => sum + attempt.tokens, 0),
      review: phase.review, artifact: phase.pending_hash, deliveryApproved: !!phase.delivery_auth, delivery: phase.delivery,
      evidence: evidence.map(row => row.result), events: events.filter(item => publicEvents.has(item.kind)).slice(-110)
        .map(({ kind, at, details }) => ({ kind, at, details })) };
  }

  overviewWorkspace(id) {
    const list = this.all(`SELECT g.id,g.status,json_extract(g.spec,'$.objective') objective,w.priority FROM goals g
      JOIN workspace_goals w ON w.goal=g.id ORDER BY g.rowid DESC LIMIT 60`);
    const pulse = this.one("SELECT observed FROM v2_worker WHERE id=1");
    return { goals: list, selected: id ? this.viewWorkspace(id) : null, online: Boolean(pulse && Date.now() - pulse.observed < 20_000) };
  }

  workspaceArtifact(id) {
    const goal = this.get(id);
    const phase = this.workspace(id);
    if (!phase.pending_patch || !phase.pending_hash || hash(phase.pending_patch) !== phase.pending_hash) throw new Error("artifact_unavailable");
    return { source: goal.spec.baseline, patch: phase.pending_patch, sha256: phase.pending_hash,
      verified: ["completed", "integrated"].includes(goal.status) };
  }
}
