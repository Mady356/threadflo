import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { findRepoPlan, partPolicy, type RepoPlan } from "./hq-parts-view";
import { transaction, WorkerError } from "./hq-worker";

/**
 * Part jobs (docs/architecture/hq-shared-worker.md, "Part jobs"): a Mac builds the next part of a plan that is on main and
 * opens one draft pull request. HQ names only the plan and the commit. The Mac reads the steps, the files and the checks
 * from the plan at that commit, and both approvals cover all of them. No schema change: the packet is JSON.
 */
const jobs = "threadflo_hq.worker_jobs";
const open = ["queued", "claimed", "discovery", "awaiting_plan_approval", "running", "candidate_ready", "paused", "stalled"];

export function partPacket(goal: string, plan: RepoPlan, pin: { repository: string; baseline: string }) {
  if (!/^[0-9a-f]{40}$/.test(pin.baseline)) throw new WorkerError("baseline_configuration_required", 503);
  return { goal, kind: "part" as const,
    spec: { objective: "Build the next part of " + plan.name, priority: "normal", baseline: pin.baseline, repository: pin.repository, ref: pin.baseline, policy: partPolicy, plan: plan.file },
    knowledge: { pinned: { components: ["technology:founder-hq"] } } };
}

/** One open job for each plan. A part is not built twice from the same commit while its pull request waits to be merged. */
export async function queuePart(db: Pool, founder: string, id: unknown, pin: { repository: string; baseline: string | null }) {
  const plan = findRepoPlan(id);
  if (!plan) throw new WorkerError("invalid_command", 400);
  const goal = randomUUID(), packet = partPacket(goal, plan, { repository: pin.repository, baseline: pin.baseline ?? "" });
  return transaction(db, async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["hq-part:" + plan.file]);
    const { rows: [last] } = await client.query<{ busy: boolean; waits: boolean }>(`SELECT coalesce(bool_or(state = ANY($2)), false) AS busy,
        coalesce(bool_or(state='awaiting_delivery' AND packet->'spec'->>'baseline'=$3 AND candidate->'delivery'->>'state' IN ('planned', 'requested', 'opening', 'opened')), false) AS waits
      FROM ${jobs} WHERE packet->>'kind'='part' AND packet->'spec'->>'plan'=$1`, [plan.file, open, packet.spec.baseline]);
    if (last?.busy) throw new WorkerError("already_queued");
    if (last?.waits) throw new WorkerError("part_not_merged");
    await client.query(`INSERT INTO ${jobs}(goal, packet, repository, queued_by) VALUES ($1, $2, $3, $4)`, [goal, JSON.stringify(packet), packet.spec.repository, founder]);
    return { goal, state: "queued", control: null };
  });
}

/** Part jobs are about the repository, not a session: every founder may read and control them. */
export async function partGoals(db: Pool, goals: string[]) {
  if (!goals.length) return [];
  const { rows } = await db.query<{ goal: string }>(`SELECT goal FROM ${jobs} WHERE goal = ANY($1::uuid[]) AND packet->>'kind'='part'`, [goals]);
  return rows.map(row => row.goal);
}
