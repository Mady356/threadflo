/**
 * Karigar khata (INT-AGT-008 capability, build-for-review only).
 *
 * A running account per karigar (job worker), built from a plain list of dated
 * entries: advances, material given and come back, pieces received, payments,
 * deductions and adjustments. It works from that list alone. Threadflo job
 * records, consumption per piece and material rates are optional and only add
 * detail.
 *
 * It proposes a statement for the owner to read out or print. It never pays,
 * records, deducts or messages. Rules it holds to:
 *  - Material follows DEC-019: what did not come back is Given − Came back. When
 *    consumption per piece is supplied, the pieces received explain part of it.
 *  - Earnings count accepted pieces at the rate recorded for that job. A job with
 *    no rate is listed and never priced by guess.
 *  - Pieces in rework are not payable until accepted, unless `policy.payRework`.
 *  - Only deductions already entered appear. A material balance is a quantity to
 *    discuss; it is valued only when a rate is given AND the policy allows it, and
 *    even then it is never deducted.
 *  - Money is integer paise. Quantities are integer thousandths. No locale maths.
 *
 * Tone: a khata is a shared record between the shop and the karigar. Wording is
 * factual. Accounts are listed alphabetically by karigar id, never ranked.
 * Entry notes are never read. A deduction or adjustment reason is echoed only as
 * a short quoted line, because the statement needs it.
 *
 * Adapter contract (proposed, no adapter built): see
 * docs/agents/production-capabilities.md, "Karigar khata".
 */
import {
  businessDateAt,
  businessTimezone,
  isCalendarDate,
} from "../../threadflo/business-calendar";
import {
  amount,
  daysBetween,
  fromMilli,
  hash,
  label,
  norm,
  toMilli,
  uniqueSorted,
  whole,
  type PlannerCaveat,
} from "../planner-shared";

export const KARIGAR_KHATA_SCHEMA = "karigar-khata-snapshot-v1";
export const KARIGAR_KHATA_VERSION = "karigar-khata-v1";
export const KARIGAR_KHATA_NOTICE =
  "Proposed statement only. Nothing is paid, deducted or recorded, and no production record is changed. " +
  "Accounts are listed alphabetically and are not a judgement of any person.";
export const STAFF_SLOT = "[Staff to confirm]";

export type KhataEntryKind =
  | "advance_paid"
  | "material_given"
  | "material_came_back"
  | "pieces_received"
  | "payment_made"
  | "deduction"
  | "adjustment";

/** One dated line of the khata. Fields beyond the first four depend on `kind`. */
export type KhataEntry = {
  id: string;
  /** Business date, YYYY-MM-DD. */
  date: string;
  karigarId: string;
  kind: KhataEntryKind;
  /**
   * Paise. Advance, payment and deduction: whole and above zero. Adjustment:
   * signed, positive in the karigar's favour.
   */
  amountMinor?: number | null;
  /** Material entries. */
  item?: string;
  quantity?: number | null;
  unit?: string;
  /** Pieces received. */
  jobId?: string;
  designId?: string;
  /** Paise per accepted piece, as recorded for this job. `null` = not recorded. */
  pieceRateMinor?: number | null;
  accepted?: number;
  rework?: number;
  rejected?: number;
  /** True when these pieces were earlier counted as "in rework" on the same job. */
  fromRework?: boolean;
  /** Deduction and adjustment: required. */
  reason?: string;
  /** Never read. */
  notes?: string;
};

/** Optional projection of a Threadflo Production job. */
export type KhataJobRecord = {
  id: string;
  karigarId: string;
  designId?: string | null;
  status?: "draft" | "active" | "completed" | "discarded" | null;
  /** Paise per piece. `null` = no rate recorded. */
  pieceRateMinor: number | null;
  rateStatus?: "to_agree" | "agreed" | null;
  rateBasis?: "accepted" | "fixed" | null;
};

export type KhataConsumption = {
  designId: string;
  item: string;
  perPiece: number | null;
  unit: string;
};

export type KhataMaterialRate = {
  item: string;
  unit: string;
  /** Paise per one unit. */
  rateMinor: number | null;
};

export type KarigarKhataSnapshot = {
  schema: typeof KARIGAR_KHATA_SCHEMA;
  businessId: string;
  timezone?: string | null;
  asOf: string;
  policy: {
    /** Are pieces in rework payable before they are accepted? Must be stated. */
    payRework: boolean | null;
    /** May a material balance be shown as money? Needs a rate as well. Never deducted. */
    valueMaterialToDiscuss?: boolean | null;
    /** Add one Hindi summary line to each statement. */
    hindiLine?: boolean | null;
  };
  /** Display names. Optional: without it the karigar id is shown. */
  karigars?: Array<{ id: string; name?: string }> | null;
  entries: KhataEntry[];
  /** Optional Threadflo job records. */
  jobs?: KhataJobRecord[] | null;
  /** Optional consumption per piece. A design with no rows at all is "unknown". */
  consumption?: KhataConsumption[] | null;
  /** Optional material rates, used only when the policy allows valuing. */
  materialRates?: KhataMaterialRate[] | null;
};

