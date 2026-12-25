/**
 * Day-close check (INT-AGT-008 capability 9, build-for-review only).
 *
 * From one business day's recorded bills, refunds and payments by mode, the
 * opening float, the counted cash and (optionally) the UPI and card totals from
 * the bank or terminal, this sets out: expected against counted cash; UPI and card
 * recorded against settled; refunds and exchanges that changed cash; bills with a
 * discount or price override above the shop's limit, listed by staff member id;
 * voided bills; and bills with no payment recorded.
 *
 * It stands alone: the day's bill book and a cash count are enough.
 *
 * Rules that always hold:
 *  - money is integer paise; an amount that is missing or not a whole number of
 *    paise is unknown, and every figure that depends on it abstains;
 *  - counted cash that is not supplied is `source_missing`, never zero;
 *  - the business day is the business timezone's calendar day, whatever the
 *    device or server clock says;
 *  - this is a list of recorded facts for the owner to look at. It states what the
 *    records show and never says why, and never describes a person. Lists by staff
 *    member are in id order, not ranked.
 *
 * It proposes only. It posts no entry, closes no day and changes no bill.
 */
import {
  businessTimezone,
  isCalendarDate,
} from "../../threadflo/business-calendar";
import {
  businessDate,
  caveat,
  code,
  hash,
  rupees,
  uniqueSorted,
  whole,
  type ShopFloorCaveat,
} from "./shared";

export const DAY_CLOSE_SCHEMA = "day-close-snapshot-v1";
export const DAY_CLOSE_VERSION = "day-close-v1";
export const DAY_CLOSE_NOTICE =
  "A list of what the day's records show, for the owner to review. It does not say why a figure differs " +
  "and is not a statement about any person. Nothing is posted, closed or changed.";

/** Rupee notes and coins in circulation, in paise. This agent's default; a shop can replace the list. */
export const DEFAULT_DENOMINATIONS_PAISE = [
  100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 200000,
];

export type PaymentMode = "cash" | "upi" | "card" | "credit";
const MODES: PaymentMode[] = ["cash", "upi", "card", "credit"];

export type DayBill = {
  id: string;
  billNo?: string | null;
  /** Instant or business date of the bill. */
  at: string;
  staffId?: string | null;
  /** Total at list price, before discount. */
  grossPaise: number;
  discountPaise: number;
  /** Amount the customer owes for the bill. */
  totalPaise: number;
  status: "final" | "void";
  priceOverrides?: Array<{
    itemCode: string;
    listPaise: number;
    chargedPaise: number;
  }>;
  /** Untrusted. Never read. */
  note?: string | null;
};

export type DayPayment = {
  id: string;
  billId?: string | null;
  mode: PaymentMode;
  amountPaise: number;
  at: string;
};

export type DayRefund = {
  id: string;
  billId?: string | null;
  kind: "refund" | "exchange";
  mode: PaymentMode;
  /** Money given back to the customer. For an exchange, the difference paid back (0 if none). */
  amountPaise: number;
  at: string;
  staffId?: string | null;
  note?: string | null;
};

/** Cash that moved for a reason other than a sale: expenses paid from the till, cash added, cash banked. */
export type CashMovement = {
  id: string;
  kind: "paid_out" | "paid_in" | "bank_deposit";
  amountPaise: number;
  at: string;
};

export type DayCloseSnapshot = {
  schema: typeof DAY_CLOSE_SCHEMA;
  businessId: string;
  timezone?: string | null;
  /** The business day being closed (YYYY-MM-DD). */
  businessDate: string;
  policy: {
    /** Discount above this share of the list price is listed, in basis points (1500 = 15%). */
    discountLimitBps: number;
    /** Price override below list by more than this share is listed, in basis points. */
    priceOverrideLimitBps: number;
    /** A cash difference within this amount is shown as "within tolerance". */
    cashTolerancePaise: number;
    denominationsPaise?: number[];
  };
  openingFloatPaise: number | null;
  bills: DayBill[];
  payments: DayPayment[];
  refunds: DayRefund[];
  cashMovements?: CashMovement[];
  countedCash: {
    totalPaise?: number | null;
    denominations?: Array<{ valuePaise: number; count: number }> | null;
  } | null;
  /** Totals from the bank statement or card terminal for this day. `null` or absent = not supplied. */
  settlements?: { upiPaise?: number | null; cardPaise?: number | null } | null;
};

