import type { PoolClient } from "pg";
import { hqItself, improveMark, ownLimits, ownMerge, ownPlan, type ImproveMark, type ImproveMode, type OwnMerge } from "./hq-improve-view";
import type { ShipChecks } from "./hq-ship";

/**
 * The two places where HQ decides without a founder's press (docs/architecture/hq-improve.md): approving the plan of a job
 * it started itself, and merging that job's pull request. Both are read inside the queue's own transaction, at the moment
 * of the decision: a founder who switches it off, or HQ stopping by itself, counts from that second. The rules are
 * `ownPlan` and `ownMerge` (hq-improve-view.ts). A job without HQ's mark is never touched here.
 */

type Json = Record<string, unknown>;
type Job = { improve: unknown; kind: string | null; approved_by: string | null; plan: unknown };
const jobs = "threadflo_hq.worker_jobs";

async function marked(client: PoolClient, goal: string): Promise<(Job & { mark: ImproveMark }) | null> {
  const { rows: [job] } = await client.query<Job>(`SELECT packet->'improve' AS improve, packet->>'kind' AS kind, approved_by::text AS approved_by, plan FROM ${jobs} WHERE goal=$1`, [goal]);
  const mark = improveMark(job?.improve);
  return job && mark ? { ...job, mark } : null;
}

/** What the founder who allowed it still allows, or null: it is off, HQ stopped, or somebody else set it since. */
async function allowed(client: PoolClient, mark: ImproveMark, mac: string): Promise<ImproveMode | "held" | null> {
  const { rows: [row] } = await client.query<{ mode: ImproveMode; held: string | null }>(`SELECT mode, held FROM threadflo_hq.improve_settings
    WHERE founder=$1 AND device=$2 AND $2::uuid=$3::uuid FOR SHARE`, [mark.by, mark.mac, mac]);
  return !row || row.mode === "off" ? null : row.held ? "held" : row.mode;
}

/** True: this plan needs no founder. A judge job only reads, so it may also run where HQ only suggests. */
export async function approvesItself(client: PoolClient, goal: string, plan: unknown, mac: string): Promise<boolean> {
  const job = await marked(client, goal);
  if (!job || ownPlan(plan) !== null) return false;
  const mode = await allowed(client, job.mark, mac);
  return mode === "run" || (mode === "suggest" && job.kind === "assess");
}

/**
 * What happens to a pull request of HQ's own after its check: merge it, look again later, or leave it to a founder, who is
 * told why. Null: not a job of HQ's own.
 */
export async function mergesItself(client: PoolClient, goal: string, mac: string, candidate: Json, checks: ShipChecks): Promise<OwnMerge | null> {
  const job = await marked(client, goal);
  if (!job || job.kind !== "note") return null;
  const before = (candidate.ship ?? {}) as Json, own = (before.own ?? {}) as Json;
  // Once a founder took it into their hands, by approving the plan or asking for a check, it stays there.
  if (job.approved_by !== hqItself) return { do: "leave", reason: "founder_approved" };
  if (before.by !== undefined && before.by !== hqItself) return { do: "leave", reason: "founder_asked" };
  const mode = await allowed(client, job.mark, mac);
  if (mode !== "run") return { do: "leave", reason: mode === "held" ? "held" : "switched_off" };
  const looks = Number(own.looks) || 0, answer = ownMerge(job.plan, candidate, checks, looks);
  if (answer.do !== "merge") return answer;
  // One at a time: the change before this one has to be live first, so HQ knows which one broke something.
  const { rowCount } = await client.query(`SELECT 1 FROM ${jobs} WHERE goal<>$1 AND packet->'improve' IS NOT NULL AND state IN ('awaiting_delivery', 'candidate_ready')
    AND (candidate->'ship'->>'state' IN ('merge', 'merging') OR (candidate->'ship'->>'state'='merged' AND candidate->'ship'->>'live'='waiting')) AND candidate->'ship'->>'auto'='true' LIMIT 1`, [goal]);
  return rowCount ? { do: looks < ownLimits.looks ? "wait" : "leave", reason: "another_first" } : answer;
}
