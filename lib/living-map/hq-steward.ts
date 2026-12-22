import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { parseHistory } from "./agents/evaluation-steward/history";
import { EVALUATIONS } from "./agents/evaluation-steward/registry";
import { transaction, WorkerError } from "./hq-worker";
import { isStewardAgent, readStewardReport, stewardChecks, stewardPolicy, type StewardAgent } from "./steward-report";

/**
 * Steward jobs: a founder asks a Mac to run one of four read-only checks
 * (docs/architecture/hq-shared-worker.md, "Steward jobs"). The checks are the deterministic engines in
 * `lib/living-map/agents/`. They run on a Mac because they need a checkout of the commit and, for two of them, GitHub:
 * this server has no GitHub token and must not get one.
 * No schema change: the packet is JSON, and `kind: "steward"` tells it from a handoff or a judge job. The job goes
 * through the same queue, the same plan digest and both approvals. Nothing here starts anything, approves a plan,
 * sets a rating, edits the backlog or passes a release gate, and no action turns a report into one of those.
 */

const jobs = "threadflo_hq.worker_jobs";
const open = ["queued", "claimed", "discovery", "awaiting_plan_approval", "running", "candidate_ready", "paused", "stalled"];
const boundary = "Read only. No agent or model starts. A Mac runs this repository's own checking code in a throwaway copy of this commit. " +
  "Nothing is changed, pushed, merged or deployed, and no database is contacted. The report is a suggestion until a founder acts on it.";

/**
 * The score lines of an earlier evaluation run that the next one may be compared with. Each line is read again with the
 * engine's own parser and must be one record of a registered evaluation and adapter, taken at the commit the earlier job
 * was pinned to. A line that fails any of this is left out: the run then says it has no baseline for that adapter.
 */
export function reusableHistory(lines: string[], baseline: string) {
  return lines.filter(line => {
    if (line.length > 4000 || containsPrivateMaterial(line)) return false;
    const { records, rejected } = parseHistory(line);
    const record = records.length === 1 && !rejected.length ? records[0] : null;
    return Boolean(record && record.sha === baseline &&
      EVALUATIONS.some(evaluation => evaluation.id === record.evaluationId && evaluation.adapters.some(adapter => adapter.value === record.adapter)));
  }).slice(0, 4);
}

/** The packet a Mac receives. Every field is fixed by HQ: which check, the deployed commit and, for evaluations, the earlier scores. */
export function stewardPacket(goal: string, agent: StewardAgent, pin: { repository: string; baseline: string }, history: string[] = []) {
  if (!/^[0-9a-f]{40}$/.test(pin.baseline)) throw new WorkerError("baseline_configuration_required", 503);
  return { goal, kind: "steward" as const,
    spec: { objective: stewardChecks[agent].title + "\n" + boundary, priority: "normal", baseline: pin.baseline, repository: pin.repository,
      ref: pin.baseline, policy: stewardPolicy, agent, ...(agent === "evaluation-steward" && history.length ? { history } : {}) },
    knowledge: { pinned: { components: [] as string[] } } };
}

/** Queues one steward job with a fresh goal id. One open job for each check at a time. */
export async function queueSteward(db: Pool, founder: string, agent: unknown, pin: { repository: string; baseline: string | null }) {
  if (!isStewardAgent(agent)) throw new WorkerError("invalid_command", 400);
  const goal = randomUUID();
  const baseline = pin.baseline ?? "";
  return transaction(db, async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["hq-steward:" + agent]);
    const { rowCount } = await client.query(`SELECT 1 FROM ${jobs} WHERE packet->>'kind'='steward' AND packet->'spec'->>'agent'=$1
      AND state = ANY($2) LIMIT 1`, [agent, open]);
    if (rowCount) throw new WorkerError("already_queued");
    let history: string[] = [];
    if (agent === "evaluation-steward") {
      // The last finished run. A cancelled job's report is discarded, so it is never a baseline.
      const { rows: [last] } = await client.query(`SELECT candidate, packet->'spec' AS spec FROM ${jobs}
        WHERE packet->>'kind'='steward' AND packet->'spec'->>'agent'=$1 AND state='awaiting_delivery' AND candidate IS NOT NULL
        ORDER BY updated_at DESC LIMIT 1`, [agent]);
      const report = last ? readStewardReport(last.candidate, last.spec) : null;
      if (report) history = reusableHistory(report.history, report.base);
    }
    const packet = stewardPacket(goal, agent, { repository: pin.repository, baseline }, history);
    await client.query(`INSERT INTO ${jobs}(goal, packet, repository, queued_by) VALUES ($1, $2, $3, $4)`,
      [goal, JSON.stringify(packet), packet.spec.repository, founder]);
    return { goal, state: "queued", control: null };
  });
}

/** Steward jobs are about the repository, not a session: every founder may read and control them. */
export async function stewardGoals(db: Pool, goals: string[]) {
  if (!goals.length) return [];
  const { rows } = await db.query<{ goal: string }>(`SELECT goal FROM ${jobs} WHERE goal = ANY($1::uuid[]) AND packet->>'kind'='steward'`, [goals]);
  return rows.map(row => row.goal);
}