export type Comparison = {
  status: "matches" | "within_tolerance" | "differs" | "abstained";
  /** What the records say should be there. `null` when a needed figure is unknown. */
  expectedPaise: number | null;
  /** What was counted or settled. `null` when not supplied. */
  actualPaise: number | null;
  /** actual − expected. Negative = less than the records say. */
  differencePaise: number | null;
  statement: string;
  caveats: ShopFloorCaveat[];
};

export type DayException = {
  fingerprint: string;
  kind:
    | "discount_above_limit"
    | "price_override_above_limit"
    | "voided_bill"
    | "no_payment_recorded"
    | "part_paid"
    | "payment_on_voided_bill"
    | "cash_refund"
    | "cash_exchange";
  billId: string | null;
  staffId: string | null;
  amountPaise: number | null;
  statement: string;
  evidence: string[];
  authorizedActions: [];
};

export type DayCloseResult = {
  version: typeof DAY_CLOSE_VERSION;
  fingerprint: string;
  revision: string;
  businessId: string;
  businessDate: string;
  timezone: string;
  notice: string;
  cash: Comparison & {
    openingFloatPaise: number | null;
    cashSalesPaise: number | null;
    cashRefundsPaise: number | null;
    paidInPaise: number | null;
    paidOutPaise: number | null;
    bankedPaise: number | null;
  };
  upi: Comparison;
  card: Comparison;
  /** Sales recorded on credit (udhaar): not in the till, shown so the day adds up. */
  creditRecordedPaise: number | null;
  refundsThatChangedCash: DayException[];
  discountsAndOverrides: Array<{ staffId: string; items: DayException[] }>;
  voidedBills: DayException[];
  unpaidBills: DayException[];
  /** Payments with no bill named. They are in the mode totals. */
  unlinkedPaymentIds: string[];
  /** Records dated on another business day: left out, and listed here. */
  outsideDay: string[];
  caveats: ShopFloorCaveat[];
  authorizedActions: [];
};

const NO_STAFF = "not-recorded";

