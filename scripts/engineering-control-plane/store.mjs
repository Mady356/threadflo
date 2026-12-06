import { DatabaseSync } from "node:sqlite";
import { activeStates, hash, json, stopStates, validateGoal } from "./contract.mjs";

const terminal = new Set(stopStates);
const active = new Set(activeStates);

export function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === "ESRCH") return false; throw error; }
}

export class Store {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS goals (
        id TEXT PRIMARY KEY, spec TEXT NOT NULL, digest TEXT NOT NULL, status TEXT NOT NULL,
        fence INTEGER NOT NULL DEFAULT 0, pid INTEGER, deadline INTEGER, control TEXT, reason TEXT
      );
      CREATE TABLE IF NOT EXISTS tasks (
        goal TEXT PRIMARY KEY REFERENCES goals(id), repository TEXT NOT NULL, path TEXT NOT NULL, report TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS execution_paths (
        goal TEXT NOT NULL REFERENCES goals(id), path TEXT NOT NULL, PRIMARY KEY(goal,path)
      );
      CREATE TABLE IF NOT EXISTS execution_reads (
        goal TEXT NOT NULL REFERENCES goals(id), path TEXT NOT NULL, PRIMARY KEY(goal,path)
      );
      CREATE TABLE IF NOT EXISTS approvals (
        goal TEXT PRIMARY KEY REFERENCES goals(id), digest TEXT NOT NULL, reference TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS attempts (
        id INTEGER PRIMARY KEY, goal TEXT NOT NULL REFERENCES goals(id), fence INTEGER NOT NULL, created INTEGER NOT NULL,
        status TEXT NOT NULL, child INTEGER, tokens INTEGER NOT NULL, UNIQUE(goal,id)
      );
      CREATE TABLE IF NOT EXISTS sessions (
        goal TEXT PRIMARY KEY REFERENCES goals(id), thread TEXT NOT NULL UNIQUE, attempt INTEGER NOT NULL REFERENCES attempts(id)
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY, goal TEXT NOT NULL REFERENCES goals(id), attempt INTEGER REFERENCES attempts(id), at INTEGER NOT NULL,
        kind TEXT NOT NULL, details TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS evidence (
        attempt INTEGER PRIMARY KEY REFERENCES attempts(id), result TEXT NOT NULL, fixture_digest TEXT
      );
      CREATE TABLE IF NOT EXISTS artifacts (
        attempt INTEGER PRIMARY KEY REFERENCES attempts(id), patch_name TEXT NOT NULL, sha256 TEXT NOT NULL
      );
    `);
  }

  close() { this.db.close(); }
  one(statement, ...input) { return this.db.prepare(statement).get(...input); }
  all(statement, ...input) { return this.db.prepare(statement).all(...input); }
  write(statement, ...input) { return this.db.prepare(statement).run(...input); }

  transaction(action) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  get(id) {
    const row = this.one("SELECT * FROM goals WHERE id=?", id);
    if (!row) throw new Error("Unknown goal");
    return { ...row, spec: JSON.parse(row.spec) };
  }

  event(goal, attempt, kind, details = {}) {
    this.write("INSERT INTO events(goal,attempt,at,kind,details) VALUES(?,?,?,?,?)", goal, attempt, Date.now(), kind, json(details));
  }

  submit(input) {
    const spec = validateGoal(input);
    const digest = hash(json(spec));
    return this.transaction(() => {
      const previous = this.one("SELECT digest FROM goals WHERE id=?", spec.id);
      if (previous) {
        if (previous.digest !== digest) throw new Error("A different goal already uses this ID");
        return digest;
      }
      this.write("INSERT INTO goals(id,spec,digest,status) VALUES(?,?,?,?)", spec.id, json(spec), digest, "awaiting_approval");
      this.write("INSERT INTO tasks VALUES(?,?,?,?)", spec.id, spec.repository.origin, spec.repository.writePath, spec.task.context);
      this.event(spec.id, null, "goal.submitted");
      return digest;
    });
  }

  approve(id, digest, reference) {
    if (!reference || reference.length > 200 || !/^[a-zA-Z0-9 ._/#:-]+$/.test(reference)) throw new Error("Provide a short reviewed approval reference");
    this.transaction(() => {
      const goal = this.get(id);
      if (goal.digest !== digest) throw new Error("Approval must match the exact goal digest");
      const prior = this.one("SELECT reference FROM approvals WHERE goal=?", id);
      if (prior?.reference === reference) return;
      if (goal.status !== "awaiting_approval") throw new Error("Goal is not accepting approval");
      this.write("INSERT INTO approvals VALUES(?,?,?,?)", id, digest, reference, Date.now());
      this.write("UPDATE goals SET status='queued' WHERE id=?", id);
      this.event(id, null, "approval.recorded");
    });
  }

  claim(id, pid = process.pid, now = Date.now(), limit = Infinity) {
    return this.transaction(() => {
      const goal = this.get(id);
      if (!["queued", "paused"].includes(goal.status)) throw new Error(`Cannot dispatch a ${goal.status} goal`);
      const approval = this.one("SELECT digest FROM approvals WHERE goal=?", id);
      if (approval?.digest !== goal.digest) throw new Error("Goal has no matching approval");
      const count = this.one("SELECT count(*) count FROM goals WHERE status IN ('planning','executing','verifying')").count;
      if (count >= limit) throw new Error("execution_slot_unavailable");
      const conflict = this.scopeConflict(id);
      if (conflict) throw new Error(`Task path owned by active goal ${conflict.goal}`);
      const deadline = goal.deadline ?? now + goal.spec.budget.wallMs;
      this.write("UPDATE goals SET pid=?, deadline=?, fence=fence+1, status='planning', control=NULL, reason=NULL WHERE id=?", pid, deadline, id);
      this.event(id, null, "dispatch.claimed", { fence: goal.fence + 1 });
      return this.get(id);
    });
  }

  scopeConflict(id) {
    return this.one(`WITH paths AS (
      SELECT goal,repository,lower(path) path,1 writes FROM tasks WHERE path<>''
      UNION ALL SELECT p.goal,t.repository,lower(p.path),1 FROM execution_paths p JOIN tasks t ON t.goal=p.goal
      UNION ALL SELECT p.goal,t.repository,lower(p.path),0 FROM execution_reads p JOIN tasks t ON t.goal=p.goal
    ) SELECT other.goal,other.path FROM paths current JOIN paths other ON current.repository=other.repository
      AND current.goal<>other.goal AND (current.writes OR other.writes)
      AND (current.path=other.path OR instr(current.path,other.path || '/')=1 OR instr(other.path,current.path || '/')=1)
      JOIN goals g ON g.id=other.goal WHERE current.goal=? AND g.status IN ('planning','executing','verifying') LIMIT 1`, id);
  }

  owned(id, fence) {
    const goal = this.get(id);
    if (goal.fence !== fence || !active.has(goal.status)) throw new Error("Execution attempt has lost ownership");
    return goal;
  }

  ownedAttempt(id, fence, attempt, states) {
    const row = this.one("SELECT * FROM attempts WHERE id=? AND goal=? AND fence=?", attempt, id, fence);
    if (!row || !states.includes(row.status)) throw new Error("Execution attempt has lost ownership");
    return row;
  }

  begin(id, fence, budget, now = Date.now()) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      if (goal.control) return null;
      const { count, tokens } = this.one("SELECT count(*) count, COALESCE(sum(tokens),0) tokens FROM attempts WHERE goal=?", id);
      if (count >= budget.turns || tokens + budget.reservePerTurn > budget.reportedTokens || now >= goal.deadline) return null;
      const result = this.write("INSERT INTO attempts(goal,fence,created,status,tokens) VALUES(?,?,?,'executing',?)", id, fence, now, budget.reservePerTurn);
      const attempt = Number(result.lastInsertRowid);
      this.write("UPDATE goals SET status='executing' WHERE id=?", id);
      this.event(id, attempt, "attempt.started", { turn: count + 1 });
      return { id: attempt, turn: count + 1 };
    });
  }

  progress(id, fence, attempt, kind, details = {}) {
    return this.transaction(() => {
      this.owned(id, fence);
      if (attempt !== null) this.ownedAttempt(id, fence, attempt, ["executing", "verifying"]);
      if (kind === "process.started") this.write("UPDATE attempts SET child=? WHERE id=? AND fence=?", details.pid, attempt, fence);
      if (kind === "turn.completed") {
        this.write("UPDATE attempts SET tokens=max(tokens,?) WHERE id=? AND fence=?", details.input + details.output, attempt, fence);
      }
      if (kind === "thread.started") {
        const saved = this.one("SELECT thread FROM sessions WHERE goal=?", id);
        if (saved && saved.thread !== details.thread) throw new Error("Unexpected Codex session");
        if (!saved) this.write("INSERT INTO sessions VALUES(?,?,?)", id, details.thread, attempt);
      }
      this.event(id, attempt, kind, details);
    });
  }

  verifying(id, fence, attempt, tokens) {
    this.transaction(() => {
      this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["executing"]);
      this.write("UPDATE goals SET status='verifying' WHERE id=?", id);
      this.write("UPDATE attempts SET child=NULL,status='verifying',tokens=? WHERE id=? AND fence=?", tokens, attempt, fence);
    });
  }

  verified(id, fence, attempt, digest, result, artifact = null) {
    return this.transaction(() => {
      const goal = this.owned(id, fence);
      this.ownedAttempt(id, fence, attempt, ["verifying"]);
      if (goal.control) return false;
      if (result.passed !== Boolean(artifact)) throw new Error("Completion requires passing evidence and a reviewable artifact");
      this.write("INSERT INTO evidence VALUES(?,?,?)", attempt, json(result), digest);
      this.write("UPDATE attempts SET status=? WHERE id=? AND fence=?", result.passed ? "passed" : "verification_failed", attempt, fence);
      this.event(id, attempt, "verification.recorded", result);
      if (artifact) {
        this.recordArtifact(attempt, artifact);
        this.write("UPDATE goals SET status='completed',pid=NULL,reason='verified' WHERE id=?", id);
        this.event(id, attempt, "goal.completed");
      }
      return true;
    });
  }

  recordArtifact(attempt, artifact) {
    this.write("INSERT INTO artifacts VALUES(?,?,?)", attempt, artifact.name, artifact.sha256);
  }

  stop(id, fence, status, reason) {
    this.transaction(() => {
      const goal = this.owned(id, fence);
      const final = goal.control === "cancel" ? "cancelled" : goal.control === "pause" ? "paused" : status;
      const explanation = goal.control ?? reason;
      this.write("UPDATE attempts SET status=?,child=NULL WHERE goal=? AND fence=? AND status IN ('executing','verifying')", final, id, fence);
      this.write("UPDATE goals SET status=?,pid=NULL,control=NULL,reason=? WHERE id=?", final, explanation, id);
      this.event(id, null, "goal.stopped", { status: final, reason: explanation });
    });
  }

  control(id, action) {
    if (!["pause", "cancel"].includes(action)) throw new Error("Unknown control action");
    this.transaction(() => {
      const goal = this.get(id);
      if (terminal.has(goal.status)) return;
      if (active.has(goal.status)) {
        if (goal.control !== "cancel") this.write("UPDATE goals SET control=? WHERE id=?", action, id);
      } else if (action === "cancel" || goal.status === "queued") {
        this.write("UPDATE goals SET status=?,reason=? WHERE id=?", action === "cancel" ? "cancelled" : "paused", action, id);
      }
      this.event(id, null, "control.requested", { action });
    });
  }

  recover(id) {
    this.transaction(() => {
      const goal = this.get(id);
      if (!active.has(goal.status)) throw new Error("No interrupted execution to recover");
      if (alive(goal.pid)) throw new Error("The runner still owns this execution");
      const children = this.all("SELECT child FROM attempts WHERE goal=? AND fence=? AND child IS NOT NULL", id, goal.fence);
      if (children.some(row => alive(row.child))) throw new Error("Wait for the prior Codex process to exit before recovery");
      const status = goal.control === "cancel" ? "cancelled" : "paused";
      this.write("UPDATE attempts SET status='interrupted',child=NULL WHERE goal=? AND fence=? AND status IN ('executing','verifying')", id, goal.fence);
      this.write("UPDATE goals SET status=?,fence=fence+1,pid=NULL,control=NULL,reason='runner_interrupted' WHERE id=?", status, id);
      this.event(id, null, "dispatch.recovered", { status, fence: goal.fence + 1 });
    });
  }

  status(id) {
    return {
      goal: this.get(id),
      task: this.one("SELECT * FROM tasks WHERE goal=?", id),
      approval: this.one("SELECT * FROM approvals WHERE goal=?", id),
      session: this.one("SELECT * FROM sessions WHERE goal=?", id),
      attempts: this.all("SELECT * FROM attempts WHERE goal=? ORDER BY id", id),
      events: this.all("SELECT * FROM events WHERE goal=? ORDER BY id", id).map(row => ({ ...row, details: JSON.parse(row.details) })),
      evidence: this.all("SELECT e.* FROM evidence e JOIN attempts a ON a.id=e.attempt WHERE a.goal=? ORDER BY a.id", id)
        .map(row => ({ ...row, result: JSON.parse(row.result) })),
      artifacts: this.all("SELECT f.* FROM artifacts f JOIN attempts a ON a.id=f.attempt WHERE a.goal=? ORDER BY a.id", id),
    };
  }
}
