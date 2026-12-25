/**
 * Karigar quality record (INT-AGT-008 capability 8, build-for-review only).
 *
 * From QC outcomes per job (pieces passed, sent for rework, rejected, with reason
 * codes) it reports, per karigar and per skill, the rework and reject rates seen
 * in a recent window. A record with fewer than the minimum jobs is shown as "not
 * enough jobs" and is never used against anyone.
 *
 * Tone: these are recorded outcomes of work, not judgements of people. Records
 * are listed alphabetically by karigar and skill, never ranked, and no record is
 * labelled good, bad, best or worst. Reason free text is never read or echoed.
 *
 * The optional quality signal (`qualitySignal`) feeds the Karigar Planner: it
 * marks a karigar-skill pair whose recorded rate is above the merchant's threshold
 * so that, among candidates who can finish on time, others are proposed first.
 *
 * Adapter contract (proposed): one `outcomes[]` row per Job Receive line, built
 * from the Production `Job` (`worker` → karigarId, `process` → skill) and its
 * `Output` (`accepted` → passed; returned − accepted on quality hold → rework or
 * reject as resolved in `qc_records.resolution_status`: `sent_back` → rework,
 * `rejected` → reject). Reason codes come from `qc_records.issue_type`.
 */
import {
  addCalendarDays,
  businessDateAt,
  businessTimezone,
  isCalendarDate,
} from "../../threadflo/business-calendar";
import {
  hash,
  label,
  norm,
  whole,
  uniqueSorted,
  type PlannerCaveat,
} from "../planner-shared";

export const KARIGAR_QUALITY_SCHEMA = "karigar-quality-snapshot-v1";
export const KARIGAR_QUALITY_VERSION = "karigar-quality-v1";
export const KARIGAR_QUALITY_NOTICE =
  "Recorded QC outcomes of work, shown alphabetically. They are not a judgement of any person, are not " +
  "a ranking, and change no record, rate or payment.";

export type QcOutcome = {
  id: string;
  jobId: string;
  karigarId: string;
  /** Work type, matched to the Karigar Planner's `process` and karigar `skills`. */
  skill: string;
  /** Business date the work came back and was checked. */
  checkedOn: string;
  passed: number;
  rework: number;
  rejected: number;
  reasons?: Array<{ code: string; pieces?: number; text?: string }>;
};

export type KarigarQualitySnapshot = {
  schema: typeof KARIGAR_QUALITY_SCHEMA;
  businessId: string;
  timezone?: string | null;
  asOf: string;
  policy: {
    /** Jobs needed in the window before a rate is shown or used. */
    minJobs: number;
    /** Only outcomes checked in the last N days count. */
    windowDays: number;
    /** Rework + reject share of pieces above which the planner proposes others first. `null` = signal off. */
    concernAboveRate: number | null;
  };
  outcomes: QcOutcome[];
};

export type QualityRecord = {
  fingerprint: string;
  revision: string;
  karigarId: string;
  skill: string;
  status: "enough_jobs" | "not_enough_jobs";
  /** Plain description, e.g. "not enough jobs (2 of 5 needed)". */
  display: string;
  jobs: number;
  pieces: number;
  passed: number;
  rework: number;
  rejected: number;
  /** Shares of checked pieces; `null` when there are not enough jobs. */
  reworkRate: number | null;
  rejectRate: number | null;
  reasonCounts: Array<{ code: string; pieces: number }>;
  window: { from: string; to: string };
  evidence: string[];
  authorizedActions: [];
};

export type QualityStanding =
  "within_threshold" | "above_threshold" | "not_enough_jobs" | "no_record";

/** What the Karigar Planner reads. Keyed by `karigarId::skill` (skill lower-cased). */
export type QualitySignal = {
  source: string;
  concernAboveRate: number;
  minJobs: number;
  byKarigarSkill: Record<
    string,
    {
      standing: Exclude<QualityStanding, "no_record">;
      defectRate: number | null;
      jobs: number;
    }
  >;
};

export type KarigarQualityOutput = {
  agent: "karigar-quality";
  version: typeof KARIGAR_QUALITY_VERSION;
  businessId: string;
  today: string;
  window: { from: string; to: string };
  records: QualityRecord[];
  signal: QualitySignal | null;
  caveats: PlannerCaveat[];
  notice: string;
  authorizedActions: [];
};

export const qualityKey = (karigarId: string, skill: string) =>
  `${karigarId}::${norm(skill)}`;

const rate = (part: number, total: number) =>
  total > 0 ? Math.round((part / total) * 10_000) / 10_000 : null;

