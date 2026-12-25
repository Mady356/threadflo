/**
 * Festive & season planner: snapshot and output shapes.
 *
 * A snapshot is a local, already-read copy of merchant data. Calendar dates are
 * DATA: festival and wedding-season dates move every year (lunar calendars), so
 * the engine never carries a built-in calendar.
 */

export const FESTIVE_SNAPSHOT_SCHEMA = "festive-planner-snapshot-v1";
export const FESTIVE_PLANNER_VERSION = "festive-planner-v1";

/** Days for one stage. `null` means unknown (not recorded); 0 means the stage is verified as not needed. */
export type StageDays = number | null;

export type CalendarEvent = {
  id: string;
  name: string;
  /** Regions whose buyers this event's selling window is for. Courier transit is looked up per region. */
  regions: string[];
  /** First and last business date of the selling window (YYYY-MM-DD). */
  sellFrom: string;
  sellTo: string;
  /** Optional emphasis taken only from the calendar, e.g. Navratri day colours. */
  colours?: Array<{ colour: string; date?: string | null }>;
  categories?: string[];
};

export type LeadTime = {
  id: string;
  category: string;
  fabricDays: StageDays;
  dyeingDays: StageDays;
  karigarDays: StageDays;
  /** Finishing, quality check and photography. */
  finishingDays: StageDays;
};

export type Transit = { id: string; region: string; days: StageDays };

/** Recorded sales for one category in last year's comparable window. */
export type HistoryWindow = {
  id: string;
  eventId: string;
  category: string;
  from: string;
  to: string;
  /** Distinct business days in [from, to] with complete recorded sales. */
  recordedDays: number;
  unitsSold: number | null;
  sourceIds: string[];
};

export type StockRow = {
  id: string;
  category: string;
  sellable: number | null;
};
export type OpenProduction = {
  id: string;
  category: string;
  pending: number;
  due: string | null;
};

/** An explicit merchant statement, e.g. "+20% on last Diwali for sarees" or "make 40 lehengas". */
export type MerchantIntent = {
  id: string;
  eventId: string;
  category: string;
  changePct?: number | null;
  units?: number | null;
  statedBy: string;
  statedAt: string;
};

export type FestiveSnapshot = {
  schema: typeof FESTIVE_SNAPSHOT_SCHEMA;
  businessId: string;
  timezone?: string | null;
  /** Instant the snapshot was read. "Today" is its business date. */
  asOf: string;
  policy: {
    /** Merchant-reviewed minimum recorded days before history can size a quantity. `null` = not reviewed. */
    minHistoryDays: number | null;
    /** A milestone this many days away or fewer is "at risk". */
    atRiskBufferDays: number;
    /** Events starting further ahead than this are left out. */
    horizonDays: number;
  };
  calendar: {
    sourceId: string;
    reviewedAt: string | null;
    events: CalendarEvent[];
  };
  leadTimes: LeadTime[];
  transit: Transit[];
  history: HistoryWindow[];
  /** `null` = stock not supplied (unknown), never zero. */
  stock: StockRow[] | null;
  openProduction: OpenProduction[] | null;
  intents: MerchantIntent[];
};

export type MilestoneKey =
  | "fabric_order"
  | "dyeing_start"
  | "karigar_issue"
  | "karigar_return"
  | "ready"
  | "sell_from";
export type MilestoneStatus =
  "on_track" | "at_risk" | "too_late" | "unknown" | "covered";
export type Milestone = {
  key: MilestoneKey;
  label: string;
  date: string | null;
  daysFromToday: number | null;
  status: MilestoneStatus;
};

export type QuantityBasis = "merchant_units" | "merchant_change_on_history";
export type QuantityReason =
  | "no_merchant_intent"
  | "conflicting_intent"
  | "invalid_intent"
  | "insufficient_history"
  | "conflicting_history"
  | "min_history_not_reviewed";

export type QuantityProposal = {
  /** Plan quantity from the merchant's stated assumption. Never a forecast. */
  target: number | null;
  /** target − sellable stock − pending open production; null when either is unknown. */
  toMake: number | null;
  basis: QuantityBasis | null;
  reason: QuantityReason | null;
  assumptions: string[];
};

export type FestivePlan = {
  fingerprint: string;
  revision: string;
  eventId: string;
  eventName: string;
  category: string;
  sellFrom: string;
  sellTo: string;
  status: Exclude<MilestoneStatus, "covered"> | "covered";
  milestones: Milestone[];
  quantity: QuantityProposal;
  reasons: string[];
  evidence: string[];
  authorizedActions: [];
};

export type Emphasis = {
  eventId: string;
  eventName: string;
  colours: Array<{ colour: string; date: string | null }>;
  categories: string[];
  source: string;
};

export type Caveat = { code: string; detail: string; evidence: string[] };

export type FestivePlannerOutput = {
  agent: "festive-planner";
  version: typeof FESTIVE_PLANNER_VERSION;
  businessId: string;
  timezone: string;
  today: string;
  plans: FestivePlan[];
  emphasis: Emphasis[];
  excluded: Array<{
    eventId: string;
    reason:
      "window_ended" | "beyond_horizon" | "invalid_dates" | "duplicate_event";
  }>;
  caveats: Caveat[];
  notice: string;
  authorizedActions: [];
};
