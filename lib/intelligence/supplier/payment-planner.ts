/**
 * Supplier payment planner.
 *
 * `supplier.balances` is disabled in lib/intelligence/capabilities.ts because no
 * supplier-payment ledger exists, so this engine reads nothing from Threadflo.
 * The caller supplies the open bills and a cash-available range by date. The
 * output is a proposal for which bills to pay this week using the LOW cash
 * figure. It never initiates a payment and never proposes a part payment.
 *
 * A bill with no due date and no credit terms is not planned: its terms are
 * unknown, and a guess would put a made-up date in front of the owner.
 */
import {
  type Caveat,
  NO_ACTIONS,
  type NoActions,
  addDays,
  daysBetween,
  fingerprint,
  formatPaise,
  isIsoDate,
  isPaise,
  quote,
  revision,
} from "./shared";

export type OpenBill = {
  billId: string;
  supplier: string;
  amountPaise: number | null;
  invoiceDate: string | null;
  /** Due date as stated on the bill or agreed with the supplier. */
  dueDate: string | null;
  /** Stated credit period in days from the invoice date, when no due date is given. */
  creditDays?: number | null;
  /** Early-payment discount, only if the supplier stated one. */
  earlyDiscount?: { bps: number | null; ifPaidBy: string | null } | null;
};
/** Cash expected to be available on a date: a low and a high figure, in paise. */
export type CashPoint = { date: string; lowPaise: number; highPaise: number };

export type PaymentPlanInput = {
  asOf: string;
  /** Last day of the planning week. Default: asOf + 6 days. */
  weekEnd?: string | null;
  bills: OpenBill[];
  cash: CashPoint[];
  /** Cash to keep back, taken off the low figure before planning. Default 0. */
  reservePaise?: number;
};

type BillRef = {
  billId: string;
  supplier: string;
  amountPaise: number;
  dueDate: string;
};
export type ProposedPayment = BillRef & {
  payPaise: number;
  payBy: string;
  why: "overdue" | "due_this_week" | "early_payment_discount";
  discountSavingPaise: number;
  daysOverdue: number;
};
export type UnpaidBill = BillRef & {
  reason: string;
  /** Earliest date this plan would look at it again. */
  staysUnpaidUntilAtLeast: string;
  daysOverdueAtWeekEnd: number;
  wouldFitAtHighCashFigure: boolean | null;
};
export type LaterBill = BillRef & {
  staysUnpaidUntil: string;
  discount: {
    savingPaise: number;
    ifPaidBy: string;
    taken: false;
    reason: string;
  } | null;
};

