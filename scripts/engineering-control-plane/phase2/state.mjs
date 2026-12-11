import { randomUUID, timingSafeEqual } from "node:crypto";
import { hash, json } from "../contract.mjs";
import { Store } from "../store.mjs";
import { draftSpec, profiles } from "./profiles.mjs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const active = new Set(["planning", "executing", "verifying"]);
const publicEvents = new Set([
  "draft.saved", "approval.recorded", "run.queued", "control.requested", "dispatch.claimed", "dispatch.recovered",
  "context.loaded", "isolation.proved", "baseline.checked", "attempt.started", "thread.started", "turn.started",
  "proposal.received", "turn.completed", "diff.checked", "verification.recorded", "goal.completed", "goal.stopped",
]);
const publicReasons = new Set([
  "verified", "budget", "pause", "cancel", "runner_interrupted", "unchanged_failed_change", "patch_scope_denied",
  "invalid_proposal", "isolation_unavailable", "container_cleanup_unconfirmed", "verification_failed", "session_interrupted",
  "reviewed_policy_changed", "preflight_failed", "unexpected_tool_event", "unexpected_protocol_event",
]);

function checks(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).map(row => ({
    id: String(row.id).match(/^[a-z-]+$/)?.[0] || "unknown", passed: row.passed === true,
    checked: Number.isSafeInteger(row.checked) ? row.checked : 0, total: Number.isSafeInteger(row.total) ? row.total : 0,
  }));
}

export function artifactReadback(artifact, path) {
  if (!artifact || typeof artifact.patch !== "string" || Buffer.byteLength(artifact.patch) > 32_768
    || !artifact.patch.startsWith(`--- a/${path}\n+++ b/${path}\n@@`)
    || artifact.patch.split("\n").some(line => /^(?:--- |\+\+\+ )/.test(line) && ![`--- a/${path}`, `+++ b/${path}`].includes(line))
    || !/^[0-9a-f]{64}$/.test(artifact.sha256) || !timingSafeEqual(Buffer.from(hash(artifact.patch)), Buffer.from(artifact.sha256))) {
    throw new Error("artifact_integrity_failed");
  }
  return { patch: artifact.patch, sha256: artifact.sha256 };
}

