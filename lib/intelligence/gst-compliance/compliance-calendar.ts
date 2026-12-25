/**
 * Compliance calendar. Read/propose only.
 *
 * Due dates come ONLY from a reviewed rule table: each rule carries a `source`
 * and a `reviewedOn` date. Nothing here remembers a statutory date. The
 * reviewed table in `reviewed-config.ts` is empty until the owner or the
 * accountant supplies it, and the calendar then abstains with
 * `rules_not_reviewed`.
 *
 * E-way bill warnings use the validity end date given in the input. Validity
 * is never worked out from distance or vehicle rules.
 *
 * The calendar files nothing, sends no reminder and calls no portal.
 */
import { stableHash } from "./gstin";
import { REVIEWED_DUE_DATE_RULES } from "./reviewed-config";

export type DueDateRule = {
  id: string;
  /** What falls due, as the reviewer named it. */
  obligation: string;
  /** Seller registration kinds the rule applies to, e.g. "regular". */
  registrationKinds: string[];
  /** Seller filing frequencies the rule applies to, e.g. "monthly". */
  filingFrequencies: string[];
  /** The tax period the obligation covers. Quarters and years are April–March. */
  periodKind: "month" | "quarter" | "financial_year";
  due: {
    /** Whole months from the month the tax period ends in (1 = the next month). */
    monthsAfterPeriodEnd: number;
    dayOfMonth: number;
  };
  /** Two-digit state codes. Absent means every state. */
  states?: string[];
  /** Applies to tax periods ending on or after / on or before these dates. */
  effectiveFrom?: string;
  effectiveTo?: string;
  /** Where the reviewer took the date from. Required. */
  source: string;
  /** ISO date the rule was reviewed. Required. */
  reviewedOn: string;
};

export type CalendarConfig = {
  /** A rule reviewed longer ago than this is flagged `source_stale`. */
  ruleStaleAfterDays: number;
  /** An e-way bill ending within this many days is `expiring_soon`. */
  ewayWarnDays: number;
};

/** This agent's choices, not calibrated on real data. */
export const CALENDAR_DEFAULTS: CalendarConfig = {
  ruleStaleAfterDays: 180,
  ewayWarnDays: 1,
};

export type EwayRecord = {
  id: string;
  /** E-way bill number as recorded. Data only. */
  number?: string;
  /** Validity end, ISO date or date-time, as shown on the e-way bill. */
  validUntil?: string | null;
  status?: "active" | "cancelled" | "delivered";
};

export type CalendarInput = {
  /** Today, ISO date. */
  asOf: string;
  /** Due dates falling in this range are listed. */
  window: { from: string; to: string };
  seller: {
    registrationKind: string | null;
    filingFrequency: string | null;
    /** Two-digit state code. Needed only by rules limited to some states. */
    state?: string | null;
  } | null;
  /** Defaults to the reviewed table, which is empty until supplied. */
  rules?: DueDateRule[];
  /**
   * Filings the shop has recorded. Omit when not known: a passed due date is
   * then "filing not known", never "overdue".
   */
  filings?: { ruleId: string; taxPeriod: string; filedOn: string }[];
  ewayBills?: EwayRecord[];
  config?: Partial<CalendarConfig>;
};

export type CalendarCaveatCode =
  | "rules_not_reviewed"
  | "rule_unreviewed"
  | "rule_invalid"
  | "source_missing"
  | "source_stale"
  | "no_rule_for_seller"
  | "seller_state_missing"
  | "filing_status_unknown"
  | "input_invalid"
  | "unverified";

export type CalendarCaveat = { code: CalendarCaveatCode; detail: string };

export type DueDateItem = {
  ruleId: string;
  obligation: string;
  /** "2026-11" for a month, "2026-10..2026-12" for a quarter or year. */
  taxPeriod: string;
  dueDate: string;
  /** Negative once the date has passed. */
  daysLeft: number;
  status:
    | "upcoming"
    | "due_today"
    | "filed"
    | "overdue"
    | "due_date_passed_filing_not_known";
  filedOn: string | null;
  source: string;
  reviewedOn: string;
  ruleStale: boolean;
  fingerprint: string;
};

