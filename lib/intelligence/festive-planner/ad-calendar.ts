/**
 * Stock-aware ad calendar (INT-AGT-008 capability 17, build-for-review only).
 *
 * Combines the Festive Planner's selling windows with sellable stock and
 * production that is confidently ready, and proposes week by week which designs
 * the Advertising agent may promote around each festival. A design whose sellable
 * stock plus confident production-ready quantity is below the merchant's floor is
 * never proposed; the reason is given.
 *
 * The output is a handoff for the Advertising agent (INT-AGT-001) to consume as
 * product + objective input to its strategy step. It is not a campaign: it carries
 * no creative, budget, audience, spend or publication authority. Pure and
 * deterministic.
 *
 * Adapter contract (proposed):
 * - `festive.plans[]`: the Festive Planner output as is.
 * - `designs[].variants[]`: Threadflo variants (product passports) with their
 *   sellable quantity from `inventory_units` (`status = in_stock`, not reserved).
 *   Only variants verified as one-to-one with a Shopify variant are counted
 *   (INT-CORE-002); unverified ones are left out, never pooled.
 * - `production[]`: open Production jobs (`Job.outputs[].quantity − returned`,
 *   `Job.due`) for the design. `confidence` is "confirmed" only when the merchant
 *   or the Karigar Planner has the job on track; `atRiskJobIds` takes the Karigar
 *   Planner's `jobRisks[].jobId`.
 */
import {
  addCalendarDays,
  businessDateAt,
  businessTimezone,
  isCalendarDate,
} from "../../threadflo/business-calendar";
import {
  daysBetween,
  hash,
  label,
  norm,
  whole,
  uniqueSorted,
  type PlannerCaveat,
} from "../planner-shared";
import type { FestivePlan } from "./types";

export const AD_CALENDAR_SCHEMA = "ad-calendar-snapshot-v1";
export const AD_CALENDAR_VERSION = "ad-calendar-v1";
export const AD_HANDOFF_SCHEMA = "ad-calendar-handoff-v1";
export const AD_CALENDAR_NOTICE =
  "Proposal for the Advertising agent to consider. It is not a campaign: no creative, budget, audience, " +
  "spend or publication is authorised, and stock is a snapshot that sales will change.";

export type AdDesign = {
  designId: string;
  /** Threadflo product passport id the Advertising agent works from. */
  productId: string;
  name: string;
  category: string;
  variants: Array<{
    variantId: string;
    /** Verified one-to-one with a Shopify variant (INT-CORE-002). */
    verified: boolean;
    /** `null` = not supplied (unknown), never zero. */
    sellable: number | null;
  }>;
};

export type AdProduction = {
  id: string;
  designId: string;
  quantity: number;
  readyBy: string | null;
  confidence: "confirmed" | "tentative";
};

export type AdCalendarSnapshot = {
  schema: typeof AD_CALENDAR_SCHEMA;
  businessId: string;
  timezone?: string | null;
  asOf: string;
  policy: {
    /** Below this many units a design is never proposed. */
    minPromotableUnits: number;
    /** Start promoting this many weeks before the selling window opens. */
    leadWeeks: number;
    /** Stock older than this many days is stale and nothing is proposed. */
    maxStockAgeDays: number;
  };
  festive: {
    plans: Array<
      Pick<
        FestivePlan,
        | "fingerprint"
        | "eventId"
        | "eventName"
        | "category"
        | "sellFrom"
        | "sellTo"
      >
    >;
  };
  /** When stock was read. */
  stockAsOf: string | null;
  designs: AdDesign[];
  /** `null` = production not supplied; only stock counts. */
  production: AdProduction[] | null;
  /** Job ids the Karigar Planner flags overdue or at risk. */
  atRiskJobIds?: string[];
};

export type HoldReason =
  "below_floor" | "stock_unknown" | "no_verified_variant" | "source_stale";

export type AdWeekItem = {
  designId: string;
  productId: string;
  sellable: number | null;
  productionReady: number;
  units: number | null;
};

export type AdWeek = {
  fingerprint: string;
  eventId: string;
  eventName: string;
  category: string;
  from: string;
  to: string;
  phase: "before_window" | "in_window";
  mayPromote: AdWeekItem[];
  hold: Array<AdWeekItem & { reasons: HoldReason[]; detail: string }>;
};

export type AdHandoffItem = {
  fingerprint: string;
  revision: string;
  productId: string;
  designId: string;
  eventId: string;
  eventName: string;
  sellFrom: string;
  sellTo: string;
  promoteFrom: string;
  promoteTo: string;
  unitsAtStart: number;
  /** Plain objective text for the Advertising strategy step. */
  objective: string;
  evidence: string[];
  authorizedActions: [];
};