export type KhataMaterialBalance = {
  item: string;
  /** `null` when the item was entered in more than one unit. */
  unit: string | null;
  status: "with_consumption" | "given_less_came_back" | "abstained";
  given: number | null;
  cameBack: number | null;
  /** Given − Came back (DEC-019). */
  notCameBack: number | null;
  /** Consumption per piece × pieces received. `null` = consumption unknown. */
  usedByReceivedPieces: number | null;
  /** Given − Came back − used by received pieces, or Given − Came back when consumption is unknown. */
  withKarigar: number | null;
  /**
   * Set only when consumption is known, job records show no open work and a
   * balance is left. A quantity for the owner to discuss; never a deduction.
   */
  toDiscuss: { quantity: number; valueMinor: number | null } | null;
  reasons: string[];
  display: string;
  evidence: string[];
};

export type KhataJobLine = {
  jobId: string;
  designIds: string[];
  accepted: number;
  inRework: number;
  rejected: number;
  status: "priced" | "no_rate" | "abstained";
  pieceRateMinor: number | null;
  rateSource: "entry" | "job_record" | null;
  payablePieces: number;
  earningsMinor: number | null;
  firstReceivedOn: string;
  reasons: string[];
  evidence: string[];
};

export type KhataSettlementLine = {
  kind:
    "earnings" | "advance_paid" | "payment_made" | "deduction" | "adjustment";
  date: string | null;
  label: string;
  /** Signed paise: positive adds to what is payable to the karigar. */
  amountMinor: number;
  evidence: string[];
};

export type KarigarAccount = {
  fingerprint: string;
  revision: string;
  karigarId: string;
  name: string;
  jobs: KhataJobLine[];
  /** Jobs with pieces received and no usable rate. Listed, never priced. */
  jobsWithoutRate: string[];
  piecesInRework: number;
  reworkPayable: boolean;
  totals: {
    earningsMinor: number;
    advancesPaidMinor: number;
    paymentsMinor: number;
    deductionsMinor: number;
    adjustmentsMinor: number;
  };
  settlement: {
    status:
      "payable_to_karigar" | "advance_outstanding" | "settled" | "not_proposed";
    /** `null` when any line is unknown. Unknown is never zero. */
    proposedMinor: number | null;
    /** Sum of the lines shown. Not a settlement when status is `not_proposed`. */
    knownLinesNetMinor: number;
    lines: KhataSettlementLine[];
    reasons: string[];
  };
  /** Advance not yet covered by earnings. `null` when the settlement is not proposed. */
  advanceOutstandingMinor: number | null;
  /** Paid beyond earnings and advances. `null` when the settlement is not proposed. */
  paidAheadMinor: number | null;
  oldestUnsettledJob: {
    jobId: string;
    firstReceivedOn: string;
    days: number;
    reason: "earnings_not_covered" | "no_rate";
  } | null;
  materials: KhataMaterialBalance[];
  statement: { english: string[]; hindi: string | null };
  reasons: string[];
  evidence: string[];
  authorizedActions: [];
};

/** What the Karigar Planner reads. A fact beside assignments; never used to rank. */
export type KhataSummary = {
  source: string;
  today: string;
  byKarigar: Record<
    string,
    { advanceOutstandingMinor: number | null; settlementProposed: boolean }
  >;
};

export type KarigarKhataOutput = {
  agent: "karigar-khata";
  version: typeof KARIGAR_KHATA_VERSION;
  businessId: string;
  today: string;
  accounts: KarigarAccount[];
  summary: KhataSummary;
  caveats: PlannerCaveat[];
  notice: string;
  authorizedActions: [];
};

/** Units this capability recognises. Nothing is ever converted between them. */
const UNIT_ALIASES: Record<string, string> = {
  m: "m",
  mtr: "m",
  mtrs: "m",
  meter: "m",
  meters: "m",
  metre: "m",
  metres: "m",
  cm: "cm",
  kg: "kg",
  kgs: "kg",
  g: "g",
  gm: "g",
  gms: "g",
  gram: "g",
  grams: "g",
  pc: "pcs",
  pcs: "pcs",
  piece: "pcs",
  pieces: "pcs",
  cone: "cone",
  cones: "cone",
  roll: "roll",
  rolls: "roll",
  than: "than",
  thaan: "than",
  dozen: "dozen",
  packet: "packet",
  packets: "packet",
};
const unitOf = (value: unknown): string | null => {
  const key = norm(value).replace(/\.$/, "");
  return Object.hasOwn(UNIT_ALIASES, key) ? UNIT_ALIASES[key] : null;
};

/** ₹ with Indian digit grouping, built by hand so no locale is involved. */
export function formatInr(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const paise = String(abs % 100).padStart(2, "0");
  let rupees = String(Math.trunc(abs / 100));
  let grouped = rupees.slice(-3);
  rupees = rupees.slice(0, -3);
  while (rupees.length > 0) {
    grouped = rupees.slice(-2) + "," + grouped;
    rupees = rupees.slice(0, -2);
  }
  return `${sign}₹${grouped}.${paise}`;
}

