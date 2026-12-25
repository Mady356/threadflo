/**
 * Pieces one job worker gave back, and how many were sent back for rework.
 *
 * Only this worker's own jobs are counted. Nothing here compares, scores or
 * orders people. A final reject is not recorded in the app, so none is claimed.
 * Server only (the counting uses node:crypto): screens import only the types.
 */
import { recordKarigarQuality, type QcOutcome } from "@/lib/intelligence/karigar-planner/karigar-quality";
import { canAccessFunction } from "@/lib/function-access";
import type { AppRole } from "@/lib/auth-types";
import type { Output } from "@/lib/production/workspace";
import { businessToday, addCalendarDays, isCalendarDate } from "@/lib/threadflo/business-calendar";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import { shortDate } from "./short-date";

export const WORKER_DAYS = 180;
const MIN_JOBS = 5, MOST_ROWS = 10;
/** Receipt lines that are not newly made pieces: a rework return, and material given back or used up. */
const NOT_WORK: unknown[] = ["rework", "unchanged", "consumed"];

type Line = { kind?: unknown; quantity?: unknown; held?: unknown; unit?: unknown };
export type WorkerJobFacts = {
  id: string;
  reference: string;
  process: string;
  outputs: Partial<Output>[];
  receipts: { date: string; at: string; lines: Line[] }[];
  issues: { at: string; lines: Line[] }[];
};
export type WorkerPiecesView = {
  detail: string;
  jobs: string;
  pieces: string;
  rework: string;
  rows: { id: string; title: string; detail: string; value: string }[];
  /** Said only when there are more jobs than rows. */
  more: string | null;
};

/** The worker-record rule: the role must allow it, and the branch must not have switched it off. */
export const mayReadWorkerHistory = (role: AppRole, entity: string, grants: { company_entity_id: string; permissions: Readonly<Record<string, unknown>> | null }[]) =>
  canAccessFunction(role, "view_external_worker_ledger") &&
  !grants.some((grant) => grant.company_entity_id === entity && grant.permissions?.view_external_worker_ledger === false);

export const workerWindowStart = (today = businessToday()) => addCalendarDays(today, -WORKER_DAYS + 1);

const number = (value: number) => value.toLocaleString("en-IN");
const isPiece = (line: { unit?: unknown }) => quantityUnit(line.unit) === "pcs";
const pieces = (lines: Line[], field: "quantity" | "held") =>
  lines.filter((line) => line?.kind === "rework" && isPiece(line)).reduce((sum, line) => sum + Number(line[field] ?? NaN), 0);

/**
 * Different pieces sent back. A piece that comes back still wrong and is sent
 * again is one piece, so pieces held on a rework return are taken off later sends.
 */
function reworked(job: WorkerJobFacts): number {
  const steps = [
    ...job.issues.map((row) => ({ at: Date.parse(row.at), sent: pieces(row.lines, "quantity"), held: 0 })),
    ...job.receipts.map((row) => ({ at: Date.parse(row.at), sent: 0, held: pieces(row.lines, "held") })),
  ].sort((a, b) => a.at - b.at);
  let sent = 0, held = 0, most = 0;
  for (const step of steps) {
    sent += step.sent;
    most = Math.max(most, sent - held);
    held += step.held;
  }
  return most;
}

export function workerPieces(input: { business: string; worker: string; jobs: WorkerJobFacts[]; now?: Date }): WorkerPiecesView | null {
  const asOf = (input.now ?? new Date()).toISOString();
  const counted = input.jobs.flatMap((job) => {
    // Metres and sets are other things. They are never added to pieces.
    const returned = job.outputs.filter(isPiece).reduce((sum, output) => sum + Number(output.returned ?? NaN), 0);
    const checkedOn = job.receipts.filter((row) => row.lines.some((line) => !NOT_WORK.includes(line?.kind)))
      .map((row) => row.date).filter(isCalendarDate).sort().at(-1);
    // A missing figure stays in as unknown, and the counting below then refuses it.
    return returned !== 0 && checkedOn ? [{ job, returned, rework: reworked(job), checkedOn }] : [];
  });
  const outcomes: QcOutcome[] = counted.map(({ job, returned, rework, checkedOn }) => ({
    id: job.id, jobId: job.id, karigarId: input.worker, skill: "all work", checkedOn,
    // "passed" is only the rest of the pieces. It is not shown: some may still be on hold.
    passed: returned - rework, rework, rejected: 0,
  }));
  const result = recordKarigarQuality({
    schema: "karigar-quality-snapshot-v1", businessId: input.business, timezone: null, asOf,
    policy: { minJobs: MIN_JOBS, windowDays: WORKER_DAYS, concernAboveRate: null }, outcomes,
  });
  const record = result.records[0];
  // A job whose figures do not agree would make the total wrong, so nothing is said.
  if (result.caveats.length || !record || record.status !== "enough_jobs" || !record.rework) return null;
  const used = new Set(record.evidence);
  const again = counted.filter((row) => row.rework > 0 && used.has(row.job.id))
    .sort((a, b) => b.checkedOn.localeCompare(a.checkedOn) || a.job.id.localeCompare(b.job.id));
  const text = (value: string, most: number) => String(value || "").trim().slice(0, most);
  return {
    detail: `${number(record.rework)} of ${number(record.pieces)} needed rework`,
    jobs: number(record.jobs), pieces: number(record.pieces), rework: number(record.rework),
    rows: again.slice(0, MOST_ROWS).map((row) => ({
      id: row.job.id,
      title: [text(row.job.reference, 40), text(row.job.process, 60)].filter(Boolean).join(" · "),
      detail: `${number(row.returned)} pcs · ${shortDate(row.checkedOn)}`,
      value: `${number(row.rework)} ${row.rework === 1 ? "pc" : "pcs"}`,
    })),
    more: again.length > MOST_ROWS ? `The latest ${MOST_ROWS} of ${number(again.length)} jobs with rework.` : null,
  };
}
