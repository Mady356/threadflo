import type { Db } from "./db";

export type ScheduleKind = "backfill" | "incremental" | "poll" | "reconcile" | "manual";

const PRIORITY: Record<ScheduleKind, number> = { incremental: 10, reconcile: 20, poll: 30, manual: 15, backfill: 40 };

export function schedulePriority(kind: ScheduleKind) {
  return PRIORITY[kind];
}

export function nextRunAt(from: Date, cadenceSeconds: number) {
  if (!Number.isInteger(cadenceSeconds) || cadenceSeconds < 60) throw new Error("cadence must be at least 60 seconds");
  return new Date(from.getTime() + cadenceSeconds * 1000);
}

export function freshness(lastCompleteAt: string | null, cadenceSeconds: number, now: Date): "never" | "fresh" | "stale" {
  if (!lastCompleteAt) return "never";
  const age = now.getTime() - Date.parse(lastCompleteAt);
  return age > cadenceSeconds * 2 * 1000 ? "stale" : "fresh";
}

/** Pure gate. The database function is the durable copy of these rules. */
export function scheduleAdmission(input: {
  paused: boolean;
  due: boolean;
  consent: "allow" | string;
  connectionActive: boolean;
  liveRun: boolean;
  tenantLive: number;
  tenantCap: number;
  providerRunning: number;
  providerCap: number;
}): { enqueue: boolean; reason: string } {
  if (input.paused) return { enqueue: false, reason: "paused" };
  if (!input.due) return { enqueue: false, reason: "not_due" };
  if (input.consent !== "allow") return { enqueue: false, reason: "consent" };
  if (!input.connectionActive) return { enqueue: false, reason: "connection" };
  if (input.liveRun) return { enqueue: false, reason: "duplicate" };
  if (input.tenantLive >= input.tenantCap) return { enqueue: false, reason: "tenant_cap" };
  if (input.providerRunning >= input.providerCap) return { enqueue: false, reason: "backpressure" };
  return { enqueue: true, reason: "due" };
}

export async function enqueueDueSchedules(db: Db, limit = 25) {
  const { rows } = await db.query("select research.enqueue_due_schedules($1) as n", [limit]);
  return Number(rows[0]?.n ?? 0);
}