export function recordKarigarQuality(
  snapshot: KarigarQualitySnapshot,
): KarigarQualityOutput {
  const timezone = businessTimezone(snapshot.timezone);
  const today = businessDateAt(snapshot.asOf, timezone);
  const caveats: PlannerCaveat[] = [];
  const minJobs =
    whole(snapshot.policy.minJobs) && snapshot.policy.minJobs >= 1
      ? snapshot.policy.minJobs
      : null;
  if (minJobs === null)
    caveats.push({
      code: "min_jobs_not_set",
      detail: "No valid minimum job count, so no rate is shown or used.",
      evidence: [],
    });
  const windowDays =
    whole(snapshot.policy.windowDays) && snapshot.policy.windowDays >= 1
      ? snapshot.policy.windowDays
      : 180;
  if (windowDays !== snapshot.policy.windowDays)
    caveats.push({
      code: "window_defaulted",
      detail: "Window days was invalid; 180 days was used.",
      evidence: [],
    });
  const window = { from: addCalendarDays(today, -windowDays + 1), to: today };

  type Acc = {
    karigarId: string;
    skill: string;
    jobs: Set<string>;
    passed: number;
    rework: number;
    rejected: number;
    reasons: Map<string, number>;
    evidence: Set<string>;
  };
  const groups = new Map<string, Acc>();
  const seen = new Set<string>();
  for (const outcome of [...snapshot.outcomes].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    if (seen.has(outcome.id)) {
      caveats.push({
        code: "duplicate_outcome",
        detail: "An outcome is listed twice; the second row is ignored.",
        evidence: [outcome.id],
      });
      continue;
    }
    seen.add(outcome.id);
    if (!isCalendarDate(outcome.checkedOn)) {
      caveats.push({
        code: "checked_date_missing",
        detail: "Outcome has no valid check date and is left out.",
        evidence: [outcome.id],
      });
      continue;
    }
    if (outcome.checkedOn < window.from || outcome.checkedOn > window.to)
      continue;
    if (
      !whole(outcome.passed) ||
      !whole(outcome.rework) ||
      !whole(outcome.rejected) ||
      outcome.passed + outcome.rework + outcome.rejected === 0
    ) {
      caveats.push({
        code: "invalid_outcome_counts",
        detail: "Outcome counts are missing or not whole pieces; left out.",
        evidence: [outcome.id],
      });
      continue;
    }
    const karigarId = label(outcome.karigarId, 60);
    const skill = norm(outcome.skill);
    if (!karigarId || !skill) {
      caveats.push({
        code: "karigar_or_skill_missing",
        detail: "Outcome has no karigar or skill; left out.",
        evidence: [outcome.id],
      });
      continue;
    }
    const key = qualityKey(karigarId, skill);
    const acc =
      groups.get(key) ??
      ({
        karigarId,
        skill,
        jobs: new Set(),
        passed: 0,
        rework: 0,
        rejected: 0,
        reasons: new Map(),
        evidence: new Set(),
      } satisfies Acc);
    groups.set(key, acc);
    acc.jobs.add(outcome.jobId);
    acc.passed += outcome.passed;
    acc.rework += outcome.rework;
    acc.rejected += outcome.rejected;
    acc.evidence.add(outcome.id);
    // Only the code is used, sanitised to a short token. Reason text is never read.
    for (const reason of outcome.reasons ?? []) {
      const code = norm(reason.code)
        .replace(/[^a-z0-9_-]/g, "_")
        .slice(0, 40);
      if (!code) continue;
      const pieces = whole(reason.pieces) ? reason.pieces : 0;
      acc.reasons.set(code, (acc.reasons.get(code) ?? 0) + pieces);
    }
  }

  const records: QualityRecord[] = [...groups.values()]
    .sort(
      (a, b) =>
        a.karigarId.localeCompare(b.karigarId) ||
        a.skill.localeCompare(b.skill),
    )
    .map((acc) => {
      const jobs = acc.jobs.size;
      const pieces = acc.passed + acc.rework + acc.rejected;
      const enough = minJobs !== null && jobs >= minJobs;
      const body = {
        karigarId: acc.karigarId,
        skill: acc.skill,
        status: enough
          ? ("enough_jobs" as const)
          : ("not_enough_jobs" as const),
        display: enough
          ? `${jobs} jobs, ${pieces} pieces checked: ${acc.rework} sent for rework, ${acc.rejected} rejected.`
          : `Not enough jobs (${jobs} of ${minJobs ?? "?"} needed).`,
        jobs,
        pieces,
        passed: acc.passed,
        rework: acc.rework,
        rejected: acc.rejected,
        reworkRate: enough ? rate(acc.rework, pieces) : null,
        rejectRate: enough ? rate(acc.rejected, pieces) : null,
        reasonCounts: [...acc.reasons.entries()]
          .map(([code, n]) => ({ code, pieces: n }))
          .sort((a, b) => a.code.localeCompare(b.code)),
        window,
        evidence: uniqueSorted(acc.evidence),
      };
      return {
        fingerprint: hash([
          "karigar-quality",
          snapshot.businessId,
          acc.karigarId,
          acc.skill,
        ]),
        revision: hash(body),
        ...body,
        authorizedActions: [] as [],
      };
    });

  const threshold = snapshot.policy.concernAboveRate;
  let signal: QualitySignal | null = null;
  if (
    typeof threshold === "number" &&
    Number.isFinite(threshold) &&
    threshold >= 0 &&
    threshold <= 1 &&
    minJobs !== null
  ) {
    signal = {
      source: hash(records.map((r) => r.revision)),
      concernAboveRate: threshold,
      minJobs,
      byKarigarSkill: Object.fromEntries(
        records.map((r) => {
          const defectRate =
            r.status === "enough_jobs"
              ? rate(r.rework + r.rejected, r.pieces)
              : null;
          const standing =
            defectRate === null
              ? ("not_enough_jobs" as const)
              : defectRate > threshold
                ? ("above_threshold" as const)
                : ("within_threshold" as const);
          return [
            qualityKey(r.karigarId, r.skill),
            { standing, defectRate, jobs: r.jobs },
          ];
        }),
      ),
    };
  } else if (threshold !== null && threshold !== undefined) {
    caveats.push({
      code: "invalid_concern_threshold",
      detail:
        "Concern threshold must be a share from 0 to 1; the planner signal is off.",
      evidence: [],
    });
  }

  return {
    agent: "karigar-quality",
    version: KARIGAR_QUALITY_VERSION,
    businessId: snapshot.businessId,
    today,
    window,
    records,
    signal,
    caveats,
    notice: KARIGAR_QUALITY_NOTICE,
    authorizedActions: [],
  };
}
