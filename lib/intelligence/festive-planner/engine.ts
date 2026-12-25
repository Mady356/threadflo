/**
 * Festive & season planner (INT-AGT-008, build-for-review only).
 *
 * Works back from each event's selling window to today and says by when fabric,
 * dyeing, karigar work and finishing must happen. Quantities come only from an
 * explicit merchant intent applied to recorded history; this is a plan from
 * stated assumptions, never a demand forecast (`forecast.demand` is disabled).
 *
 * Pure and deterministic: no I/O, no model calls, no writes. It never creates a
 * purchase order or a production job.
 */
import { createHash } from "node:crypto";
import {
  addCalendarDays,
  businessDateAt,
  businessTimezone,
  isCalendarDate,
} from "../../threadflo/business-calendar";
import {
  FESTIVE_PLANNER_VERSION,
  type Caveat,
  type CalendarEvent,
  type Emphasis,
  type FestivePlan,
  type FestivePlannerOutput,
  type FestiveSnapshot,
  type LeadTime,
  type Milestone,
  type MilestoneKey,
  type MilestoneStatus,
  type QuantityProposal,
  type StageDays,
} from "./types";

const DAY_MS = 86_400_000;
const MAX_STAGE_DAYS = 365;

export const FESTIVE_NOTICE =
  "Plan from the merchant's stated assumptions and recorded history. It is not a demand forecast, " +
  "creates no purchase order or production job, and changes no record.";

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY_MS,
  );
}

/** Source text is data: control characters removed, length bounded, never interpreted. */
export function label(value: unknown, max = 80): string {
  // eslint-disable-next-line no-control-regex
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
}

const norm = (value: string) => label(value).toLowerCase();
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const wholeOrNull = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

function stage(
  value: StageDays,
  code: string,
  ref: string,
  caveats: Caveat[],
): number | null {
  if (value === null || value === undefined) return null;
  if (wholeOrNull(value) && value <= MAX_STAGE_DAYS) return value;
  caveats.push({
    code: "invalid_lead_time",
    detail: `${code} is not a whole number of days from 0 to 365.`,
    evidence: [ref],
  });
  return null;
}

const STATUS_ORDER: MilestoneStatus[] = [
  "too_late",
  "at_risk",
  "unknown",
  "on_track",
  "covered",
];
const worst = (statuses: MilestoneStatus[]) =>
  STATUS_ORDER.find((status) => statuses.includes(status)) ?? "unknown";

function milestoneStatus(
  date: string | null,
  today: string,
  buffer: number,
): MilestoneStatus {
  if (date === null) return "unknown";
  const days = daysBetween(today, date);
  if (days < 0) return "too_late";
  return days <= buffer ? "at_risk" : "on_track";
}

/**
 * Back-schedule from the first selling day. A missing stage makes that milestone
 * and every earlier one unknown; it is never treated as zero days.
 */
export function backSchedule(
  sellFrom: string,
  stages: {
    transit: number | null;
    finishing: number | null;
    karigar: number | null;
    dyeing: number | null;
    fabric: number | null;
  },
): Record<MilestoneKey, string | null> {
  const ready =
    stages.transit === null ? null : addCalendarDays(sellFrom, -stages.transit);
  const back = (date: string | null, days: number | null) =>
    date === null || days === null ? null : addCalendarDays(date, -days);
  const karigarReturn = back(ready, stages.finishing);
  const karigarIssue = back(karigarReturn, stages.karigar);
  const dyeingStart = back(karigarIssue, stages.dyeing);
  const fabricOrder = back(dyeingStart, stages.fabric);
  return {
    fabric_order: fabricOrder,
    dyeing_start: dyeingStart,
    karigar_issue: karigarIssue,
    karigar_return: karigarReturn,
    ready,
    sell_from: sellFrom,
  };
}

const MILESTONE_LABELS: Record<MilestoneKey, string> = {
  fabric_order: "Fabric ordered by",
  dyeing_start: "Sent for dyeing or printing by",
  karigar_issue: "Sent to karigars by",
  karigar_return: "Back from karigars by",
  ready: "Finished, checked and photographed by",
  sell_from: "Selling starts",
};