export function checkDayClose(snapshot: DayCloseSnapshot): DayCloseResult {
  if (snapshot?.schema !== DAY_CLOSE_SCHEMA)
    throw new Error("day close: unsupported snapshot schema");
  if (!isCalendarDate(snapshot.businessDate))
    throw new Error("day close: businessDate must be YYYY-MM-DD");
  const { policy } = snapshot;
  for (const key of [
    "discountLimitBps",
    "priceOverrideLimitBps",
    "cashTolerancePaise",
  ] as const)
    if (!whole(policy?.[key]))
      throw new Error(`day close: policy.${key} must be a whole number`);
  const tz = businessTimezone(snapshot.timezone);
  const day = snapshot.businessDate;
  const caveats: ShopFloorCaveat[] = [];
  const outsideDay: string[] = [];
  const fp = (...parts: unknown[]) =>
    hash(["day-close", snapshot.businessId, day, ...parts]);

  /** Keeps records of this business day; lists the rest. A record with no readable date is a caveat. */
  function ofDay<T extends { id: string; at: string }>(
    rows: T[] | undefined,
    what: string,
  ): { rows: T[]; undated: boolean } {
    const kept: T[] = [];
    let undated = false;
    const ids = new Set<string>();
    for (const row of rows ?? []) {
      const id = code(row?.id);
      const on = businessDate(row?.at, tz);
      if (!id || ids.has(id)) {
        undated = true;
        caveats.push(
          caveat(
            id ? "source_conflict" : "source_missing",
            `A ${what} ${id ? `repeats id ${id}` : "has no id"}; figures that depend on it abstain.`,
            id ? [id] : [],
          ),
        );
        continue;
      }
      ids.add(id);
      if (!on) {
        undated = true;
        caveats.push(
          caveat(
            "source_missing",
            `The ${what} ${id} has no readable date, so it is not known whether it belongs to this day.`,
            [id],
          ),
        );
      } else if (on !== day) outsideDay.push(id);
      else kept.push(row);
    }
    return { rows: kept, undated };
  }

  const bills = ofDay(snapshot.bills, "bill");
  const payments = ofDay(snapshot.payments, "payment");
  const refunds = ofDay(snapshot.refunds, "refund");
  const movements = ofDay(snapshot.cashMovements, "cash movement");
  if (outsideDay.length)
    caveats.push(
      caveat(
        "outside_business_day",
        `${outsideDay.length} record(s) are dated on another business day in ${tz} and are left out.`,
        outsideDay,
      ),
    );

  /** Net recorded in a mode (payments − refunds), or `null` if any amount in it is unknown. */
  function modeTotals(mode: PaymentMode) {
    const paid = payments.rows.filter((p) => p.mode === mode);
    const back = refunds.rows.filter((r) => r.mode === mode);
    const unknown = [...paid, ...back].filter((r) => !whole(r.amountPaise));
    const unknownMode = [...payments.rows, ...refunds.rows].filter(
      (r) => !MODES.includes(r.mode),
    );
    const blocked =
      unknown.length > 0 ||
      unknownMode.length > 0 ||
      payments.undated ||
      refunds.undated;
    const reasons: ShopFloorCaveat[] = [];
    if (unknown.length)
      reasons.push(
        caveat(
          "source_missing",
          `${unknown.length} ${mode} record(s) have no whole amount in paise; the amount is unknown, not zero.`,
          unknown.map((r) => code(r.id)),
        ),
      );
    if (unknownMode.length)
      reasons.push(
        caveat(
          "source_missing",
          `${unknownMode.length} record(s) have no recognised payment mode, so they may belong to ${mode}.`,
          unknownMode.map((r) => code(r.id)),
        ),
      );
    if (payments.undated || refunds.undated)
      reasons.push(
        caveat(
          "source_missing",
          "A payment or refund could not be placed on a day (see the caveats), so this total is not known.",
        ),
      );
    const sum = (rows: Array<{ amountPaise: number }>) =>
      rows.reduce((t, r) => t + r.amountPaise, 0);
    return {
      inPaise: blocked ? null : sum(paid),
      outPaise: blocked ? null : sum(back),
      netPaise: blocked ? null : sum(paid) - sum(back),
      reasons,
    };
  }

  // ── Cash ────────────────────────────────────────────────────────────────────
  const cashMode = modeTotals("cash");
  const cashCaveats = [...cashMode.reasons];
  const float = whole(snapshot.openingFloatPaise)
    ? snapshot.openingFloatPaise
    : null;
  if (float === null)
    cashCaveats.push(
      caveat(
        "source_missing",
        "The opening float is not supplied, so expected cash is not known.",
      ),
    );
  const badMovement = movements.rows.filter(
    (m) =>
      !whole(m.amountPaise) ||
      !["paid_out", "paid_in", "bank_deposit"].includes(m.kind),
  );
  if (badMovement.length || movements.undated)
    cashCaveats.push(
      caveat(
        "source_missing",
        "A cash movement has no whole amount, kind or date, so expected cash is not known.",
        badMovement.map((m) => code(m.id)),
      ),
    );
  const movementsKnown = !badMovement.length && !movements.undated;
  const moved = (kind: CashMovement["kind"]) =>
    movementsKnown
      ? movements.rows
          .filter((m) => m.kind === kind)
          .reduce((t, m) => t + m.amountPaise, 0)
      : null;
  const paidIn = moved("paid_in");
  const paidOut = moved("paid_out");
  const banked = moved("bank_deposit");
  const expectedCash =
    float === null || cashMode.netPaise === null || !movementsKnown
      ? null
      : float + cashMode.netPaise + paidIn! - paidOut! - banked!;

  const counted = countedCash(snapshot, cashCaveats);
  const cash = {
    ...compare(
      "cash",
      expectedCash,
      counted,
      policy.cashTolerancePaise,
      "Counted cash",
      "the records",
      cashCaveats,
    ),
    openingFloatPaise: float,
    cashSalesPaise: cashMode.inPaise,
    cashRefundsPaise: cashMode.outPaise,
    paidInPaise: paidIn,
    paidOutPaise: paidOut,
    bankedPaise: banked,
  };

  // ── UPI and card ────────────────────────────────────────────────────────────
  const settledSide = (mode: "upi" | "card") => {
    const totals = modeTotals(mode);
    const raw =
      mode === "upi"
        ? snapshot.settlements?.upiPaise
        : snapshot.settlements?.cardPaise;
    const reasons = [...totals.reasons];
    const settled = whole(raw) ? raw : null;
    if (settled === null)
      reasons.push(
        caveat(
          "source_missing",
          `No ${mode === "upi" ? "UPI" : "card"} settlement total was supplied for this day, so recorded cannot be checked against settled.`,
        ),
      );
    const result = compare(
      mode,
      totals.netPaise,
      settled,
      0,
      `${mode === "upi" ? "UPI" : "Card"} settled`,
      "recorded",
      reasons,
    );
    if (result.status === "differs")
      result.caveats.push(
        caveat(
          "unverified",
          "Banks and terminals can settle on the next working day and may deduct charges; check the settlement dates before treating this as a difference.",
        ),
      );
    return result;
  };
  const upi = settledSide("upi");
  const card = settledSide("card");

  // ── Exceptions ──────────────────────────────────────────────────────────────
  const staff = (value: unknown) => code(value) || NO_STAFF;
  const billNo = (b: DayBill) => code(b.billNo) || code(b.id);
  const exception = (
    kind: DayException["kind"],
    bill: { id: string; staffId?: string | null } | null,
    amountPaise: number | null,
    statement: string,
    evidence: string[],
    key: string = "",
  ): DayException => ({
    fingerprint: fp(kind, bill ? code(bill.id) : "", key),
    kind,
    billId: bill ? code(bill.id) : null,
    staffId: bill ? staff(bill.staffId) : null,
    amountPaise,
    statement,
    evidence,
    authorizedActions: [],
  });
  const pct = (bps: number) =>
    `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, "0")}%`;
  const share = (part: number, of: number) => Math.round((part * 10_000) / of);

  const finals = bills.rows.filter((b) => b.status === "final");
  const voids = bills.rows.filter((b) => b.status === "void");
  const oddStatus = bills.rows.filter(
    (b) => b.status !== "final" && b.status !== "void",
  );
  if (oddStatus.length)
    caveats.push(
      caveat(
        "source_missing",
        `${oddStatus.length} bill(s) are neither final nor void and are not checked.`,
        oddStatus.map((b) => code(b.id)),
      ),
    );

  const flagged: DayException[] = [];
  for (const bill of finals) {
    if (!whole(bill.grossPaise) || !whole(bill.discountPaise)) {
      caveats.push(
        caveat(
          "source_missing",
          `Bill ${billNo(bill)} has no whole list price or discount, so its discount is not checked.`,
          [code(bill.id)],
        ),
      );
    } else if (bill.discountPaise > bill.grossPaise) {
      caveats.push(
        caveat(
          "source_conflict",
          `Bill ${billNo(bill)} records a discount larger than its list price; it is not checked.`,
          [code(bill.id)],
        ),
      );
    } else if (bill.grossPaise > 0 && bill.discountPaise > 0) {
      const bps = share(bill.discountPaise, bill.grossPaise);
      if (bps > policy.discountLimitBps)
        flagged.push(
          exception(
            "discount_above_limit",
            bill,
            bill.discountPaise,
            `Bill ${billNo(bill)}: discount ${rupees(bill.discountPaise)} on ${rupees(bill.grossPaise)} (${pct(bps)}), above the ${pct(policy.discountLimitBps)} limit.`,
            [code(bill.id)],
          ),
        );
    }
    for (const line of bill.priceOverrides ?? []) {
      const item = code(line?.itemCode);
      if (
        !whole(line?.listPaise) ||
        !whole(line?.chargedPaise) ||
        !line.listPaise
      ) {
        caveats.push(
          caveat(
            "source_missing",
            `Bill ${billNo(bill)} has a price override with no whole list or charged price; it is not checked.`,
            [code(bill.id)],
          ),
        );
        continue;
      }
      if (line.chargedPaise >= line.listPaise) continue;
      const bps = share(line.listPaise - line.chargedPaise, line.listPaise);
      if (bps > policy.priceOverrideLimitBps)
        flagged.push(
          exception(
            "price_override_above_limit",
            bill,
            line.listPaise - line.chargedPaise,
            `Bill ${billNo(bill)}: item ${item || "(no code)"} charged ${rupees(line.chargedPaise)} against a list price of ${rupees(line.listPaise)} (${pct(bps)} below), above the ${pct(policy.priceOverrideLimitBps)} limit.`,
            [code(bill.id)],
            item,
          ),
        );
    }
  }
  const discountsAndOverrides = uniqueSorted(
    flagged.map((f) => f.staffId ?? NO_STAFF),
  ).map((staffId) => ({
    staffId,
    items: flagged.filter((f) => (f.staffId ?? NO_STAFF) === staffId),
  }));

  const paidOn = (billId: string) =>
    payments.rows.filter((p) => code(p.billId) === billId);
  const unlinked = payments.rows.filter((p) => !code(p.billId));
  const voidedBills: DayException[] = [];
  for (const bill of voids) {
    voidedBills.push(
      exception(
        "voided_bill",
        bill,
        whole(bill.totalPaise) ? bill.totalPaise : null,
        `Bill ${billNo(bill)} was voided${whole(bill.totalPaise) ? ` (${rupees(bill.totalPaise)})` : ""}.`,
        [code(bill.id)],
      ),
    );
    const attached = paidOn(code(bill.id));
    if (attached.length)
      voidedBills.push(
        exception(
          "payment_on_voided_bill",
          bill,
          attached.every((p) => whole(p.amountPaise))
            ? attached.reduce((t, p) => t + p.amountPaise, 0)
            : null,
          `Bill ${billNo(bill)} was voided and has ${attached.length} payment record(s) against it. The payment(s) are still in the mode totals.`,
          [code(bill.id), ...attached.map((p) => code(p.id))],
        ),
      );
  }

  const unpaidBills: DayException[] = [];
  for (const bill of finals) {
    const attached = paidOn(code(bill.id));
    if (!whole(bill.totalPaise)) {
      caveats.push(
        caveat(
          "source_missing",
          `Bill ${billNo(bill)} has no whole total, so its payment is not checked.`,
          [code(bill.id)],
        ),
      );
      continue;
    }
    if (attached.some((p) => !whole(p.amountPaise))) continue; // already a caveat on the mode
    const paid = attached.reduce((t, p) => t + p.amountPaise, 0);
    const maybe = unlinked.length
      ? " A payment with no bill named may belong to it."
      : "";
    if (bill.totalPaise > 0 && paid === 0)
      unpaidBills.push(
        exception(
          "no_payment_recorded",
          bill,
          bill.totalPaise,
          `Bill ${billNo(bill)} for ${rupees(bill.totalPaise)} has no payment recorded in any mode.${maybe}`,
          [code(bill.id)],
        ),
      );
    else if (paid < bill.totalPaise)
      unpaidBills.push(
        exception(
          "part_paid",
          bill,
          bill.totalPaise - paid,
          `Bill ${billNo(bill)}: ${rupees(paid)} recorded against ${rupees(bill.totalPaise)}; ${rupees(bill.totalPaise - paid)} has no payment recorded.${maybe}`,
          [code(bill.id), ...attached.map((p) => code(p.id))],
        ),
      );
    else if (paid > bill.totalPaise)
      caveats.push(
        caveat(
          "source_conflict",
          `Bill ${billNo(bill)}: ${rupees(paid)} is recorded against a total of ${rupees(bill.totalPaise)}.`,
          [code(bill.id), ...attached.map((p) => code(p.id))],
        ),
      );
  }
  if (unlinked.length)
    caveats.push(
      caveat(
        "unverified",
        `${unlinked.length} payment(s) name no bill. They are in the mode totals but cannot be matched to a bill.`,
        unlinked.map((p) => code(p.id)),
      ),
    );
  const known = new Set(bills.rows.map((b) => code(b.id)));
  const orphan = payments.rows.filter(
    (p) => code(p.billId) && !known.has(code(p.billId)),
  );
  if (orphan.length)
    caveats.push(
      caveat(
        "unverified",
        `${orphan.length} payment(s) name a bill that is not among this day's bills (for example, a payment against an earlier bill).`,
        orphan.map((p) => code(p.id)),
      ),
    );

  const refundsThatChangedCash = refunds.rows
    .filter(
      (r) => r.mode === "cash" && whole(r.amountPaise) && r.amountPaise > 0,
    )
    .map((r) => ({
      ...exception(
        r.kind === "exchange" ? "cash_exchange" : "cash_refund",
        null,
        r.amountPaise,
        `${r.kind === "exchange" ? "Exchange" : "Refund"} ${code(r.id)}: ${rupees(r.amountPaise)} paid back in cash${code(r.billId) ? ` against bill ${code(r.billId)}` : ""}.`,
        [code(r.id)],
        code(r.id),
      ),
      billId: code(r.billId) || null,
      staffId: staff(r.staffId),
    }));

  const credit = modeTotals("credit");
  const figures = {
    cash: [cash.expectedPaise, cash.actualPaise, cash.status],
    upi: [upi.expectedPaise, upi.actualPaise, upi.status],
    card: [card.expectedPaise, card.actualPaise, card.status],
    exceptions: [
      ...flagged,
      ...voidedBills,
      ...unpaidBills,
      ...refundsThatChangedCash,
    ]
      .map((e) => e.fingerprint)
      .sort(),
    caveats: caveats.map((c) => c.code).sort(),
  };
  return {
    version: DAY_CLOSE_VERSION,
    fingerprint: fp(),
    revision: hash(figures),
    businessId: snapshot.businessId,
    businessDate: day,
    timezone: tz,
    notice: DAY_CLOSE_NOTICE,
    cash,
    upi,
    card,
    creditRecordedPaise: credit.netPaise,
    refundsThatChangedCash,
    discountsAndOverrides,
    voidedBills,
    unpaidBills,
    unlinkedPaymentIds: unlinked.map((p) => code(p.id)),
    outsideDay,
    caveats,
    authorizedActions: [],
  };
}