export class GoalStore extends Store {
  constructor(filename) {
    super(filename);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS v2_revisions (
        goal TEXT NOT NULL REFERENCES goals(id), number INTEGER NOT NULL, digest TEXT NOT NULL, spec TEXT NOT NULL,
        created INTEGER NOT NULL, actor TEXT NOT NULL, PRIMARY KEY(goal,number)
      );
      CREATE TABLE IF NOT EXISTS v2_commands (
        actor TEXT NOT NULL, key TEXT NOT NULL, request TEXT NOT NULL, goal TEXT NOT NULL REFERENCES goals(id),
        action TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(actor,key)
      );
      CREATE TABLE IF NOT EXISTS v2_artifacts (
        attempt INTEGER PRIMARY KEY REFERENCES artifacts(attempt), patch TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS v2_candidates (
        attempt INTEGER PRIMARY KEY REFERENCES attempts(id), goal TEXT NOT NULL REFERENCES goals(id), source TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS v2_worker (id INTEGER PRIMARY KEY CHECK(id=1), observed INTEGER NOT NULL, isolated INTEGER NOT NULL);
    `);
  }

  revision(id) {
    const row = this.one("SELECT * FROM v2_revisions WHERE goal=? ORDER BY number DESC LIMIT 1", id);
    if (!row) throw new Error("unknown_goal");
    return row;
  }

  command(actor, input) {
    const { action, key, id, expected, draft } = input ?? {};
    if (typeof actor !== "string" || !uuid.test(actor) || typeof key !== "string" || !uuid.test(key)
      || !["create", "edit", "approve", "start", "pause", "resume", "cancel"].includes(action)
      || Object.keys(input).some(key => !["action", "key", "id", "expected", "draft"].includes(key))) throw new Error("invalid_command");
    if ((action === "create" && (id !== undefined || expected !== undefined))
      || (action !== "create" && (typeof id !== "string" || !uuid.test(id) || !expected
        || Object.keys(expected).sort().join() !== "digest,fence,revision"
        || !Number.isSafeInteger(expected.revision) || !Number.isSafeInteger(expected.fence)
        || typeof expected.digest !== "string" || !/^[0-9a-f]{64}$/.test(expected.digest)))
      || (!["create", "edit"].includes(action) && draft !== undefined)) throw new Error("invalid_command");
    const spec = ["create", "edit"].includes(action) ? draftSpec(draft) : null;
    const request = hash(json({ action, id, expected, spec }));
    return this.transaction(() => {
      const prior = this.one("SELECT request,goal FROM v2_commands WHERE actor=? AND key=?", actor, key);
      if (prior) {
        if (prior.request !== request) throw new Error("idempotency_conflict");
        return prior.goal;
      }
      const goalId = id ?? randomUUID();
      if (action === "create") {
        this.write("INSERT INTO goals(id,spec,digest,status) VALUES(?,?,?,'draft')", goalId, json(spec), hash(json(spec)));
        this.write("INSERT INTO tasks VALUES(?,?,?,?)", goalId, spec.repository.origin, spec.repository.writePath, spec.policy.task);
        this.saveDraft(goalId, actor, 1, spec);
      } else {
        const goal = this.get(goalId);
        const revision = this.revision(goalId);
        if (revision.number !== expected.revision || goal.fence !== expected.fence || goal.digest !== expected.digest) throw new Error("stale_goal");
        if (action === "edit" && goal.status === "draft") {
          this.write("UPDATE goals SET spec=?,digest=? WHERE id=?", json(spec), hash(json(spec)), goalId);
          this.write("UPDATE tasks SET path=?,report=? WHERE goal=?", spec.repository.writePath, spec.policy.task, goalId);
          this.saveDraft(goalId, actor, revision.number + 1, spec);
        } else if (action === "approve" && goal.status === "draft") {
          this.write("INSERT INTO approvals VALUES(?,?,?,?)", goalId, revision.digest, actor, Date.now());
          this.write("UPDATE goals SET status='approved' WHERE id=?", goalId);
          this.event(goalId, null, "approval.recorded");
        } else if ((action === "start" && goal.status === "approved") || (action === "resume" && goal.status === "paused")) {
          this.write("UPDATE goals SET status='queued',reason=NULL WHERE id=?", goalId);
          this.event(goalId, null, "run.queued");
        } else if (["pause", "cancel"].includes(action) && active.has(goal.status)) {
          if (goal.control !== "cancel") this.write("UPDATE goals SET control=? WHERE id=?", action, goalId);
          this.event(goalId, null, "control.requested", { action });
        } else if ((action === "pause" && goal.status === "queued")
          || (action === "cancel" && ["approved", "queued", "paused", "blocked"].includes(goal.status))) {
          this.write("UPDATE goals SET status=?,reason=? WHERE id=?", action === "pause" ? "paused" : "cancelled", action, goalId);
          this.event(goalId, null, "control.requested", { action });
        } else throw new Error("invalid_transition");
      }
      this.write("INSERT INTO v2_commands VALUES(?,?,?,?,?,?)", actor, key, request, goalId, action, Date.now());
      return goalId;
    });
  }

  saveDraft(id, actor, revision, spec) {
    this.write("INSERT INTO v2_revisions VALUES(?,?,?,?,?,?)", id, revision, hash(json(spec)), json(spec), Date.now(), actor);
    this.event(id, null, "draft.saved", { revision });
  }

  recordArtifact(attempt, artifact) {
    if (typeof artifact.patch !== "string" || hash(artifact.patch) !== artifact.sha256) throw new Error("artifact_integrity_failed");
    super.recordArtifact(attempt, artifact);
    this.write("INSERT INTO v2_artifacts VALUES(?,?)", attempt, artifact.patch);
  }

  artifact(id) {
    this.revision(id);
    const goal = this.get(id);
    if (goal.status !== "completed") throw new Error("artifact_unavailable");
    return artifactReadback(this.one(`SELECT v.patch,a.sha256 FROM v2_artifacts v JOIN artifacts a USING(attempt)
      JOIN attempts t ON t.id=v.attempt WHERE t.goal=? AND t.status='passed' ORDER BY t.id DESC LIMIT 1`, id), goal.spec.repository.writePath);
  }

  view(id) {
    const revision = this.revision(id);
    const goal = this.get(id);
    const { objective, requirements, profile, policy } = goal.spec;
    const events = this.all("SELECT id,attempt,at,kind,details FROM events WHERE goal=? ORDER BY id DESC LIMIT 60", id).reverse()
      .filter(event => publicEvents.has(event.kind))
      .map(event => {
        let detail = null;
        const raw = JSON.parse(event.details);
        if (event.kind === "turn.completed") detail = { input: Number(raw.input), output: Number(raw.output) };
        if (["baseline.checked", "verification.recorded"].includes(event.kind)) detail = { checks: checks(raw.checks) };
        return { id: event.id, attempt: event.attempt, at: event.at, kind: event.kind, detail };
      });
    const artifact = this.one(`SELECT a.sha256 FROM artifacts a JOIN v2_artifacts v USING(attempt) JOIN attempts t ON t.id=a.attempt
      WHERE t.goal=? AND t.status='passed'`, id);
    return { id, revision: revision.number, digest: goal.digest, fence: goal.fence, status: goal.status,
      reason: publicReasons.has(goal.reason) ? goal.reason : null, control: goal.control,
      objective, requirements, profile, policy, events, artifact: artifact ?? null };
  }

  overview(id) {
    const goals = this.all(`SELECT g.id,g.status,g.spec,max(r.created) created FROM goals g
      JOIN v2_revisions r ON r.goal=g.id GROUP BY g.id ORDER BY created DESC LIMIT 30`)
      .map(row => ({ id: row.id, status: row.status, objective: JSON.parse(row.spec).objective }));
    const pulse = this.one("SELECT observed,isolated FROM v2_worker WHERE id=1");
    return { goals, selected: id ? this.view(id) : null, worker: { online: Boolean(pulse && Date.now() - pulse.observed < 5_000), isolated: pulse?.isolated === 1 } };
  }

  pulse(isolated) {
    this.write("INSERT INTO v2_worker VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET observed=excluded.observed, isolated=excluded.isolated", Date.now(), isolated ? 1 : 0);
  }
}
