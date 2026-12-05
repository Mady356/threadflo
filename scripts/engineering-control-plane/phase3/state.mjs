import { randomUUID } from "node:crypto";
import { agentId, hash, json } from "../contract.mjs";
import { GoalStore } from "../phase2/state.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";
import { goalSpec, planDigest, policies } from "./policies.mjs";

const running = ["planning", "executing", "verifying"];
const final = ["completed", "failed", "cancelled", "human_review"];
const visible = new Set(["dispatch.claimed", "attempt.started", "turn.started", "model.session", "thread.started",
  "turn.completed", "discovery.finished", "scope.approved", "verification.recorded", "review.recorded",
  "goal.completed", "control.requested", "goal.stopped", "dispatch.recovered", "founder.note", "baseline.recorded"]);

export class PlanStore extends GoalStore {
  constructor(filename) {
    super(filename);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS v3_goals (
        goal TEXT PRIMARY KEY REFERENCES goals(id), stage TEXT NOT NULL, plan TEXT, plan_hash TEXT, snapshot TEXT,
        approved TEXT, notes TEXT NOT NULL DEFAULT '[]', review TEXT, elapsed INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS v3_review_patches (
        goal TEXT PRIMARY KEY REFERENCES goals(id), patch TEXT NOT NULL, sha256 TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS v3_commands (
        actor TEXT NOT NULL, key TEXT NOT NULL, request TEXT NOT NULL, goal TEXT NOT NULL REFERENCES goals(id), PRIMARY KEY(actor,key)
      );
    `);
  }

  phase(id) {
    const row = this.one("SELECT * FROM v3_goals WHERE goal=?", id);
    if (!row) throw new Error("unknown_goal");
    return { ...row, plan: row.plan ? JSON.parse(row.plan) : null, notes: JSON.parse(row.notes), review: row.review ? JSON.parse(row.review) : null };
  }

  send(actor, input) {
    if (!input || !agentId.test(input.key ?? "") || !["create", "approve", "pause", "cancel", "resume", "note"].includes(input.action)) throw new Error("invalid_command");
    const request = hash(json(input));
    return this.transaction(() => {
      const prior = this.one("SELECT request,goal FROM v3_commands WHERE actor=? AND key=?", actor, input.key);
      if (prior) {
        if (prior.request !== request) throw new Error("idempotency_conflict");
        return prior.goal;
      }
      const id = input.action === "create" ? randomUUID() : input.id;
      if (!agentId.test(id ?? "")) throw new Error("invalid_command");
      if (input.action === "create") {
        const spec = goalSpec(input.spec);
        const digest = hash(json(spec));
        this.write("INSERT INTO goals(id,spec,digest,status) VALUES(?,?,?,'queued')", id, json(spec), digest);
        this.write("INSERT INTO tasks VALUES(?,?,?,?)", id, spec.repository, "", "Founder-approved read-only discovery");
        this.write("INSERT INTO v3_goals(goal,stage) VALUES(?,'discovery')", id);
        this.write("INSERT INTO approvals VALUES(?,?,?,?)", id, digest, "Founder-approved read-only discovery", Date.now());
        this.event(id, null, "goal.submitted");
      } else {
        const phase = this.phase(id);
        const goal = this.get(id);
        if (input.digest !== goal.digest || input.fence !== goal.fence) throw new Error("stale_goal");
        if (input.action === "approve") {
          if (goal.status !== "planned" || phase.stage !== "approval" || phase.plan_hash !== input.planDigest) throw new Error("stale_goal");
          for (const path of phase.plan.files) this.write("INSERT INTO execution_paths VALUES(?,?)", id, path);
          this.write("UPDATE v3_goals SET stage='implementation',approved=? WHERE goal=?", phase.plan_hash, id);
          this.write("UPDATE goals SET status='queued',deadline=NULL WHERE id=?", id);
          this.event(id, null, "scope.approved", { digest: phase.plan_hash, paths: phase.plan.files });
        } else if (input.action === "note") {
          const note = input.note;
          if (final.includes(goal.status) || typeof note !== "string" || !note.trim() || note.length > 300
            || phase.notes.length >= 8 || containsPrivateMaterial(note)) throw new Error("invalid_command");
          this.write("UPDATE v3_goals SET notes=? WHERE goal=?", json([...phase.notes, note.trim()]), id);
          this.event(id, null, "founder.note", { count: phase.notes.length + 1 });
        } else if (input.action === "resume") {
          if (goal.status !== "paused") throw new Error("invalid_transition");
          this.write("UPDATE goals SET status='queued',reason=NULL WHERE id=?", id);
          this.event(id, null, "control.requested", { action: "resume" });
        } else {
          if (final.includes(goal.status) || goal.control === "cancel" ||
            (input.action === "pause" && ![...running, "queued"].includes(goal.status))) throw new Error("invalid_transition");
          if (running.includes(goal.status)) this.write("UPDATE goals SET control=? WHERE id=?", input.action, id);
          else this.write("UPDATE goals SET status=?,reason=? WHERE id=?", input.action === "cancel" ? "cancelled" : "paused", input.action, id);
          this.event(id, null, "control.requested", { action: input.action });
        }
      }
      this.write("INSERT INTO v3_commands VALUES(?,?,?,?)", actor, input.key, request, id);
      return id;
    });
  }

  discovered(id, fence, attempt, plan, snapshot, used) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["verifying"]);
      if (goal.control) return false;
      const digest = planDigest(goal.spec, plan, snapshot);
      const readOnly = policies[goal.spec.policy].writes === 0;
      this.write("UPDATE v3_goals SET stage=?, plan=?, plan_hash=?, snapshot=?,elapsed=? WHERE goal=?",
        readOnly ? "discovery" : "approval", json(plan), digest, snapshot, used, id);
      this.write("UPDATE attempts SET status='planned' WHERE id=?", attempt);
      this.write("UPDATE goals SET status=?,pid=NULL,deadline=NULL,reason=? WHERE id=?",
        readOnly ? "completed" : "planned", readOnly ? "discovery_complete" : "scope_approval_required", id);
      this.event(id, attempt, "discovery.finished", { digest, paths: plan.files });
      return true;
    });
  }

  viewedArtifact(id) {
    const phase = this.phase(id);
    const goal = this.get(id);
    const humanReview = goal.status === "human_review";
    const artifact = humanReview ? this.one("SELECT patch,sha256 FROM v3_review_patches WHERE goal=?", id) : this.one(`SELECT f.sha256,p.patch FROM artifacts f JOIN v2_artifacts p ON p.attempt=f.attempt
      JOIN attempts a ON a.id=f.attempt WHERE a.goal=? ORDER BY a.id DESC LIMIT 1`, id);
    if ((!humanReview && goal.status !== "completed") || !phase.approved || !artifact) throw new Error("artifact_unavailable");
    if (typeof artifact.patch !== "string" || typeof artifact.sha256 !== "string" || hash(artifact.patch) !== artifact.sha256) {
      throw new Error("artifact_integrity_failed");
    }
    return { patch: artifact.patch, sha256: artifact.sha256, source: goal.spec.baseline, verified: !humanReview };
  }

  details(id) {
    const phase = this.phase(id);
    const { goal, attempts, events, evidence, artifacts } = this.status(id);
    return {
      id, status: goal.status, source: goal.spec.baseline, digest: goal.digest, fence: goal.fence, reason: goal.reason,
      stage: phase.stage, plan: phase.plan, planDigest: phase.plan_hash, approved: phase.approved, review: phase.review,
      objective: goal.spec.objective, policy: goal.spec.policy, policyVersion: goal.spec.version, paths: goal.spec.paths,
      invariants: goal.spec.invariants, checks: goal.spec.checks, budget: goal.spec.budget, notes: phase.notes,
      evidence: evidence.map(row => row.result), artifact: artifacts.at(-1)?.sha256 ?? (goal.status === "human_review" ? phase.review?.patch ?? null : null),
      attemptCount: attempts.length, budgetTokens: attempts.reduce((total, attempt) => total + attempt.tokens, 0),
      events: events.filter(row => visible.has(row.kind)).slice(-120).map(({ kind, details, attempt, at }) =>
        ({ kind, details: ["thread.started", "model.session"].includes(kind) ? { stage: details.stage ?? "implementation" } : details, attempt, at })),
    };
  }

  overview(id) {
    const goals = this.all(`SELECT g.id,g.status,v.stage,json_extract(g.spec,'$.objective') objective FROM goals g
      JOIN v3_goals v ON v.goal=g.id ORDER BY g.rowid DESC LIMIT 40`);
    return { goals, selected: id ? this.details(id) : null };
  }
}