export type EwayWarning = {
  id: string;
  number: string;
  validUntil: string | null;
  daysLeft: number | null;
  status: "expired" | "expires_today" | "expiring_soon" | "validity_not_given";
  fingerprint: string;
};

export type CalendarResult = {
  agent: "gst-compliance.compliance-calendar";
  version: 1;
  label: "FOR REVIEW - DATES FROM THE REVIEWED RULE TABLE ONLY";
  /** Covers the due dates. E-way warnings are produced either way. */
  status: "ready_for_review" | "abstained";
  abstained: CalendarCaveat[];
  asOf: string;
  window: { from: string; to: string } | null;
  config: CalendarConfig;
  dueDates: DueDateItem[];
  summary: {
    upcoming: number;
    dueToday: number;
    overdue: number;
    filingNotKnown: number;
    filed: number;
  };
  eway: {
    checked: number;
    valid: number;
    notActive: number;
    warnings: EwayWarning[];
  };
  caveats: CalendarCaveat[];
  revision: string;
  authorizedActions: [];
};

const isIsoDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === v;
};
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
/** Months since year 0, so month arithmetic stays in integers. */
const monthIndex = (iso: string) =>
  +iso.slice(0, 4) * 12 + +iso.slice(5, 7) - 1;
const ym = (index: number) => ({
  year: Math.floor(index / 12),
  month: (index % 12) + 1,
});
const lastDay = (index: number) => {
  const { year, month } = ym(index);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};
const label = (text: unknown, max: number) =>
  (typeof text === "string" ? text : "")
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const PERIOD_MONTHS = { month: 1, quarter: 3, financial_year: 12 } as const;

function ruleProblem(rule: unknown): string | null {
  if (typeof rule !== "object" || rule === null) return "not an object";
  const r = rule as Partial<DueDateRule>;
  const list = (v: unknown) =>
    Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string");
  if (typeof r.id !== "string" || !r.id) return "no id";
  if (typeof r.obligation !== "string" || !r.obligation) return "no obligation";
  if (!list(r.registrationKinds) || !list(r.filingFrequencies))
    return "no registration kind or filing frequency";
  if (!r.periodKind || !(r.periodKind in PERIOD_MONTHS)) return "period kind";
  const months = r.due?.monthsAfterPeriodEnd;
  const day = r.due?.dayOfMonth;
  if (
    typeof months !== "number" ||
    !Number.isInteger(months) ||
    months < 0 ||
    months > 24
  )
    return "months after period end";
  if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > 31)
    return "day of month";
  if (r.states !== undefined && !list(r.states)) return "states";
  if (r.effectiveFrom !== undefined && !isIsoDate(r.effectiveFrom))
    return "effectiveFrom";
  if (r.effectiveTo !== undefined && !isIsoDate(r.effectiveTo))
    return "effectiveTo";
  return null;
}