/** Counted cash from a total, a denomination count, or both when they agree. `null` = not known. */
function countedCash(
  snapshot: DayCloseSnapshot,
  caveats: ShopFloorCaveat[],
): number | null {
  const counted = snapshot.countedCash;
  const total = whole(counted?.totalPaise) ? counted!.totalPaise! : null;
  const rows = counted?.denominations;
  if (!rows?.length) {
    if (total === null)
      caveats.push(
        caveat(
          "source_missing",
          "Counted cash is not supplied. It is not assumed to be zero, so no difference is given.",
        ),
      );
    return total;
  }
  const allowed =
    snapshot.policy.denominationsPaise ?? DEFAULT_DENOMINATIONS_PAISE;
  const bad = rows.filter(
    (r) => !allowed.includes(r?.valuePaise) || !whole(r?.count),
  );
  if (bad.length) {
    caveats.push(
      caveat(
        "source_conflict",
        `The cash count has ${bad.length} line(s) with a note or coin value that is not in the shop's list, or no whole count; the counted total is not used.`,
      ),
    );
    return null;
  }
  const sum = rows.reduce((t, r) => t + r.valuePaise * r.count, 0);
  if (total !== null && total !== sum) {
    caveats.push(
      caveat(
        "source_conflict",
        `The counted total (${rupees(total)}) and the note-by-note count (${rupees(sum)}) disagree; neither is used.`,
      ),
    );
    return null;
  }
  return sum;
}