function quantityFor(
  snapshot: FestiveSnapshot,
  event: CalendarEvent,
  category: string,
  evidence: string[],
): QuantityProposal {
  const key = norm(category);
  const intents = snapshot.intents.filter(
    (intent) => intent.eventId === event.id && norm(intent.category) === key,
  );
  const none = (
    reason: QuantityProposal["reason"],
    assumptions: string[] = [],
  ): QuantityProposal => ({
    target: null,
    toMake: null,
    basis: null,
    reason,
    assumptions,
  });
  if (!intents.length)
    return none("no_merchant_intent", [
      "No merchant intent was stated for this event and category.",
    ]);
  if (intents.length > 1) {
    evidence.push(...intents.map((intent) => intent.id));
    return none("conflicting_intent", [
      "More than one merchant intent was stated; the merchant must choose one.",
    ]);
  }
  const intent = intents[0];
  evidence.push(intent.id);
  const hasUnits = intent.units !== undefined && intent.units !== null;
  const hasPct = intent.changePct !== undefined && intent.changePct !== null;
  let target: number;
  let basis: QuantityProposal["basis"];
  const assumptions: string[] = [];
  if (hasUnits === hasPct)
    return none("invalid_intent", [
      "An intent states either a unit quantity or a change on history.",
    ]);
  if (hasUnits) {
    if (!wholeOrNull(intent.units) || intent.units > 1_000_000)
      return none("invalid_intent");
    target = intent.units;
    basis = "merchant_units";
    assumptions.push(`Merchant stated ${target} units (intent ${intent.id}).`);
  } else {
    const pct = intent.changePct as number;
    if (!Number.isFinite(pct) || pct < -100 || pct > 500)
      return none("invalid_intent");
    const min = snapshot.policy.minHistoryDays;
    if (!wholeOrNull(min) || min < 1)
      return none("min_history_not_reviewed", [
        "No reviewed minimum history is set, so history cannot size a quantity.",
      ]);
    const windows = snapshot.history.filter(
      (row) => row.eventId === event.id && norm(row.category) === key,
    );
    evidence.push(...windows.map((row) => row.id));
    if (windows.length > 1)
      return none("conflicting_history", [
        "More than one history window was recorded; review which applies.",
      ]);
    const row = windows[0];
    const span =
      row && isCalendarDate(row.from) && isCalendarDate(row.to)
        ? daysBetween(row.from, row.to) + 1
        : 0;
    if (
      !row ||
      row.unitsSold === null ||
      !wholeOrNull(row.unitsSold) ||
      !wholeOrNull(row.recordedDays) ||
      span < 1 ||
      row.recordedDays < span ||
      row.recordedDays < min
    ) {
      return none("insufficient_history", [
        `Needs a complete recorded comparable window of at least ${min} days; ` +
          (row
            ? `${row.recordedDays} of ${span} days recorded.`
            : "none was recorded."),
      ]);
    }
    target = Math.ceil((row.unitsSold * (100 + pct)) / 100);
    basis = "merchant_change_on_history";
    assumptions.push(
      `${row.unitsSold} units recorded ${row.from} to ${row.to} (${row.id}), ${pct >= 0 ? "+" : ""}${pct}% stated by the merchant (intent ${intent.id}), rounded up.`,
    );
  }
  let toMake: number | null = null;
  if (snapshot.stock === null)
    assumptions.push(
      "Stock was not supplied, so the quantity to make is unknown.",
    );
  else if (snapshot.openProduction === null)
    assumptions.push(
      "Open production was not supplied, so the quantity to make is unknown.",
    );
  else {
    const stock = snapshot.stock.filter((row) => norm(row.category) === key);
    const open = snapshot.openProduction.filter(
      (row) => norm(row.category) === key,
    );
    if (
      stock.some((row) => !wholeOrNull(row.sellable)) ||
      open.some((row) => !wholeOrNull(row.pending))
    ) {
      assumptions.push(
        "A stock or open-production quantity is unknown, so the quantity to make is unknown.",
      );
    } else {
      const sellable = stock.reduce(
        (sum, row) => sum + (row.sellable as number),
        0,
      );
      const pending = open.reduce((sum, row) => sum + row.pending, 0);
      evidence.push(
        ...stock.map((row) => row.id),
        ...open.map((row) => row.id),
      );
      toMake = Math.max(0, target - sellable - pending);
      assumptions.push(
        `Less ${sellable} sellable in stock and ${pending} pending in open production.`,
      );
    }
  }
  return { target, toMake, basis, reason: null, assumptions };
}