export type AdHandoff = {
  schema: typeof AD_HANDOFF_SCHEMA;
  consumer: "advertising";
  campaignAuthority: "none";
  spendAuthority: "none";
  items: AdHandoffItem[];
  notice: string;
  authorizedActions: [];
};

export type AdCalendarOutput = {
  agent: "ad-calendar";
  version: typeof AD_CALENDAR_VERSION;
  businessId: string;
  today: string;
  floor: number | null;
  weeks: AdWeek[];
  handoff: AdHandoff;
  caveats: PlannerCaveat[];
  notice: string;
  authorizedActions: [];
};

export function planAdCalendar(snapshot: AdCalendarSnapshot): AdCalendarOutput {
  const timezone = businessTimezone(snapshot.timezone);
  const today = businessDateAt(snapshot.asOf, timezone);
  const caveats: PlannerCaveat[] = [];
  const floor = whole(snapshot.policy?.minPromotableUnits)
    ? snapshot.policy.minPromotableUnits
    : null;
  if (floor === null)
    caveats.push({
      code: "floor_not_set",
      detail:
        "No valid promotable floor is configured, so nothing is proposed.",
      evidence: [],
    });
  const leadWeeks =
    whole(snapshot.policy?.leadWeeks) && snapshot.policy.leadWeeks <= 12
      ? snapshot.policy.leadWeeks
      : 2;
  const maxAge = whole(snapshot.policy?.maxStockAgeDays)
    ? snapshot.policy.maxStockAgeDays
    : 2;
  const stockDate = snapshot.stockAsOf
    ? businessDateAt(snapshot.stockAsOf, timezone)
    : null;
  const stale = stockDate === null || daysBetween(stockDate, today) > maxAge;
  if (stale)
    caveats.push({
      code: "source_stale",
      detail:
        stockDate === null
          ? "Stock read time is unknown; nothing is proposed."
          : `Stock was read on ${stockDate}, more than ${maxAge} days ago; nothing is proposed.`,
      evidence: [],
    });
  if (snapshot.production === null)
    caveats.push({
      code: "production_not_supplied",
      detail: "Production was not supplied; only sellable stock counts.",
      evidence: [],
    });
  const atRisk = new Set(snapshot.atRiskJobIds ?? []);
  const unverified = new Set<string>();

  const stockOf = (design: AdDesign) => {
    const verified = design.variants.filter((v) => v.verified === true);
    for (const v of design.variants)
      if (v.verified !== true)
        unverified.add(`${design.designId}:${v.variantId}`);
    if (!verified.length)
      return { sellable: null, reason: "no_verified_variant" as const };
    if (verified.some((v) => !whole(v.sellable)))
      return { sellable: null, reason: "stock_unknown" as const };
    return {
      sellable: verified.reduce((sum, v) => sum + (v.sellable as number), 0),
      reason: null,
    };
  };
  const readyBy = (designId: string, date: string) => {
    let ready = 0;
    const evidence: string[] = [];
    for (const job of snapshot.production ?? []) {
      if (job.designId !== designId || !whole(job.quantity)) continue;
      if (job.confidence !== "confirmed" || atRisk.has(job.id)) continue;
      if (!isCalendarDate(job.readyBy) || job.readyBy > date) continue;
      ready += job.quantity;
      evidence.push(job.id);
    }
    return { ready, evidence };
  };

  const weeks: AdWeek[] = [];
  const handoffItems: AdHandoffItem[] = [];
  const seenPlan = new Set<string>();
  const plans = [...snapshot.festive.plans].sort(
    (a, b) =>
      a.sellFrom.localeCompare(b.sellFrom) ||
      a.eventId.localeCompare(b.eventId) ||
      norm(a.category).localeCompare(norm(b.category)),
  );
  for (const plan of plans) {
    const planKey = `${plan.eventId}\u0000${norm(plan.category)}`;
    if (seenPlan.has(planKey)) continue;
    seenPlan.add(planKey);
    if (
      !isCalendarDate(plan.sellFrom) ||
      !isCalendarDate(plan.sellTo) ||
      plan.sellTo < today
    )
      continue;
    const designs = snapshot.designs
      .filter((d) => norm(d.category) === norm(plan.category))
      .sort((a, b) => a.designId.localeCompare(b.designId));
    const close = (
      design: AdDesign,
      run: { from: string; to: string; units: number; evidence: string[] },
    ): AdHandoffItem => {
      const body = {
        productId: design.productId,
        designId: design.designId,
        eventId: plan.eventId,
        eventName: label(plan.eventName),
        sellFrom: plan.sellFrom,
        sellTo: plan.sellTo,
        promoteFrom: run.from,
        promoteTo: run.to > plan.sellTo ? plan.sellTo : run.to,
        unitsAtStart: run.units,
        objective: `Festive selling window "${label(plan.eventName)}" (${plan.sellFrom} to ${plan.sellTo}) for "${label(design.name)}": ${run.units} units sellable or confidently production-ready from ${run.from}.`,
        evidence: uniqueSorted([plan.fingerprint, ...run.evidence]),
      };
      return {
        fingerprint: hash([
          "ad-handoff",
          snapshot.businessId,
          plan.eventId,
          design.designId,
          run.from,
        ]),
        revision: hash(body),
        ...body,
        authorizedActions: [],
      };
    };
    const leadStart = addCalendarDays(plan.sellFrom, -leadWeeks * 7);
    const start = leadStart > today ? leadStart : today;
    const runs = new Map<
      string,
      { from: string; to: string; units: number; evidence: string[] } | null
    >();
    const done = new Map<string, AdHandoffItem[]>();
    for (
      let from = start;
      from <= plan.sellTo;
      from = addCalendarDays(from, 7)
    ) {
      const to = addCalendarDays(from, 6);
      const week: AdWeek = {
        fingerprint: hash([
          "ad-week",
          snapshot.businessId,
          plan.eventId,
          norm(plan.category),
          from,
        ]),
        eventId: plan.eventId,
        eventName: label(plan.eventName),
        category: label(plan.category, 40),
        from,
        to,
        phase:
          from < plan.sellFrom && to < plan.sellFrom
            ? "before_window"
            : "in_window",
        mayPromote: [],
        hold: [],
      };
      for (const design of designs) {
        const { sellable, reason } = stockOf(design);
        const production = readyBy(design.designId, from);
        const item: AdWeekItem = {
          designId: design.designId,
          productId: design.productId,
          sellable,
          productionReady: production.ready,
          units: sellable === null ? null : sellable + production.ready,
        };
        const reasons: HoldReason[] = [];
        let detail = "";
        if (stale) {
          reasons.push("source_stale");
          detail = "Stock is stale; refresh before proposing.";
        } else if (reason) {
          reasons.push(reason);
          detail =
            reason === "stock_unknown"
              ? "Sellable stock is not known for every verified variant."
              : "No variant is verified one-to-one; unverified variants are not pooled.";
        } else if (floor === null || item.units! < floor) {
          reasons.push("below_floor");
          detail = `${sellable} sellable + ${production.ready} confidently production-ready = ${item.units}, below the floor of ${floor ?? "?"}.`;
        }
        const run = runs.get(design.designId) ?? null;
        if (reasons.length) {
          week.hold.push({ ...item, reasons, detail });
          if (run) {
            done.set(design.designId, [
              ...(done.get(design.designId) ?? []),
              close(design, run),
            ]);
            runs.set(design.designId, null);
          }
          continue;
        }
        week.mayPromote.push(item);
        if (run) run.to = to;
        else
          runs.set(design.designId, {
            from,
            to,
            units: item.units!,
            evidence: [
              ...design.variants
                .filter((v) => v.verified)
                .map((v) => v.variantId),
              ...production.evidence,
            ],
          });
      }
      week.mayPromote.sort(
        (a, b) =>
          (b.units ?? 0) - (a.units ?? 0) ||
          a.designId.localeCompare(b.designId),
      );
      weeks.push(week);
    }
    for (const design of designs) {
      const run = runs.get(design.designId);
      if (run)
        done.set(design.designId, [
          ...(done.get(design.designId) ?? []),
          close(design, run),
        ]);
      handoffItems.push(...(done.get(design.designId) ?? []));
    }
  }
  for (const key of [...unverified].sort())
    caveats.push({
      code: "unverified_variant_excluded",
      detail:
        "A variant not verified one-to-one is left out of stock (INT-CORE-002).",
      evidence: [key],
    });

  return {
    agent: "ad-calendar",
    version: AD_CALENDAR_VERSION,
    businessId: snapshot.businessId,
    today,
    floor,
    weeks,
    handoff: {
      schema: AD_HANDOFF_SCHEMA,
      consumer: "advertising",
      campaignAuthority: "none",
      spendAuthority: "none",
      items: handoffItems,
      notice: AD_CALENDAR_NOTICE,
      authorizedActions: [],
    },
    caveats,
    notice: AD_CALENDAR_NOTICE,
    authorizedActions: [],
  };
}