function compare(
  what: string,
  expected: number | null,
  actual: number | null,
  tolerance: number,
  actualName: string,
  expectedName: string,
  caveats: ShopFloorCaveat[],
): Comparison {
  if (expected === null || actual === null)
    return {
      status: "abstained",
      expectedPaise: expected,
      actualPaise: actual,
      differencePaise: null,
      statement: `No ${what} difference is given: ${
        expected === null && actual === null
          ? "neither side is known"
          : expected === null
            ? "the recorded side is not fully known"
            : "the counted or settled side was not supplied"
      }.`,
      caveats,
    };
  const diff = actual - expected;
  const status =
    diff === 0
      ? "matches"
      : Math.abs(diff) <= tolerance
        ? "within_tolerance"
        : "differs";
  return {
    status,
    expectedPaise: expected,
    actualPaise: actual,
    differencePaise: diff,
    statement:
      diff === 0
        ? `${actualName} (${rupees(actual)}) equals ${expectedName} (${rupees(expected)}).`
        : `${actualName} (${rupees(actual)}) is ${rupees(Math.abs(diff))} ${diff < 0 ? "less" : "more"} than ${expectedName} (${rupees(expected)})${status === "within_tolerance" ? `, within the ${rupees(tolerance)} tolerance` : ""}.`,
    caveats,
  };
}
