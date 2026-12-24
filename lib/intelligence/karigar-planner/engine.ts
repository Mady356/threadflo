/**
 * Karigar & production planner (INT-AGT-008, build-for-review only).
 *
 * Proposes which karigar could take new work, flags overdue and at-risk jobs with
 * the orders they block, and shows capacity shortfall per week and the piece-rate
 * cost of the proposal. A plan only: it never issues a job, confirms Job Receive
 * or changes a production record (DEC-019/DEC-025 stay as they are).
 *
 * Pure and deterministic: no I/O, no model calls. Job and demand notes are never
 * read, so text inside them cannot steer an allocation.
 */
import { createHash } from "node:crypto";
import {
  businessDateAt,
  businessTimezone,
  addCalendarDays,
  isCalendarDate,
} from "../../threadflo/business-calendar";
import { jobOverdue } from "../reports";
import type { KhataSummary } from "./karigar-khata";
import {
  qualityKey,
  type QualitySignal,
  type QualityStanding,
} from "./karigar-quality";
import {
  KARIGAR_PLANNER_VERSION,
  type Allocation,
  type Demand,
  type JobRisk,
  type Karigar,
  type KarigarPlannerOutput,
  type KarigarSnapshot,
  type OpenJob,
  type WeekShortfall,
} from "./types";

const DAY_MS = 86_400_000;
export const KARIGAR_NOTICE =
  "Proposal only. No job is issued, no Job Receive is confirmed and no production record is changed. " +
  "Piece-rate cost is a cost of the plan, not profit.";

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const norm = (value: unknown) =>
  String(value ?? "")
    .trim()
    .toLowerCase();
const whole = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY_MS,
  );

/** Recorded weekly capacity in pieces, or null when it cannot be established. */
export function weeklyCapacity(karigar: Karigar): number | null {
  const pieces = karigar.capacity?.pieces;
  if (!whole(pieces)) return null;
  if (karigar.capacity.per === "week") return pieces;
  const days = karigar.workingDaysPerWeek;
  return whole(days) && days >= 1 && days <= 7 ? pieces * days : null;
}

/** Pending pieces on a job: given − came back, for piece units only. */
export function pendingPieces(
  job: OpenJob,
  pieceUnits: string[],
): { pending: number; otherUnits: boolean } {
  let pending = 0;
  let otherUnits = false;
  for (const output of job.outputs ?? []) {
    if (!pieceUnits.includes(norm(output.unit))) {
      otherUnits = true;
      continue;
    }
    pending += Math.max(0, Number(output.quantity) - Number(output.returned));
  }
  return { pending, otherUnits };
}

/** Fill free weekly capacity from week 0. Returns the weeks used and the finishing week, or null if it does not fit. */
function fill(free: number[], pieces: number) {
  const used = free.map(() => 0);
  let left = pieces;
  let finish: number | null = pieces === 0 ? 0 : null;
  for (let week = 0; week < free.length && left > 0; week++) {
    const take = Math.min(free[week], left);
    used[week] = take;
    left -= take;
    if (left === 0) finish = week;
  }
  return { used, finish, unplaced: left };
}

export type KarigarPlanOptions = {
  /**
   * Optional quality signal from `recordKarigarQuality`. Among candidates who can
   * finish by the need-by week, a karigar-skill pair above the merchant's threshold
   * is proposed after the others. "Not enough jobs" is never a penalty.
   */
  quality?: QualitySignal | null;
  /**
   * Optional summary from `buildKarigarKhata`. Advance outstanding per karigar is
   * shown as a fact beside the assignments. It is never read when ranking, so
   * allocations are identical with and without it.
   */
  khata?: KhataSummary | null;
};