const positivePaise = (value: unknown): value is number =>
  whole(value) && value > 0;
const quote = (value: unknown) => `"${label(value, 60).replaceAll('"', "'")}"`;

/** Reason codes as words, for the statement that is read out. */
const plain = (codes: string[]) =>
  codes
    .map((code) =>
      code === "source_conflict"
        ? "entries do not agree"
        : code.replaceAll("_", " "),
    )
    .join("; ");

type ItemAcc = {
  item: string;
  units: Set<string>;
  given: number;
  cameBack: number;
  reasons: Set<string>;
  evidence: Set<string>;
};
type JobAcc = {
  jobId: string;
  designs: Set<string>;
  designUnknown: boolean;
  accepted: number;
  inRework: number;
  rejected: number;
  /** Pieces counted once on first receipt, by design, for consumption. */
  received: Map<string, number>;
  rates: Set<number>;
  rateUnrecorded: boolean;
  firstReceivedOn: string;
  reasons: Set<string>;
  evidence: Set<string>;
};
type KarigarAcc = {
  karigarId: string;
  items: Map<string, ItemAcc>;
  jobs: Map<string, JobAcc>;
  lines: KhataSettlementLine[];
  moneyReasons: Set<string>;
  materialReasons: Set<string>;
  /** A pieces entry was left out, so pieces received may be under-counted. */
  piecesUncertain: boolean;
  evidence: Set<string>;
};