export function prepareComplianceCalendar(
  input: CalendarInput,
): CalendarResult {
  const config: CalendarConfig = { ...CALENDAR_DEFAULTS };
  for (const key of Object.keys(config) as (keyof CalendarConfig)[]) {
    const v = input.config?.[key];
    if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0)
      config[key] = v;
  }
  const abstained: CalendarCaveat[] = [];
  const caveats: CalendarCaveat[] = [];
  const dueDates: DueDateItem[] = [];
  const asOfOk = isIsoDate(input.asOf);
  const windowOk =
    isIsoDate(input.window?.from) &&
    isIsoDate(input.window?.to) &&
    input.window.from <= input.window.to &&
    monthIndex(input.window.to) - monthIndex(input.window.from) <= 60;

  // ------------------------------------------------------------ due dates
  const allRules = input.rules ?? REVIEWED_DUE_DATE_RULES;
  if (!asOfOk || !windowOk)
    abstained.push({
      code: "input_invalid",
      detail:
        "asOf and the window must be ISO dates, with a window of at most five years.",
    });
  else if (!Array.isArray(allRules) || allRules.length === 0)
    abstained.push({
      code: "rules_not_reviewed",
      detail:
        "The reviewed due-date table is empty. No due date is taken from memory.",
    });
  else {
    const usable: DueDateRule[] = [];
    for (const rule of allRules) {
      const id = label((rule as { id?: unknown })?.id, 40) || "(no id)";
      const problem = ruleProblem(rule);
      if (problem)
        caveats.push({
          code: "rule_invalid",
          detail: `Rule ${id} was left out (${problem}).`,
        });
      else if (
        typeof rule.source !== "string" ||
        !rule.source.trim() ||
        !isIsoDate(rule.reviewedOn) ||
        rule.reviewedOn > input.asOf
      )
        caveats.push({
          code: "rule_unreviewed",
          detail: `Rule ${id} was left out: it needs a source and a review date that is not in the future.`,
        });
      else usable.push(rule);
    }
    const kind = input.seller?.registrationKind;
    const frequency = input.seller?.filingFrequency;
    if (!usable.length)
      abstained.push({
        code: "rules_not_reviewed",
        detail: "No rule in the table has a source and a review date.",
      });
    else if (!kind || !frequency)
      abstained.push({
        code: "source_missing",
        detail:
          "The seller's registration kind and filing frequency are needed to pick the rules.",
      });
    else {
      const state = input.seller?.state ?? null;
      const mine = usable.filter((r) => {
        if (
          !r.registrationKinds.includes(kind) ||
          !r.filingFrequencies.includes(frequency)
        )
          return false;
        if (!r.states) return true;
        if (!state) {
          caveats.push({
            code: "seller_state_missing",
            detail: `Rule ${label(r.id, 40)} applies to some states only and the seller's state was not given. It was left out.`,
          });
          return false;
        }
        return r.states.includes(state);
      });
      if (!mine.length)
        abstained.push({
          code: "no_rule_for_seller",
          detail:
            "No reviewed rule covers this registration kind and filing frequency.",
        });
      const filings = Array.isArray(input.filings) ? input.filings : null;
      const today = dayNumber(input.asOf);
      const from = monthIndex(input.window.from);
      const to = monthIndex(input.window.to);
      for (const rule of mine) {
        const span = PERIOD_MONTHS[rule.periodKind];
        const stale =
          today - dayNumber(rule.reviewedOn) > config.ruleStaleAfterDays;
        for (
          let end = from - rule.due.monthsAfterPeriodEnd;
          end <= to - rule.due.monthsAfterPeriodEnd;
          end++
        ) {
          const { year: endYear, month: endMonth } = ym(end);
          // April–March: quarters end in Jun, Sep, Dec, Mar; years end in Mar.
          if (span === 3 && endMonth % 3 !== 0) continue;
          if (span === 12 && endMonth !== 3) continue;
          const periodEnd = `${endYear}-${pad(endMonth)}-${pad(lastDay(end))}`;
          if (rule.effectiveFrom && periodEnd < rule.effectiveFrom) continue;
          if (rule.effectiveTo && periodEnd > rule.effectiveTo) continue;
          const dueIndex = end + rule.due.monthsAfterPeriodEnd;
          const due = ym(dueIndex);
          if (rule.due.dayOfMonth > lastDay(dueIndex)) {
            caveats.push({
              code: "rule_invalid",
              detail: `Rule ${label(rule.id, 40)} names day ${rule.due.dayOfMonth}, which ${due.year}-${pad(due.month)} does not have. That date was left out, not moved.`,
            });
            continue;
          }
          const dueDate = `${due.year}-${pad(due.month)}-${pad(rule.due.dayOfMonth)}`;
          if (dueDate < input.window.from || dueDate > input.window.to)
            continue;
          const start = ym(end - span + 1);
          const taxPeriod =
            span === 1
              ? `${endYear}-${pad(endMonth)}`
              : `${start.year}-${pad(start.month)}..${endYear}-${pad(endMonth)}`;
          const filing = filings?.find(
            (f) =>
              f?.ruleId === rule.id &&
              f?.taxPeriod === taxPeriod &&
              isIsoDate(f?.filedOn),
          );
          const daysLeft = dayNumber(dueDate) - today;
          const status: DueDateItem["status"] = filing
            ? "filed"
            : daysLeft > 0
              ? "upcoming"
              : daysLeft === 0
                ? "due_today"
                : filings
                  ? "overdue"
                  : "due_date_passed_filing_not_known";
          const core = {
            ruleId: label(rule.id, 40),
            obligation: label(rule.obligation, 80),
            taxPeriod,
            dueDate,
            status,
            filedOn: filing?.filedOn ?? null,
            source: label(rule.source, 200),
            reviewedOn: rule.reviewedOn,
            ruleStale: stale,
          };
          dueDates.push({
            ...core,
            daysLeft,
            // Days left changes daily; the case identity does not.
            fingerprint: stableHash({ code: "due_date", ...core }),
          });
        }
        if (stale)
          caveats.push({
            code: "source_stale",
            detail: `Rule ${label(rule.id, 40)} was last reviewed on ${rule.reviewedOn}. Check it is still current.`,
          });
      }
      if (
        !filings &&
        dueDates.some((d) => d.status === "due_date_passed_filing_not_known")
      )
        caveats.push({
          code: "filing_status_unknown",
          detail:
            "No filing record was given, so a passed due date is not called overdue.",
        });
      caveats.push({
        code: "unverified",
        detail:
          "Dates are worked out from the rule table as written. Extensions, holiday shifts and later notifications are not known to this agent.",
      });
    }
  }
  dueDates.sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.ruleId.localeCompare(b.ruleId) ||
      a.taxPeriod.localeCompare(b.taxPeriod),
  );
  if (abstained.length) dueDates.length = 0;

  // ------------------------------------------------- e-way bill validity
  const eway: CalendarResult["eway"] = {
    checked: 0,
    valid: 0,
    notActive: 0,
    warnings: [],
  };
  if (asOfOk)
    for (const bill of Array.isArray(input.ewayBills) ? input.ewayBills : []) {
      if (typeof bill !== "object" || bill === null) continue;
      eway.checked++;
      if (bill.status === "cancelled" || bill.status === "delivered") {
        eway.notActive++;
        continue;
      }
      const date =
        typeof bill.validUntil === "string" ? bill.validUntil.slice(0, 10) : "";
      const validUntil = isIsoDate(date) ? date : null;
      const daysLeft = validUntil
        ? dayNumber(validUntil) - dayNumber(input.asOf)
        : null;
      const status: EwayWarning["status"] | null =
        daysLeft === null
          ? "validity_not_given"
          : daysLeft < 0
            ? "expired"
            : daysLeft === 0
              ? "expires_today"
              : daysLeft <= config.ewayWarnDays
                ? "expiring_soon"
                : null;
      if (!status) {
        eway.valid++;
        continue;
      }
      const core = {
        id: label(bill.id, 64),
        number: label(bill.number, 20).replace(/[^A-Za-z0-9 -]/g, ""),
        validUntil,
        status,
      };
      eway.warnings.push({
        ...core,
        daysLeft,
        fingerprint: stableHash({ code: "eway", ...core }),
      });
    }
  eway.warnings.sort(
    (a, b) =>
      (a.validUntil ?? "").localeCompare(b.validUntil ?? "") ||
      a.id.localeCompare(b.id),
  );
  if (eway.checked)
    caveats.push({
      code: "unverified",
      detail:
        "E-way validity is compared by date only, using the end date given. The time of day and any extension are not tracked.",
    });

  const count = (s: DueDateItem["status"]) =>
    dueDates.filter((d) => d.status === s).length;
  const body = {
    asOf: typeof input.asOf === "string" ? input.asOf.slice(0, 10) : "",
    window: windowOk ? { from: input.window.from, to: input.window.to } : null,
    config,
    dueDates,
    summary: {
      upcoming: count("upcoming"),
      dueToday: count("due_today"),
      overdue: count("overdue"),
      filingNotKnown: count("due_date_passed_filing_not_known"),
      filed: count("filed"),
    },
    eway,
    caveats,
  };
  return {
    agent: "gst-compliance.compliance-calendar",
    version: 1,
    label: "FOR REVIEW - DATES FROM THE REVIEWED RULE TABLE ONLY",
    status: abstained.length ? "abstained" : "ready_for_review",
    abstained,
    ...body,
    revision: stableHash({ abstained, ...body }),
    authorizedActions: [],
  };
}