export function planKarigars(
  snapshot: KarigarSnapshot,
  options: KarigarPlanOptions = {},
): KarigarPlannerOutput {
  const quality = options.quality ?? null;
  const timezone = businessTimezone(snapshot.timezone);
  const today = businessDateAt(snapshot.asOf, timezone);
  const weeksCount = whole(snapshot.policy.planningWeeks)
    ? Math.min(26, Math.max(1, snapshot.policy.planningWeeks))
    : 4;
  const minOnTime = whole(snapshot.policy.minOnTimeJobs)
    ? snapshot.policy.minOnTimeJobs
    : Number.POSITIVE_INFINITY;
  const pieceUnits = (snapshot.policy.pieceUnits ?? []).map(norm);
  const caveats: KarigarPlannerOutput["caveats"] = [];
  /** Week index of a business date: -1 before today, beyond the horizon stays ≥ weeksCount. */
  const weekOf = (date: string) =>
    date < today ? -1 : Math.floor(daysBetween(today, date) / 7);

  const karigars = new Map<string, Karigar>();
  const free = new Map<string, number[]>();
  for (const karigar of [...snapshot.karigars].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    if (karigars.has(karigar.id)) {
      caveats.push({
        code: "duplicate_karigar",
        detail: "A karigar is recorded twice; neither is used.",
        evidence: [karigar.id],
      });
      free.delete(karigar.id);
      continue;
    }
    karigars.set(karigar.id, karigar);
    if (!karigar.active) continue;
    const capacity = weeklyCapacity(karigar);
    if (capacity === null)
      caveats.push({
        code: "capacity_unknown",
        detail: "Capacity is not recorded.",
        evidence: [karigar.id],
      });
    else
      free.set(
        karigar.id,
        Array.from({ length: weeksCount }, () => capacity),
      );
  }
  const capacityPerWeek = [...free.values()].reduce(
    (sum, weeks) => sum + weeks[0],
    0,
  );
  const load = Array.from({ length: weeksCount }, () => 0);
  const shortfall = Array.from({ length: weeksCount }, () => 0);
  let overdueShortfall = 0;
  /** Pieces that finish after their deadline week count against that week. */
  const late = (deadlineWeek: number, used: number[], unplaced: number) => {
    const missed =
      used.slice(Math.max(0, deadlineWeek + 1)).reduce((sum, n) => sum + n, 0) +
      unplaced;
    if (deadlineWeek < 0)
      overdueShortfall += used.reduce((sum, n) => sum + n, 0) + unplaced;
    else if (deadlineWeek < weeksCount) shortfall[deadlineWeek] += missed;
  };
  const commit = (karigarId: string, used: number[]) => {
    const weeks = free.get(karigarId)!;
    used.forEach((n, week) => {
      weeks[week] -= n;
      load[week] += n;
    });
  };

  // Phase 1: existing load, earliest due first.
  const jobRisks: JobRisk[] = [];
  const active = snapshot.jobs
    .filter((job) => job.status === "active")
    .sort(
      (a, b) =>
        (a.due || "9999").localeCompare(b.due || "9999") ||
        a.id.localeCompare(b.id),
    );
  for (const job of active) {
    const { pending, otherUnits } = pendingPieces(job, pieceUnits);
    if (otherUnits)
      caveats.push({
        code: "non_piece_output",
        detail: "Output not in pieces is left out of capacity.",
        evidence: [job.id],
      });
    if (pending === 0) continue;
    const due = isCalendarDate(job.due) ? job.due : null;
    if (!due)
      caveats.push({
        code: "job_due_missing",
        detail: "Open job has no due date.",
        evidence: [job.id],
      });
    const weeks = free.get(job.worker);
    let finish: number | null = null;
    if (weeks) {
      const result = fill(weeks, pending);
      commit(job.worker, result.used);
      finish = result.finish;
      if (due) late(weekOf(due), result.used, result.unplaced);
    } else {
      caveats.push({
        code: "load_unplaced",
        detail: "Job's karigar has no usable capacity record.",
        evidence: [job.id, job.worker],
      });
      if (due) late(weekOf(due), [], pending);
    }
    if (!due) continue;
    const overdue = jobOverdue(
      {
        status: job.status,
        workspace: {
          due,
          outputs: job.outputs.filter((o) => pieceUnits.includes(norm(o.unit))),
        },
      },
      today,
    );
    const atRisk = !overdue && (finish === null || finish > weekOf(due));
    if (!overdue && !atRisk) continue;
    const status = overdue ? "overdue" : "at_risk";
    jobRisks.push({
      fingerprint: hash([
        "karigar-job-risk",
        snapshot.businessId,
        job.id,
        status,
      ]),
      jobId: job.id,
      karigarId: job.worker,
      status,
      due,
      pending,
      projectedFinishWeek: finish,
      blocksOrders: [...new Set(job.orderIds ?? [])].sort(),
      reasons: overdue
        ? ["due_before_today_in_business_date", "output_not_back"]
        : [
            finish === null
              ? "does_not_finish_within_horizon"
              : "projected_finish_after_due_week",
          ],
      authorizedActions: [],
    });
  }

  // Phase 2: new demand, earliest need first.
  const materialLeft = new Map<string, number | null>(
    (snapshot.materials ?? []).map((m) => [
      m.id,
      whole(m.available) ? m.available : null,
    ]),
  );
  const allocations: Allocation[] = [];
  const demand = [...snapshot.demand].sort(
    (a, b) =>
      (a.needBy || "9999").localeCompare(b.needBy || "9999") ||
      a.id.localeCompare(b.id),
  );
  for (const item of demand) allocations.push(allocate(item));

  function allocate(item: Demand): Allocation {
    const needBy = isCalendarDate(item.needBy) ? item.needBy : null;
    const needWeek = needBy ? weekOf(needBy) : weeksCount - 1;
    const evidence = [item.id];
    const reasons: string[] = [];
    const why: string[] = [];
    const base = {
      demandId: item.id,
      quantity: whole(item.quantity) ? item.quantity : 0,
      needBy,
      blocksOrders: [...new Set(item.orderIds ?? [])].sort(),
    };
    const result = (
      body: Omit<
        Allocation,
        "fingerprint" | "revision" | "authorizedActions" | keyof typeof base
      >,
    ): Allocation => {
      const full = {
        ...base,
        ...body,
        reasons: [...new Set(body.reasons)].sort(),
        evidence: [...new Set(body.evidence)].sort(),
      };
      return {
        fingerprint: hash(["karigar-allocation", snapshot.businessId, item.id]),
        revision: hash(full),
        ...full,
        authorizedActions: [],
      };
    };
    const unallocated = (
      reason: string,
      candidates: Allocation["candidates"] = [],
    ) => {
      if (needBy && base.quantity > 0) late(needWeek, [], base.quantity);
      return result({
        status: "unallocated",
        karigarId: null,
        projectedFinishWeek: null,
        why: [],
        reasons: [...reasons, reason],
        candidates,
        pieceRateMinor: null,
        costMinor: null,
        evidence,
      });
    };
    if (!whole(item.quantity) || item.quantity < 1)
      return unallocated("invalid_quantity");
    if (item.needBy && !needBy) reasons.push("need_by_invalid");

    // Material: unknown is flagged; a recorded shortage blocks the proposal.
    if (item.material) {
      evidence.push(item.material.id);
      const left =
        snapshot.materials === null
          ? undefined
          : materialLeft.get(item.material.id);
      const needed = item.material.perPiece * item.quantity;
      if (left === undefined || left === null || !Number.isFinite(needed))
        reasons.push("material_unverified");
      else if (left < needed) return unallocated("material_short");
      else materialLeft.set(item.material.id, left - needed);
    }

    const process = norm(item.process);
    const skilled = [...karigars.values()].filter(
      (k) => k.active && k.skills.map(norm).includes(process),
    );
    if (!process || !skilled.length) return unallocated("no_skill_match");
    const candidates = skilled
      .filter((k) => free.has(k.id))
      .map((k) => {
        const weeks = free.get(k.id)!;
        const trial = fill(weeks, item.quantity);
        const record =
          k.onTime &&
          whole(k.onTime.total) &&
          whole(k.onTime.onTime) &&
          k.onTime.total >= minOnTime &&
          k.onTime.total > 0
            ? k.onTime.onTime / k.onTime.total
            : null;
        const headroom = weeks
          .slice(0, Math.max(0, Math.min(weeksCount, needWeek + 1)))
          .reduce((sum, n) => sum + n, 0);
        const key = qualityKey(k.id, process);
        const standing: QualityStanding | null = !quality
          ? null
          : Object.hasOwn(quality.byKarigarSkill, key)
            ? quality.byKarigarSkill[key].standing
            : "no_record";
        return { karigar: k, trial, headroom, record, standing };
      })
      .sort((a, b) => {
        const fits = (c: typeof a) =>
          c.trial.finish !== null && c.trial.finish <= needWeek ? 1 : 0;
        const clear = (c: typeof a) =>
          c.standing === "above_threshold" ? 0 : 1;
        return (
          fits(b) - fits(a) ||
          clear(b) - clear(a) ||
          b.headroom - a.headroom ||
          (b.record ?? -1) - (a.record ?? -1) ||
          a.karigar.id.localeCompare(b.karigar.id)
        );
      });
    const listed = candidates.map((c) => ({
      karigarId: c.karigar.id,
      headroomByNeed: c.headroom,
      onTimeRate: c.record,
      finishWeek: c.trial.finish,
      ...(c.standing ? { quality: c.standing } : {}),
    }));
    if (!candidates.length) return unallocated("capacity_unknown");
    const best = candidates[0];
    if (best.trial.finish === null)
      return unallocated("no_capacity_in_horizon", listed);
    commit(best.karigar.id, best.trial.used);
    late(needBy ? needWeek : weeksCount, best.trial.used, 0);
    const fits = best.trial.finish <= needWeek;
    evidence.push(best.karigar.id);
    why.push(`Skill match: records "${process}" work.`);
    why.push(
      `Headroom: ${best.headroom} pieces free ${needBy ? "by the need-by week" : "in the planning horizon"} for ${item.quantity} needed.`,
    );
    why.push(
      best.record === null
        ? `On-time record: fewer than ${minOnTime} completed jobs, not used to rank.`
        : `On-time record: ${Math.round(best.record * 100)}% of recorded jobs.`,
    );
    if (best.standing) {
      const passedOver = candidates.filter(
        (c) =>
          c.standing === "above_threshold" &&
          c.trial.finish !== null &&
          c.trial.finish <= needWeek,
      ).length;
      why.push(
        best.standing === "not_enough_jobs" || best.standing === "no_record"
          ? "QC record: not enough jobs to use; not counted for or against."
          : best.standing === "within_threshold"
            ? `QC record: rework and reject share within the merchant's ${Math.round(quality!.concernAboveRate * 100)}% threshold.`
            : `QC record: above the merchant's ${Math.round(quality!.concernAboveRate * 100)}% threshold; no candidate within it, or without enough jobs, can finish by the need-by week.`,
      );
      if (passedOver && best.standing !== "above_threshold")
        why.push(
          `${passedOver} candidate(s) above the QC threshold were listed after this one.`,
        );
    }
    if (!fits) reasons.push("finishes_after_need_by");
    const rate = best.karigar.ratesMinor?.[process];
    const pieceRateMinor = whole(rate) ? rate : null;
    if (pieceRateMinor === null) reasons.push("piece_rate_unknown");
    return result({
      status: fits ? "proposed" : "proposed_late",
      karigarId: best.karigar.id,
      projectedFinishWeek: best.trial.finish,
      why,
      reasons,
      candidates: listed,
      pieceRateMinor,
      costMinor:
        pieceRateMinor === null ? null : pieceRateMinor * item.quantity,
      evidence,
    });
  }

  if (snapshot.materials === null)
    caveats.push({
      code: "materials_not_supplied",
      detail: "Material availability was not supplied.",
      evidence: [],
    });
  const weeks: WeekShortfall[] = load.map((n, week) => ({
    week,
    from: addCalendarDays(today, week * 7),
    to: addCalendarDays(today, week * 7 + 6),
    capacity: capacityPerWeek,
    load: n,
    shortfall: shortfall[week],
  }));
  const proposed = allocations.filter((a) => a.status !== "unallocated");
  return {
    agent: "karigar-planner",
    version: KARIGAR_PLANNER_VERSION,
    businessId: snapshot.businessId,
    timezone,
    today,
    allocations,
    jobRisks,
    weeks,
    overdueShortfall,
    cost: {
      totalMinor: proposed.reduce((sum, a) => sum + (a.costMinor ?? 0), 0),
      complete: proposed.every((a) => a.costMinor !== null),
      label: "Piece-rate cost of proposed work (cost only, not profit).",
    },
    ...(options.khata
      ? {
          karigarAccounts: snapshot.karigars
            .map((k) => {
              const row = Object.hasOwn(options.khata!.byKarigar, k.id)
                ? options.khata!.byKarigar[k.id]
                : null;
              return {
                karigarId: k.id,
                status: !row
                  ? ("no_khata_entries" as const)
                  : row.settlementProposed
                    ? ("stated" as const)
                    : ("not_stated" as const),
                advanceOutstandingMinor: row?.advanceOutstandingMinor ?? null,
                khataAsOf: options.khata!.today,
                note: "Fact from the karigar khata. Not used to choose or order karigars.",
              };
            })
            .sort((a, b) => a.karigarId.localeCompare(b.karigarId)),
        }
      : {}),
    caveats,
    notice: KARIGAR_NOTICE,
    authorizedActions: [],
  };
}