export function buildKarigarKhata(
  snapshot: KarigarKhataSnapshot,
): KarigarKhataOutput {
  const timezone = businessTimezone(snapshot.timezone);
  const today = businessDateAt(snapshot.asOf, timezone);
  const caveats: PlannerCaveat[] = [];
  const caveat = (code: string, detail: string, evidence: string[] = []) =>
    caveats.push({ code, detail, evidence });

  const payRework = snapshot.policy?.payRework === true;
  if (typeof snapshot.policy?.payRework !== "boolean")
    caveat(
      "rework_policy_not_stated",
      "The policy does not say whether pieces in rework are payable. They are treated as not payable until accepted.",
    );
  const mayValue = snapshot.policy?.valueMaterialToDiscuss === true;
  const hindi = snapshot.policy?.hindiLine === true;

  const entries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
  if (entries.length === 0)
    caveat("source_missing", "No khata entries were supplied.");

  const names = new Map<string, string>();
  for (const k of snapshot.karigars ?? []) {
    const id = label(k?.id, 60);
    if (id) names.set(id, label(k?.name, 60) || id);
  }

  // Optional Threadflo job records.
  const jobRecords = new Map<string, KhataJobRecord>();
  const jobsSupplied = Array.isArray(snapshot.jobs);
  for (const job of snapshot.jobs ?? []) {
    const id = label(job?.id, 60);
    if (!id) continue;
    if (jobRecords.has(id)) {
      caveat(
        "duplicate_job_record",
        "A job record is listed twice; the second is ignored.",
        [id],
      );
      continue;
    }
    jobRecords.set(id, job);
  }

  // Optional consumption per piece, keyed by design then item.
  const consumptionSupplied = Array.isArray(snapshot.consumption);
  const consumption = new Map<
    string,
    Map<string, { perPieceMilli: number | null; unit: string | null }>
  >();
  for (const row of snapshot.consumption ?? []) {
    const design = norm(row?.designId);
    const item = norm(row?.item);
    if (!design || !item) continue;
    const forDesign = consumption.get(design) ?? new Map();
    consumption.set(design, forDesign);
    if (forDesign.has(item)) {
      caveat(
        "source_conflict",
        "Consumption per piece is listed twice for one design and item; it is treated as unknown.",
        [`${design}/${item}`],
      );
      forDesign.set(item, { perPieceMilli: null, unit: null });
      continue;
    }
    forDesign.set(item, {
      perPieceMilli:
        amount(row.perPiece) && row.perPiece > 0 ? toMilli(row.perPiece) : null,
      unit: unitOf(row.unit),
    });
  }

  const materialRates = new Map<string, number | null>();
  for (const row of snapshot.materialRates ?? []) {
    const unit = unitOf(row?.unit);
    const item = norm(row?.item);
    if (!item || !unit) continue;
    const key = `${item}::${unit}`;
    // Two rates for one item and unit: neither is used.
    materialRates.set(
      key,
      materialRates.has(key) || !positivePaise(row.rateMinor)
        ? null
        : row.rateMinor,
    );
  }

  const accounts = new Map<string, KarigarAcc>();
  const accountFor = (karigarId: string): KarigarAcc => {
    const found = accounts.get(karigarId);
    if (found) return found;
    const made: KarigarAcc = {
      karigarId,
      items: new Map(),
      jobs: new Map(),
      lines: [],
      moneyReasons: new Set(),
      materialReasons: new Set(),
      piecesUncertain: false,
      evidence: new Set(),
    };
    accounts.set(karigarId, made);
    return made;
  };

  const seen = new Set<string>();
  const ordered = entries
    .map((entry, index) => ({ entry, index }))
    .sort(
      (a, b) =>
        String(a.entry?.date ?? "").localeCompare(
          String(b.entry?.date ?? ""),
        ) || a.index - b.index,
    );

  for (const { entry, index } of ordered) {
    const id = label(entry?.id, 60) || `row-${index + 1}`;
    const karigarId = label(entry?.karigarId, 60);
    if (!karigarId) {
      caveat(
        "karigar_not_stated",
        "An entry names no karigar and is left out of every account.",
        [id],
      );
      continue;
    }
    const acc = accountFor(karigarId);
    const isMaterial =
      entry.kind === "material_given" || entry.kind === "material_came_back";
    /** Leave an entry out and mark what can no longer be stated. */
    const leaveOut = (code: string, detail: string) => {
      caveat(code, detail, [id]);
      const itemKey = norm(entry.item);
      if (isMaterial && itemKey && acc.items.has(itemKey))
        acc.items.get(itemKey)!.reasons.add(code);
      else if (isMaterial) acc.materialReasons.add(code);
      else {
        acc.moneyReasons.add(code);
        if (
          entry.kind !== "advance_paid" &&
          entry.kind !== "payment_made" &&
          entry.kind !== "deduction" &&
          entry.kind !== "adjustment"
        )
          acc.piecesUncertain = true;
      }
    };
    if (seen.has(id)) {
      caveat(
        "duplicate_entry",
        "An entry id is listed twice; the second row is ignored.",
        [id],
      );
      continue;
    }
    seen.add(id);
    if (!isCalendarDate(entry.date)) {
      leaveOut(
        "entry_date_not_valid",
        "An entry has no valid date (YYYY-MM-DD) and is left out.",
      );
      continue;
    }
    if (entry.date > today) {
      leaveOut(
        "entry_dated_after_today",
        "An entry is dated after today and is left out.",
      );
      continue;
    }

    if (isMaterial) {
      const itemKey = norm(entry.item);
      if (!itemKey) {
        leaveOut(
          "material_item_not_stated",
          "A material entry names no item and is left out.",
        );
        continue;
      }
      const item =
        acc.items.get(itemKey) ??
        ({
          item: label(entry.item, 60),
          units: new Set(),
          given: 0,
          cameBack: 0,
          reasons: new Set(),
          evidence: new Set(),
        } satisfies ItemAcc);
      acc.items.set(itemKey, item);
      item.evidence.add(id);
      const unit = unitOf(entry.unit);
      if (!unit) {
        item.reasons.add("unknown_unit");
        caveat(
          "unknown_unit",
          "A material entry has a unit this capability does not recognise; the item's balance is not stated.",
          [id],
        );
        continue;
      }
      if (!amount(entry.quantity) || entry.quantity <= 0) {
        item.reasons.add("quantity_not_valid");
        caveat(
          "quantity_not_valid",
          "A material entry has no valid quantity; the item's balance is not stated.",
          [id],
        );
        continue;
      }
      item.units.add(unit);
      if (item.units.size > 1) {
        if (!item.reasons.has("unit_mismatch"))
          caveat(
            "unit_mismatch",
            "One item is entered in more than one unit. Units are never converted, so its balance is not stated.",
            [id],
          );
        item.reasons.add("unit_mismatch");
        continue;
      }
      const milli = toMilli(entry.quantity);
      if (entry.kind === "material_given") item.given += milli;
      else {
        item.cameBack += milli;
        if (
          item.cameBack > item.given &&
          !item.reasons.has("source_conflict")
        ) {
          item.reasons.add("source_conflict");
          caveat(
            "source_conflict",
            "In date order, more of an item came back than had been given by that date. Entries may be out of order or one may be absent; the item's balance is not stated.",
            [id],
          );
        }
      }
      continue;
    }

    if (entry.kind === "pieces_received") {
      const jobId = label(entry.jobId, 60);
      if (!jobId) {
        leaveOut(
          "job_not_stated",
          "A pieces-received entry names no job and is left out.",
        );
        continue;
      }
      const counts = [
        entry.accepted ?? 0,
        entry.rework ?? 0,
        entry.rejected ?? 0,
      ];
      if (!counts.every(whole) || counts[0] + counts[1] + counts[2] === 0) {
        leaveOut(
          "piece_counts_not_valid",
          "A pieces-received entry has counts that are not whole pieces, or none at all; it is left out.",
        );
        continue;
      }
      const [accepted, rework, rejected] = counts as number[];
      if (
        entry.quantity !== undefined &&
        entry.quantity !== null &&
        entry.quantity !== accepted + rework + rejected
      ) {
        leaveOut(
          "source_conflict",
          "A pieces-received entry's quantity is not accepted + rework + rejected; it is left out.",
        );
        continue;
      }
      const job =
        acc.jobs.get(jobId) ??
        ({
          jobId,
          designs: new Set(),
          designUnknown: false,
          accepted: 0,
          inRework: 0,
          rejected: 0,
          received: new Map(),
          rates: new Set(),
          rateUnrecorded: false,
          firstReceivedOn: entry.date,
          reasons: new Set(),
          evidence: new Set(),
        } satisfies JobAcc);
      acc.jobs.set(jobId, job);
      job.evidence.add(id);
      const record = jobRecords.get(jobId);
      const design = norm(entry.designId) || norm(record?.designId);
      if (design) job.designs.add(design);
      else job.designUnknown = true;
      if (entry.pieceRateMinor === undefined || entry.pieceRateMinor === null)
        job.rateUnrecorded = true;
      else if (positivePaise(entry.pieceRateMinor))
        job.rates.add(entry.pieceRateMinor);
      else {
        job.reasons.add("rate_not_in_whole_paise");
        caveat(
          "rate_not_in_whole_paise",
          "A piece rate is not a whole number of paise above zero; the job is not priced.",
          [id],
        );
      }
      const total = accepted + rework + rejected;
      if (entry.fromRework === true) {
        // These pieces were already counted once; they leave the rework pile.
        if (total > job.inRework) {
          job.reasons.add("source_conflict");
          acc.piecesUncertain = true;
          caveat(
            "source_conflict",
            "In date order, more pieces came out of rework than had gone into it. Entries may be out of order; the job is not priced.",
            [id],
          );
          continue;
        }
        job.inRework -= total - rework;
      } else {
        job.inRework += rework;
        if (design)
          job.received.set(design, (job.received.get(design) ?? 0) + total);
      }
      job.accepted += accepted;
      job.rejected += rejected;
      continue;
    }

    if (
      entry.kind === "advance_paid" ||
      entry.kind === "payment_made" ||
      entry.kind === "deduction"
    ) {
      if (!positivePaise(entry.amountMinor)) {
        leaveOut(
          "amount_not_in_whole_paise",
          "A money entry is not a whole number of paise above zero; it is left out.",
        );
        continue;
      }
      if (entry.kind === "deduction" && !label(entry.reason)) {
        leaveOut(
          "deduction_reason_not_stated",
          "A deduction has no stated reason; it is listed for review and not applied.",
        );
        continue;
      }
      acc.lines.push({
        kind: entry.kind,
        date: entry.date,
        label:
          entry.kind === "advance_paid"
            ? `Advance paid ${entry.date}`
            : entry.kind === "payment_made"
              ? `Payment made ${entry.date}`
              : `Deduction entered ${entry.date}, reason as entered: ${quote(entry.reason)}`,
        amountMinor: -entry.amountMinor,
        evidence: [id],
      });
      continue;
    }

    if (entry.kind === "adjustment") {
      if (!Number.isSafeInteger(entry.amountMinor) || entry.amountMinor === 0) {
        leaveOut(
          "amount_not_in_whole_paise",
          "An adjustment is not a whole, non-zero number of paise; it is left out.",
        );
        continue;
      }
      if (!label(entry.reason)) {
        leaveOut(
          "adjustment_reason_not_stated",
          "An adjustment has no stated reason; it is listed for review and not applied.",
        );
        continue;
      }
      acc.lines.push({
        kind: "adjustment",
        date: entry.date,
        label: `Adjustment entered ${entry.date}, reason as entered: ${quote(entry.reason)}`,
        amountMinor: entry.amountMinor as number,
        evidence: [id],
      });
      continue;
    }

    leaveOut(
      "entry_kind_unknown",
      "An entry has a kind this capability does not know; it is left out.",
    );
  }

  const built: KarigarAccount[] = [...accounts.values()]
    .sort((a, b) => a.karigarId.localeCompare(b.karigarId))
    .map((acc) => {
      const name = names.get(acc.karigarId) ?? acc.karigarId;

      // Jobs: price accepted pieces at the rate recorded for that job.
      const jobs: KhataJobLine[] = [...acc.jobs.values()]
        .sort(
          (a, b) =>
            a.firstReceivedOn.localeCompare(b.firstReceivedOn) ||
            a.jobId.localeCompare(b.jobId),
        )
        .map((job) => {
          const reasons = new Set(job.reasons);
          const record = jobRecords.get(job.jobId);
          let rate: number | null = null;
          let rateSource: KhataJobLine["rateSource"] = null;
          if (record && label(record.karigarId, 60) !== acc.karigarId)
            reasons.add("job_record_names_another_karigar");
          if (record?.rateBasis === "fixed")
            reasons.add("fixed_rate_job_not_priced_per_piece");
          const recordRate =
            record &&
            positivePaise(record.pieceRateMinor) &&
            record.rateStatus !== "to_agree"
              ? record.pieceRateMinor
              : null;
          if (record?.rateStatus === "to_agree")
            reasons.add("rate_not_yet_agreed");
          const rates = new Set(job.rates);
          if (recordRate !== null) rates.add(recordRate);
          if (rates.size > 1) reasons.add("rate_conflict");
          else if (rates.size === 1) {
            rate = [...rates][0];
            rateSource = job.rates.size === 1 ? "entry" : "job_record";
          }
          const payablePieces = job.accepted + (payRework ? job.inRework : 0);
          const blocked = [...reasons].some((r) => r !== "rate_not_yet_agreed");
          const status: KhataJobLine["status"] = blocked
            ? "abstained"
            : rate === null || reasons.has("rate_not_yet_agreed")
              ? "no_rate"
              : "priced";
          if (status === "no_rate") reasons.add("no_rate_recorded");
          return {
            jobId: job.jobId,
            designIds: uniqueSorted(job.designs),
            accepted: job.accepted,
            inRework: job.inRework,
            rejected: job.rejected,
            status,
            pieceRateMinor: status === "priced" ? rate : null,
            rateSource: status === "priced" ? rateSource : null,
            payablePieces,
            earningsMinor: status === "priced" ? payablePieces * rate! : null,
            firstReceivedOn: job.firstReceivedOn,
            reasons: uniqueSorted(reasons),
            evidence: uniqueSorted(job.evidence),
          };
        });

      const moneyReasons = new Set(acc.moneyReasons);
      for (const job of jobs) {
        if (job.status === "priced") continue;
        // An unpriced job with nothing payable yet does not hold up the settlement.
        if (job.status === "no_rate" && job.payablePieces === 0) continue;
        moneyReasons.add(
          job.status === "no_rate" ? "job_without_rate" : "job_not_priced",
        );
      }
      const earningLines: KhataSettlementLine[] = jobs
        .filter((j) => j.status === "priced" && j.earningsMinor! > 0)
        .map((j) => ({
          kind: "earnings" as const,
          date: j.firstReceivedOn,
          label:
            `Job ${j.jobId}: ${j.payablePieces} ${payRework && j.inRework > 0 ? "accepted or in rework" : "accepted"} ` +
            `× ${formatInr(j.pieceRateMinor!)}`,
          amountMinor: j.earningsMinor!,
          evidence: j.evidence,
        }));
      const lines = [...earningLines, ...acc.lines];
      const sumOf = (kind: KhataSettlementLine["kind"]) =>
        lines
          .filter((l) => l.kind === kind)
          .reduce((sum, l) => sum + l.amountMinor, 0);
      const totals = {
        earningsMinor: sumOf("earnings"),
        advancesPaidMinor: 0 - sumOf("advance_paid"),
        paymentsMinor: 0 - sumOf("payment_made"),
        deductionsMinor: 0 - sumOf("deduction"),
        adjustmentsMinor: sumOf("adjustment"),
      };
      const net = lines.reduce((sum, l) => sum + l.amountMinor, 0);
      const proposed = moneyReasons.size === 0;
      const advanceOutstanding = !proposed
        ? null
        : net < 0
          ? Math.min(totals.advancesPaidMinor, -net)
          : 0;
      const paidAhead = !proposed
        ? null
        : net < 0
          ? -net - advanceOutstanding!
          : 0;
      const settlementStatus: KarigarAccount["settlement"]["status"] = !proposed
        ? "not_proposed"
        : net > 0
          ? "payable_to_karigar"
          : net < 0
            ? "advance_outstanding"
            : "settled";

      // Ageing. Entries do not say which job a payment was for, so money paid is
      // set against jobs oldest first (this agent's choice). Adjustments in the
      // karigar's favour are not tied to a job and are left out of ageing.
      let pool = Math.max(
        0,
        totals.advancesPaidMinor +
          totals.paymentsMinor +
          totals.deductionsMinor -
          acc.lines
            .filter((l) => l.kind === "adjustment" && l.amountMinor < 0)
            .reduce((sum, l) => sum + l.amountMinor, 0),
      );
      let oldest: KarigarAccount["oldestUnsettledJob"] = null;
      for (const job of jobs) {
        let reason: "earnings_not_covered" | "no_rate" | null = null;
        if (job.status === "priced") {
          if (job.earningsMinor! <= pool) pool -= job.earningsMinor!;
          else reason = "earnings_not_covered";
        } else if (job.status === "no_rate" && job.payablePieces > 0)
          reason = "no_rate";
        if (reason) {
          oldest = {
            jobId: job.jobId,
            firstReceivedOn: job.firstReceivedOn,
            days: daysBetween(job.firstReceivedOn, today),
            reason,
          };
          break;
        }
      }

      // Material, per item.
      const received = new Map<string, number>();
      let designUnknown = false;
      for (const job of acc.jobs.values()) {
        if (job.designUnknown) designUnknown = true;
        for (const [design, pieces] of job.received)
          received.set(design, (received.get(design) ?? 0) + pieces);
      }
      const noOpenWork =
        jobsSupplied &&
        acc.jobs.size > 0 &&
        [...acc.jobs.values()].every(
          (job) =>
            jobRecords.get(job.jobId)?.status === "completed" &&
            job.inRework === 0,
        ) &&
        ![...jobRecords.values()].some(
          (record) =>
            label(record.karigarId, 60) === acc.karigarId &&
            record.status !== "completed" &&
            record.status !== "discarded",
        );
      const materials: KhataMaterialBalance[] = [...acc.items.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([itemKey, item]) => {
          const reasons = new Set(item.reasons);
          for (const reason of acc.materialReasons) reasons.add(reason);
          const evidence = uniqueSorted(item.evidence);
          const unit = item.units.size === 1 ? [...item.units][0] : null;
          if (reasons.size > 0)
            return {
              item: item.item,
              unit,
              status: "abstained" as const,
              given: null,
              cameBack: null,
              notCameBack: null,
              usedByReceivedPieces: null,
              withKarigar: null,
              toDiscuss: null,
              reasons: uniqueSorted(reasons),
              display: `${item.item}: balance not stated (${plain(uniqueSorted(reasons))}). ${STAFF_SLOT}`,
              evidence,
            };
          const notCameBack = item.given - item.cameBack;
          // Consumption by received pieces, when it can be established.
          let used: number | null = null;
          if (!consumptionSupplied) reasons.add("consumption_unknown");
          else if (acc.piecesUncertain) reasons.add("pieces_entry_left_out");
          else if (designUnknown) reasons.add("design_not_stated");
          else {
            used = 0;
            for (const [design, pieces] of received) {
              const rows = consumption.get(design);
              if (!rows) {
                reasons.add("consumption_unknown_for_a_design");
                used = null;
                break;
              }
              const row = rows.get(itemKey);
              if (!row) continue;
              if (row.perPieceMilli === null || row.unit === null) {
                reasons.add("consumption_not_valid");
                used = null;
                break;
              }
              if (row.unit !== unit) {
                reasons.add("unit_mismatch");
                used = null;
                break;
              }
              used += row.perPieceMilli * pieces;
            }
          }
          if (used !== null && used > notCameBack) {
            reasons.add("source_conflict");
            return {
              item: item.item,
              unit,
              status: "abstained" as const,
              given: fromMilli(item.given),
              cameBack: fromMilli(item.cameBack),
              notCameBack: fromMilli(notCameBack),
              usedByReceivedPieces: fromMilli(used),
              withKarigar: null,
              toDiscuss: null,
              reasons: uniqueSorted(reasons),
              display:
                `${item.item}: given ${fromMilli(item.given)} ${unit}, came back ${fromMilli(item.cameBack)} ${unit}. ` +
                `Pieces received would use ${fromMilli(used)} ${unit}, which is more than was given and not returned. ` +
                `A material entry may be absent; balance not stated. ${STAFF_SLOT}`,
              evidence,
            };
          }
          const withKarigar = used === null ? notCameBack : notCameBack - used;
          let toDiscuss: KhataMaterialBalance["toDiscuss"] = null;
          if (used !== null && noOpenWork && withKarigar > 0) {
            const rate = materialRates.get(`${itemKey}::${unit}`) ?? null;
            toDiscuss = {
              quantity: fromMilli(withKarigar),
              valueMinor:
                mayValue && rate !== null
                  ? Math.round((withKarigar * rate) / 1000)
                  : null,
            };
          }
          const base = `${item.item}: given ${fromMilli(item.given)} ${unit}, came back ${fromMilli(item.cameBack)} ${unit}`;
          const display =
            used === null
              ? `${base}. Material with karigar: ${fromMilli(withKarigar)} ${unit} (given − came back). ` +
                `Consumption per piece is not known, so how much of this is in finished pieces is not stated.`
              : `${base}, used by pieces received ${fromMilli(used)} ${unit}. With karigar: ${fromMilli(withKarigar)} ${unit}.` +
                (toDiscuss
                  ? ` No open job is recorded, so ${toDiscuss.quantity} ${unit} is a quantity to discuss` +
                    (toDiscuss.valueMinor !== null
                      ? ` (about ${formatInr(toDiscuss.valueMinor)} at the rate supplied; shown for discussion, not deducted)`
                      : "") +
                    `. ${STAFF_SLOT}`
                  : "");
          return {
            item: item.item,
            unit,
            status:
              used === null
                ? ("given_less_came_back" as const)
                : ("with_consumption" as const),
            given: fromMilli(item.given),
            cameBack: fromMilli(item.cameBack),
            notCameBack: fromMilli(notCameBack),
            usedByReceivedPieces: used === null ? null : fromMilli(used),
            withKarigar: fromMilli(withKarigar),
            toDiscuss,
            reasons: uniqueSorted(reasons),
            display,
            evidence,
          };
        });

      const piecesInRework = jobs.reduce((sum, j) => sum + j.inRework, 0);
      const jobsWithoutRate = jobs
        .filter((j) => j.status === "no_rate")
        .map((j) => j.jobId);

      // The statement the owner can read out or print.
      const english: string[] = [
        `Karigar khata: ${name}, as of ${today}. Proposed statement; nothing is paid or recorded.`,
      ];
      if (jobs.length > 0) english.push("Work received:");
      for (const job of jobs) {
        const counts =
          `Job ${job.jobId}: ${job.accepted} accepted, ${job.inRework} in rework, ${job.rejected} rejected.` +
          (job.inRework > 0
            ? payRework
              ? " Pieces in rework are payable under the shop's stated policy."
              : " Pieces in rework are not payable until accepted."
            : "");
        english.push(
          job.status === "priced"
            ? `${counts} ${job.payablePieces} × ${formatInr(job.pieceRateMinor!)} = ${formatInr(job.earningsMinor!)}.`
            : job.status === "no_rate"
              ? `${counts} No rate is recorded for this job, so it is not priced. Rate: ${STAFF_SLOT}`
              : `${counts} Not priced (${plain(job.reasons)}). ${STAFF_SLOT}`,
        );
      }
      if (acc.lines.length > 0) english.push("Money entered:");
      for (const line of acc.lines)
        english.push(
          `${line.label}: ${formatInr(Math.abs(line.amountMinor))}${line.kind === "adjustment" ? (line.amountMinor > 0 ? " added" : " taken off") : ""}.`,
        );
      const reasonList = uniqueSorted(moneyReasons);
      english.push(
        settlementStatus === "not_proposed"
          ? `Settlement: not proposed, because some lines are not known (${plain(reasonList)}). ` +
              `The lines shown above come to ${formatInr(net)}; this is not a settlement amount. ${STAFF_SLOT}`
          : settlementStatus === "payable_to_karigar"
            ? `Proposed settlement: ${formatInr(net)} payable to ${name}. ${STAFF_SLOT}`
            : settlementStatus === "settled"
              ? `Proposed settlement: nothing payable either way. ${STAFF_SLOT}`
              : `Proposed settlement: nothing payable now. Advance outstanding against future work: ${formatInr(advanceOutstanding!)}.` +
                (paidAhead! > 0
                  ? ` Paid ahead of work received: ${formatInr(paidAhead!)}.`
                  : "") +
                ` ${STAFF_SLOT}`,
      );
      if (oldest)
        english.push(
          `Oldest unsettled job: ${oldest.jobId}, first received ${oldest.firstReceivedOn}, ${oldest.days} day(s) ago` +
            (oldest.reason === "no_rate" ? " (no rate recorded)." : "."),
        );
      if (materials.length > 0) english.push("Material:");
      for (const material of materials) english.push(material.display);
      english.push(
        `Settlement date: ${STAFF_SLOT}`,
        `Paid by (cash, UPI or bank): ${STAFF_SLOT}`,
        `Read out to and agreed with ${name}: ${STAFF_SLOT}`,
      );
      const hindiLine = !hindi
        ? null
        : settlementStatus === "not_proposed"
          ? "हिसाब अभी अधूरा है: कुछ जानकारी दर्ज नहीं है। [स्टाफ़ पुष्टि करें]"
          : settlementStatus === "payable_to_karigar"
            ? `प्रस्तावित हिसाब: ${formatInr(net)} कारीगर को देय। [स्टाफ़ पुष्टि करें]`
            : settlementStatus === "settled"
              ? "प्रस्तावित हिसाब: दोनों ओर कुछ बाकी नहीं। [स्टाफ़ पुष्टि करें]"
              : `प्रस्तावित हिसाब: अभी कुछ देय नहीं। अगले काम के लिए अग्रिम बाकी: ${formatInr(advanceOutstanding!)}। [स्टाफ़ पुष्टि करें]`;

      for (const job of acc.jobs.values())
        for (const e of job.evidence) acc.evidence.add(e);
      for (const item of acc.items.values())
        for (const e of item.evidence) acc.evidence.add(e);
      for (const line of acc.lines)
        for (const e of line.evidence) acc.evidence.add(e);
      const body = {
        karigarId: acc.karigarId,
        name,
        jobs,
        jobsWithoutRate,
        piecesInRework,
        reworkPayable: payRework,
        totals,
        settlement: {
          status: settlementStatus,
          proposedMinor: proposed ? net : null,
          knownLinesNetMinor: net,
          lines,
          reasons: reasonList,
        },
        advanceOutstandingMinor: advanceOutstanding,
        paidAheadMinor: paidAhead,
        oldestUnsettledJob: oldest,
        materials,
        statement: { english, hindi: hindiLine },
        reasons: uniqueSorted([...moneyReasons, ...acc.materialReasons]),
        evidence: uniqueSorted(acc.evidence),
      };
      return {
        fingerprint: hash([
          "karigar-khata",
          snapshot.businessId,
          acc.karigarId,
        ]),
        revision: hash(body),
        ...body,
        authorizedActions: [] as [],
      };
    });

  return {
    agent: "karigar-khata",
    version: KARIGAR_KHATA_VERSION,
    businessId: snapshot.businessId,
    today,
    accounts: built,
    summary: {
      source: hash(built.map((a) => a.revision)),
      today,
      byKarigar: Object.fromEntries(
        built.map((a) => [
          a.karigarId,
          {
            advanceOutstandingMinor: a.advanceOutstandingMinor,
            settlementProposed: a.settlement.status !== "not_proposed",
          },
        ]),
      ),
    },
    caveats,
    notice: KARIGAR_KHATA_NOTICE,
    authorizedActions: [],
  };
}