export type PaymentPlanResult = {
  kind: "supplier_payment_proposal";
  label: "Proposal only. No payment is initiated from here.";
  fingerprint: string;
  revision: string;
  status: "proposed" | "abstained";
  week: { from: string; to: string };
  cashBasis: {
    lowPaise: number;
    highPaise: number;
    lowestOn: string;
    reservePaise: number;
  } | null;
  payThisWeek: ProposedPayment[];
  unpaidThisWeek: UnpaidBill[];
  notDueThisWeek: LaterBill[];
  termsUnknown: {
    billId: string;
    supplier: string;
    amountPaise: number | null;
    reason: string;
  }[];
  totals: {
    proposedPaise: number;
    discountSavingPaise: number;
    unpaidThisWeekPaise: number;
    leftOfLowFigurePaise: number | null;
    termsUnknownPaise: number;
  };
  caveats: Caveat[];
  authorizedActions: NoActions;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function planSupplierPayments(
  input: PaymentPlanInput,
): PaymentPlanResult {
  if (!isIsoDate(input.asOf))
    throw new Error("asOf must be an ISO date (YYYY-MM-DD).");
  const from = input.asOf;
  const to =
    isIsoDate(input.weekEnd) && input.weekEnd >= from
      ? input.weekEnd
      : addDays(from, 6);
  const reserve =
    isPaise(input.reservePaise) && input.reservePaise > 0
      ? input.reservePaise
      : 0;
  const caveats: Caveat[] = [];
  const termsUnknown: PaymentPlanResult["termsUnknown"] = [];

  // ── Cash: the lowest low figure across the week ─────────────────────────────
  const points = input.cash.filter((p) => {
    if (!isIsoDate(p.date) || p.date < from || p.date > to) return false;
    if (!isPaise(p.lowPaise) || !isPaise(p.highPaise)) {
      caveats.push({
        code: "source_missing",
        detail: `The cash figure for ${p.date} is incomplete and was not used.`,
      });
      return false;
    }
    if (p.lowPaise > p.highPaise) {
      caveats.push({
        code: "source_conflict",
        detail: `The cash figure for ${p.date} has a low figure above its high figure and was not used.`,
      });
      return false;
    }
    return true;
  });
  const lowest = points.reduce<CashPoint | null>(
    (min, p) =>
      !min ||
      p.lowPaise < min.lowPaise ||
      (p.lowPaise === min.lowPaise && p.date < min.date)
        ? p
        : min,
    null,
  );
  const cashBasis = lowest
    ? {
        lowPaise: lowest.lowPaise,
        highPaise: Math.min(...points.map((p) => p.highPaise)),
        lowestOn: lowest.date,
        reservePaise: reserve,
      }
    : null;
  if (!cashBasis)
    caveats.push({
      code: "source_missing",
      detail: `No usable cash figure was supplied for ${from} to ${to}, so no payment is proposed. Unknown cash is not treated as zero or as enough.`,
    });

  // ── Bills: work out a due date from stated terms only ───────────────────────
  type Ready = BillRef & { saving: number; ifPaidBy: string | null };
  const ready: Ready[] = [];
  const seen = new Set<string>();
  for (const bill of input.bills) {
    const billId = quote(bill.billId, 40),
      supplier = quote(bill.supplier, 60);
    if (seen.has(bill.billId)) {
      caveats.push({
        code: "source_conflict",
        detail: `Bill ${billId} appears more than once. The first copy was used.`,
      });
      continue;
    }
    seen.add(bill.billId);
    if (!isPaise(bill.amountPaise) || bill.amountPaise <= 0) {
      termsUnknown.push({
        billId,
        supplier,
        amountPaise: null,
        reason: "The amount owed is missing. It is not treated as zero.",
      });
      continue;
    }
    const credit = bill.creditDays;
    const fromTerms =
      isIsoDate(bill.invoiceDate) &&
      typeof credit === "number" &&
      Number.isInteger(credit) &&
      credit >= 0
        ? addDays(bill.invoiceDate, credit)
        : null;
    const dueDate = isIsoDate(bill.dueDate) ? bill.dueDate : fromTerms;
    if (!dueDate) {
      termsUnknown.push({
        billId,
        supplier,
        amountPaise: bill.amountPaise,
        reason:
          "No due date and no credit terms were stated. Confirm the terms with the supplier before planning this bill.",
      });
      continue;
    }
    if (isIsoDate(bill.dueDate) && fromTerms && fromTerms !== bill.dueDate)
      caveats.push({
        code: "source_conflict",
        detail: `Bill ${billId}: the stated due date ${bill.dueDate} differs from invoice date + credit days (${fromTerms}). The stated due date was used.`,
      });
    let saving = 0,
      ifPaidBy: string | null = null;
    const d = bill.earlyDiscount;
    if (d) {
      if (
        !isIsoDate(d.ifPaidBy) ||
        typeof d.bps !== "number" ||
        !Number.isInteger(d.bps) ||
        d.bps <= 0 ||
        d.bps >= 10_000
      )
        caveats.push({
          code: "discount_terms_unclear",
          detail: `Bill ${billId}: an early-payment discount is mentioned but its rate or last date is missing, so it was ignored.`,
        });
      else if (d.ifPaidBy >= from) {
        saving = Math.floor((bill.amountPaise * d.bps) / 10_000);
        ifPaidBy = d.ifPaidBy;
      }
    }
    ready.push({
      billId,
      supplier,
      amountPaise: bill.amountPaise,
      dueDate,
      saving,
      ifPaidBy,
    });
  }
  ready.sort(
    (a, b) =>
      cmp(a.dueDate, b.dueDate) ||
      a.amountPaise - b.amountPaise ||
      cmp(a.billId, b.billId),
  );
  const ref = (b: Ready): BillRef => ({
    billId: b.billId,
    supplier: b.supplier,
    amountPaise: b.amountPaise,
    dueDate: b.dueDate,
  });

  const payThisWeek: ProposedPayment[] = [];
  const unpaidThisWeek: UnpaidBill[] = [];
  const notDueThisWeek: LaterBill[] = [];
  let left = cashBasis ? Math.max(0, cashBasis.lowPaise - reserve) : 0;
  const review = addDays(to, 1);
  const earlier = (a: string, b: string) => (a < b ? a : b);

  for (const bill of ready.filter((b) => b.dueDate <= to)) {
    const overdue = Math.max(0, daysBetween(bill.dueDate, from));
    const payPaise = bill.amountPaise - bill.saving;
    const dueOrToday = bill.dueDate < from ? from : bill.dueDate;
    if (cashBasis && payPaise <= left) {
      left -= payPaise;
      payThisWeek.push({
        ...ref(bill),
        payPaise,
        payBy: bill.ifPaidBy ? earlier(bill.ifPaidBy, dueOrToday) : dueOrToday,
        why: overdue ? "overdue" : "due_this_week",
        discountSavingPaise: bill.saving,
        daysOverdue: overdue,
      });
    } else
      unpaidThisWeek.push({
        ...ref(bill),
        reason: cashBasis
          ? `The low cash figure does not cover it in full after the bills ahead of it (${formatPaise(left)} left). Part payments are not proposed.`
          : "No cash figure was supplied for this week.",
        staysUnpaidUntilAtLeast: review,
        daysOverdueAtWeekEnd: Math.max(0, daysBetween(bill.dueDate, to)),
        wouldFitAtHighCashFigure: null,
      });
  }

  // Early-payment discounts on bills not yet due: largest saving first, only from what the low figure leaves.
  const later = ready.filter((b) => b.dueDate > to);
  for (const bill of [...later].sort(
    (a, b) => b.saving - a.saving || cmp(a.billId, b.billId),
  )) {
    const inWeek =
      bill.ifPaidBy !== null && bill.ifPaidBy <= to && bill.saving > 0;
    const payPaise = bill.amountPaise - bill.saving;
    if (inWeek && cashBasis && payPaise <= left && !unpaidThisWeek.length) {
      left -= payPaise;
      payThisWeek.push({
        ...ref(bill),
        payPaise,
        payBy: bill.ifPaidBy!,
        why: "early_payment_discount",
        discountSavingPaise: bill.saving,
        daysOverdue: 0,
      });
    } else
      notDueThisWeek.push({
        ...ref(bill),
        staysUnpaidUntil: bill.dueDate,
        discount:
          bill.ifPaidBy && bill.saving > 0
            ? {
                savingPaise: bill.saving,
                ifPaidBy: bill.ifPaidBy,
                taken: false,
                reason: !inWeek
                  ? "The discount's last date is after this week."
                  : !cashBasis
                    ? "No cash figure was supplied for this week."
                    : unpaidThisWeek.length
                      ? "A bill due this week is still unpaid, so cash is not proposed for paying another bill early. The owner can choose otherwise."
                      : "The low cash figure does not cover paying this early after the bills due this week.",
              }
            : null,
      });
  }
  notDueThisWeek.sort(
    (a, b) => cmp(a.dueDate, b.dueDate) || cmp(a.billId, b.billId),
  );

  if (cashBasis) {
    let extra =
      Math.max(0, cashBasis.highPaise - reserve) -
      payThisWeek.reduce((n, p) => n + p.payPaise, 0);
    for (const bill of unpaidThisWeek) {
      bill.wouldFitAtHighCashFigure = bill.amountPaise <= extra;
      if (bill.wouldFitAtHighCashFigure) extra -= bill.amountPaise;
    }
    if (unpaidThisWeek.some((b) => b.wouldFitAtHighCashFigure))
      caveats.push({
        code: "high_figure_not_used",
        detail:
          "Some unpaid bills would fit if the high cash figure comes true. The plan uses the low figure only.",
      });
  }
  const termsUnknownPaise = termsUnknown.reduce(
    (n, b) => n + (b.amountPaise ?? 0),
    0,
  );
  if (termsUnknown.length)
    caveats.push({
      code: "terms_unknown",
      detail: `${termsUnknown.length} bill(s) are outside the plan because their amount or terms are unknown. Some of them may be due this week.`,
    });
  caveats.push({
    code: "caller_supplied",
    detail:
      "Bills and cash figures are as supplied by the caller. Threadflo has no supplier-payment ledger, so bills already paid elsewhere are not known here.",
  });

  const payOrder = { overdue: 0, due_this_week: 1, early_payment_discount: 2 };
  payThisWeek.sort(
    (a, b) =>
      payOrder[a.why] - payOrder[b.why] ||
      cmp(a.payBy, b.payBy) ||
      cmp(a.billId, b.billId),
  );
  const totals = {
    proposedPaise: payThisWeek.reduce((n, p) => n + p.payPaise, 0),
    discountSavingPaise: payThisWeek.reduce(
      (n, p) => n + p.discountSavingPaise,
      0,
    ),
    unpaidThisWeekPaise: unpaidThisWeek.reduce((n, b) => n + b.amountPaise, 0),
    leftOfLowFigurePaise: cashBasis ? left : null,
    termsUnknownPaise,
  };
  const body = {
    week: { from, to },
    cashBasis,
    payThisWeek,
    unpaidThisWeek,
    notDueThisWeek,
    termsUnknown,
    totals,
    caveats,
  };
  return {
    kind: "supplier_payment_proposal",
    label: "Proposal only. No payment is initiated from here.",
    fingerprint: fingerprint("supplier-payment-plan", [from, to]),
    revision: revision(body),
    status: cashBasis ? "proposed" : "abstained",
    ...body,
    authorizedActions: NO_ACTIONS,
  };
}
