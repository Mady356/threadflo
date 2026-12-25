/**
 * Karigar & production planner: snapshot and output shapes.
 *
 * Open jobs use the field names of the Production job document
 * (`lib/production/workspace.ts` → `Job`, `Output`): `worker`, `process`, `due`,
 * `status`, `outputs[].quantity` (given) and `outputs[].returned` (came back).
 * Pending = given − came back, per DEC-019; no partial-receiving rule is applied.
 */
import type { Job, Output } from "../../production/workspace";

export const KARIGAR_SNAPSHOT_SCHEMA = "karigar-planner-snapshot-v1";
export const KARIGAR_PLANNER_VERSION = "karigar-planner-v1";

export type Karigar = {
  id: string;
  name: string;
  /** Work types this karigar is recorded as doing (matched against a job's `process`). */
  skills: string[];
  /** Recorded capacity. `pieces: null` = unknown; never allocated against. */
  capacity: { pieces: number | null; per: "day" | "week" };
  /** Working days per week, required when capacity is per day. */
  workingDaysPerWeek?: number | null;
  /** Piece rate in minor units (paise) by skill; a missing rate leaves cost unknown. */
  ratesMinor?: Record<string, number | null>;
  /** Recorded on-time history from completed jobs. `null` = no record. */
  onTime?: { onTime: number; total: number } | null;
  active: boolean;
};

export type OpenJob = Pick<
  Job,
  "id" | "worker" | "process" | "due" | "status" | "notes"
> & {
  outputs: Array<Pick<Output, "productId" | "unit" | "quantity" | "returned">>;
  /** Sales orders waiting on this job's output. */
  orderIds?: string[];
};

export type Demand = {
  id: string;
  kind: "order_waiting_on_stock" | "festive_plan";
  /** Required work type, matched against karigar skills. */
  process: string;
  productId: string;
  quantity: number;
  needBy: string | null;
  orderIds?: string[];
  /** Material this work needs, if any. */
  material?: { id: string; perPiece: number } | null;
  notes?: string;
};

export type MaterialRow = {
  id: string;
  name: string;
  available: number | null;
  unit: string;
};

export type KarigarSnapshot = {
  schema: typeof KARIGAR_SNAPSHOT_SCHEMA;
  businessId: string;
  timezone?: string | null;
  asOf: string;
  policy: {
    planningWeeks: number;
    /** On-time record needs this many completed jobs before it ranks a karigar. */
    minOnTimeJobs: number;
    /** Units counted as pieces for capacity. */
    pieceUnits: string[];
  };
  karigars: Karigar[];
  jobs: OpenJob[];
  demand: Demand[];
  /** `null` = material availability not supplied. */
  materials: MaterialRow[] | null;
};

export type JobRisk = {
  fingerprint: string;
  jobId: string;
  karigarId: string;
  status: "overdue" | "at_risk";
  due: string;
  pending: number;
  /** Week index (0 = this week) the pending pieces would finish, null if beyond the horizon or unknown. */
  projectedFinishWeek: number | null;
  blocksOrders: string[];
  reasons: string[];
  authorizedActions: [];
};

export type Allocation = {
  fingerprint: string;
  revision: string;
  demandId: string;
  status: "proposed" | "proposed_late" | "unallocated";
  karigarId: string | null;
  quantity: number;
  needBy: string | null;
  projectedFinishWeek: number | null;
  why: string[];
  reasons: string[];
  candidates: Array<{
    karigarId: string;
    headroomByNeed: number;
    onTimeRate: number | null;
    finishWeek: number | null;
    /** Present only when a quality signal was supplied. */
    quality?:
      "within_threshold" | "above_threshold" | "not_enough_jobs" | "no_record";
  }>;
  pieceRateMinor: number | null;
  costMinor: number | null;
  blocksOrders: string[];
  evidence: string[];
  authorizedActions: [];
};

export type WeekShortfall = {
  week: number;
  from: string;
  to: string;
  capacity: number;
  load: number;
  /** Pieces due in this week that capacity cannot deliver by the week's end. */
  shortfall: number;
};

export type KarigarPlannerOutput = {
  agent: "karigar-planner";
  version: typeof KARIGAR_PLANNER_VERSION;
  businessId: string;
  timezone: string;
  today: string;
  allocations: Allocation[];
  jobRisks: JobRisk[];
  weeks: WeekShortfall[];
  overdueShortfall: number;
  cost: { totalMinor: number; complete: boolean; label: string };
  /**
   * Present only when a khata summary was supplied. Advance outstanding per
   * karigar, as a fact beside the assignments; `null` = not stated (unknown is
   * never zero). It never affects which karigar is proposed.
   */
  karigarAccounts?: Array<{
    karigarId: string;
    status: "stated" | "not_stated" | "no_khata_entries";
    advanceOutstandingMinor: number | null;
    khataAsOf: string;
    note: string;
  }>;
  caveats: Array<{ code: string; detail: string; evidence: string[] }>;
  notice: string;
  authorizedActions: [];
};