export function planFestive(snapshot: FestiveSnapshot): FestivePlannerOutput {
  const timezone = businessTimezone(snapshot.timezone);
  const today = businessDateAt(snapshot.asOf, timezone);
  const caveats: Caveat[] = [];
  const excluded: FestivePlannerOutput["excluded"] = [];
  const plans: FestivePlan[] = [];
  const emphasis: Emphasis[] = [];
  const buffer = wholeOrNull(snapshot.policy.atRiskBufferDays)
    ? snapshot.policy.atRiskBufferDays
    : 0;
  const horizon = wholeOrNull(snapshot.policy.horizonDays)
    ? snapshot.policy.horizonDays
    : 365;
  if (!snapshot.calendar.reviewedAt)
    caveats.push({
      code: "calendar_not_reviewed",
      detail: "The season calendar has no merchant review date.",
      evidence: [snapshot.calendar.sourceId],
    });

  const counts = new Map<string, number>();
  for (const event of snapshot.calendar.events)
    counts.set(event.id, (counts.get(event.id) ?? 0) + 1);

  const events = [...snapshot.calendar.events].sort(
    (a, b) => a.sellFrom.localeCompare(b.sellFrom) || a.id.localeCompare(b.id),
  );
  for (const event of events) {
    if ((counts.get(event.id) ?? 0) > 1) {
      if (!excluded.some((row) => row.eventId === event.id))
        excluded.push({ eventId: event.id, reason: "duplicate_event" });
      continue;
    }
    if (
      !isCalendarDate(event.sellFrom) ||
      !isCalendarDate(event.sellTo) ||
      event.sellTo < event.sellFrom
    ) {
      excluded.push({ eventId: event.id, reason: "invalid_dates" });
      continue;
    }
    if (event.sellTo < today) {
      excluded.push({ eventId: event.id, reason: "window_ended" });
      continue;
    }
    if (daysBetween(today, event.sellFrom) > horizon) {
      excluded.push({ eventId: event.id, reason: "beyond_horizon" });
      continue;
    }
    const name = label(event.name);
    const categories = new Map<string, string>();
    for (const category of [
      ...(event.categories ?? []),
      ...snapshot.intents
        .filter((intent) => intent.eventId === event.id)
        .map((intent) => intent.category),
    ]) {
      if (label(category)) categories.set(norm(category), label(category));
    }
    emphasis.push({
      eventId: event.id,
      eventName: name,
      colours: (event.colours ?? [])
        .filter((row) => label(row.colour))
        .map((row) => ({
          colour: label(row.colour, 40),
          date: row.date && isCalendarDate(row.date) ? row.date : null,
        })),
      categories: (event.categories ?? [])
        .map((category) => label(category))
        .filter(Boolean),
      source: snapshot.calendar.sourceId,
    });

    // Courier transit: the slowest region decides; any unknown region makes it unknown.
    const regionDays = event.regions.map((region) => {
      const rows = snapshot.transit.filter(
        (row) => norm(row.region) === norm(region),
      );
      if (rows.length !== 1) {
        caveats.push({
          code: rows.length ? "conflicting_transit" : "missing_transit",
          detail: `Courier transit for region "${label(region)}" is ${rows.length ? "recorded more than once" : "not recorded"}.`,
          evidence: rows.map((row) => row.id),
        });
        return null;
      }
      return stage(
        rows[0].days,
        `Transit for ${label(region)}`,
        rows[0].id,
        caveats,
      );
    });
    const transit =
      !event.regions.length || regionDays.some((days) => days === null)
        ? null
        : Math.max(...(regionDays as number[]));

    for (const [key, category] of [...categories].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const evidence: string[] = [event.id, snapshot.calendar.sourceId];
      const reasons: string[] = [];
      const leads = snapshot.leadTimes.filter(
        (row) => norm(row.category) === key,
      );
      const lead: LeadTime | null = leads.length === 1 ? leads[0] : null;
      if (leads.length !== 1)
        reasons.push(
          leads.length ? "conflicting_lead_times" : "missing_lead_times",
        );
      if (lead) evidence.push(lead.id);
      if (transit === null) reasons.push("transit_unknown");
      evidence.push(
        ...snapshot.transit
          .filter((row) =>
            event.regions.some((r) => norm(r) === norm(row.region)),
          )
          .map((row) => row.id),
      );
      const dates = backSchedule(event.sellFrom, {
        transit,
        finishing: lead
          ? stage(lead.finishingDays, `${category} finishing`, lead.id, caveats)
          : null,
        karigar: lead
          ? stage(
              lead.karigarDays,
              `${category} karigar work`,
              lead.id,
              caveats,
            )
          : null,
        dyeing: lead
          ? stage(lead.dyeingDays, `${category} dyeing`, lead.id, caveats)
          : null,
        fabric: lead
          ? stage(lead.fabricDays, `${category} fabric`, lead.id, caveats)
          : null,
      });
      const quantity = quantityFor(snapshot, event, category, evidence);
      if (quantity.reason) reasons.push(quantity.reason);
      const covered = quantity.toMake === 0;
      const milestones: Milestone[] = (
        Object.keys(MILESTONE_LABELS) as MilestoneKey[]
      ).map((milestoneKey) => {
        const date = dates[milestoneKey];
        return {
          key: milestoneKey,
          label: MILESTONE_LABELS[milestoneKey],
          date,
          daysFromToday: date === null ? null : daysBetween(today, date),
          status:
            covered && milestoneKey !== "sell_from"
              ? "covered"
              : milestoneStatus(date, today, buffer),
        };
      });
      const actionable = milestones.filter((row) => row.key !== "sell_from");
      let status = covered
        ? "covered"
        : worst(actionable.map((row) => row.status));
      if (!covered && event.sellFrom <= today) {
        status = "too_late";
        reasons.push("selling_window_started");
      }
      if (covered) reasons.push("stock_and_open_production_cover_target");
      // Open work due after the karigar-return date will miss the plan.
      const returnBy = dates.karigar_return;
      for (const job of snapshot.openProduction ?? []) {
        if (
          norm(job.category) === key &&
          returnBy &&
          job.due &&
          isCalendarDate(job.due) &&
          job.due > returnBy
        ) {
          reasons.push("open_production_due_after_return_date");
          caveats.push({
            code: "open_production_late_for_event",
            detail: `Open production is due ${job.due}, after the ${returnBy} return date for ${name}.`,
            evidence: [job.id, event.id],
          });
        }
      }
      const body = {
        eventId: event.id,
        eventName: name,
        category,
        sellFrom: event.sellFrom,
        sellTo: event.sellTo,
        status: status as FestivePlan["status"],
        milestones,
        quantity,
        reasons: [...new Set(reasons)].sort(),
        evidence: [...new Set(evidence)].sort(),
      };
      plans.push({
        fingerprint: hash(["festive", snapshot.businessId, event.id, key]),
        revision: hash(body),
        ...body,
        authorizedActions: [],
      });
    }
  }
  return {
    agent: "festive-planner",
    version: FESTIVE_PLANNER_VERSION,
    businessId: snapshot.businessId,
    timezone,
    today,
    plans,
    emphasis,
    excluded,
    caveats,
    notice: FESTIVE_NOTICE,
    authorizedActions: [],
  };
}
