/**
 * Wholesale buyer follow-up. Pure and deterministic: a snapshot of buyers, invoices, payments and orders in;
 * per-buyer positions, a prioritised follow-up list and staff drafts out. It never marks anything paid,
 * allocates payments, writes records or sends messages.
 *
 * Receivable semantics mirror the native Customer receivables report (lib/server/intelligence-reports.ts):
 * balance = invoice total − returned value − payments recorded against that invoice; a balance is overdue
 * only when a recorded due date has passed; without one it is outstanding, not overdue. Credit days are
 * never used to invent a due date. (lib/intelligence/receivables/ is not on main.)
 */
import {
  addDays,
  daysBetween,
  hash,
  isIsoDate,
  isMoney,
} from "../wholesale-catalogue/text";
import {
  newCollectionNote,
  paymentReminder,
  reorderNudge,
  type OverdueLine,
} from "./drafts";
import type {
  BuyerPosition,
  Draft,
  FollowupCase,
  FollowupKind,
  FollowupResult,
  FollowupSnapshot,
  InvoiceView,
  ReorderTiming,
  WholesaleBuyer,
} from "./types";

const HOLD_TEXT: Record<string, string> = {
  invalid_amount: "invoice amounts are not valid",
  disputed: "marked disputed; do not chase",
  accounting_says_paid:
    "accounting system says paid while Threadflo shows a balance",
  accounting_says_due:
    "accounting system says due while Threadflo shows it settled",
  accounting_balance_differs: "accounting balance differs from Threadflo",
  overpaid_or_misapplied: "payments exceed the invoice; check allocation",
};

const byId = <T extends { id: string }>(a: T, b: T) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function reorderTiming(
  orderDates: string[],
  asOf: string,
  windowDays: number,
): ReorderTiming {
  const dates = [
    ...new Set(orderDates.filter(isIsoDate).filter((d) => d <= asOf)),
  ].sort();
  const last = dates.at(-1) ?? null;
  if (dates.length < 2)
    return {
      orders: dates.length,
      medianIntervalDays: null,
      lastOrderOn: last,
      usualNextOn: null,
      confidence: "none",
      status: "insufficient_history",
      label: `${dates.length} recorded order${dates.length === 1 ? "" : "s"}; not enough history to describe a reorder pattern.`,
    };
  const gaps = dates
    .slice(1)
    .map((d, i) => daysBetween(dates[i], d))
    .sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median =
    gaps.length % 2 ? gaps[mid] : Math.round((gaps[mid - 1] + gaps[mid]) / 2);
  const next = addDays(last as string, median);
  const confidence = dates.length < 3 ? "low" : "recorded_pattern";
  const status =
    asOf > next
      ? "past_usual"
      : daysBetween(asOf, next) <= windowDays
        ? "due_soon"
        : "not_yet";
  return {
    orders: dates.length,
    medianIntervalDays: median,
    lastOrderOn: last,
    usualNextOn: next,
    confidence,
    status,
    label:
      `Reorders about every ${median} days (median of ${gaps.length} gap${gaps.length === 1 ? "" : "s"} between ${dates.length} orders); ` +
      `usual next order around ${next}. ${confidence === "low" ? "Low confidence: fewer than 3 orders. " : ""}` +
      "Based on this buyer's recorded history only; not a demand forecast.",
  };
}

type Work = {
  position: BuyerPosition;
  overdueLines: OverdueLine[];
  evidence: string[];
  holds: string[];
  maxDaysOverdue: number;
};

function position(snapshot: FollowupSnapshot, buyer: WholesaleBuyer): Work {
  const { asOf, access } = snapshot;
  const caveats: string[] = [];
  const evidence: string[] = [`buyer:${buyer.id}`];
  const holds: string[] = [];
  const overdueLines: OverdueLine[] = [];
  let maxDaysOverdue = 0;
  const views: InvoiceView[] = [];
  let outstanding = 0,
    overdue = 0,
    held = 0,
    unallocated = 0;

  if (access.receivables) {
    const invoices = snapshot.invoices
      .filter((i) => i.buyerId === buyer.id && i.status !== "cancelled")
      .sort(byId);
    const ids = new Set(invoices.map((i) => i.id));
    for (const pay of snapshot.payments
      .filter((p) => p.buyerId === buyer.id)
      .sort(byId)) {
      if (!isMoney(pay.amountPaise)) {
        holds.push(`Payment ${pay.id} has an invalid amount.`);
        evidence.push(`payment:${pay.id}`);
      } else if (!pay.invoiceId || !ids.has(pay.invoiceId)) {
        unallocated += pay.amountPaise;
        evidence.push(`payment:${pay.id}`);
      }
    }
    // A payment recorded against this buyer's invoice under another buyer is a conflict, never applied.
    for (const pay of snapshot.payments.filter(
      (p) => p.buyerId !== buyer.id && p.invoiceId && ids.has(p.invoiceId),
    )) {
      holds.push(
        `Payment ${pay.id} is recorded for another buyer against invoice ${pay.invoiceId}.`,
      );
      evidence.push(`payment:${pay.id}`);
    }
    for (const inv of invoices) {
      evidence.push(`invoice:${inv.id}`);
      const applied = snapshot.payments
        .filter(
          (p) =>
            p.invoiceId === inv.id &&
            p.buyerId === buyer.id &&
            isMoney(p.amountPaise),
        )
        .reduce((s, p) => s + p.amountPaise, 0);
      const reasons: string[] = [];
      const validAmounts =
        isMoney(inv.totalPaise) &&
        (inv.returnedPaise == null || isMoney(inv.returnedPaise));
      const balance = validAmounts
        ? inv.totalPaise - (inv.returnedPaise ?? 0) - applied
        : 0;
      if (!validAmounts) reasons.push("invalid_amount");
      if (inv.status === "disputed") reasons.push("disputed");
      if (inv.accounting) {
        if (inv.accounting.status === "paid" && balance > 0)
          reasons.push("accounting_says_paid");
        if (inv.accounting.status !== "paid" && balance <= 0)
          reasons.push("accounting_says_due");
        if (
          isMoney(inv.accounting.balancePaise) &&
          inv.accounting.balancePaise !== balance &&
          inv.accounting.status !== "paid"
        )
          reasons.push("accounting_balance_differs");
      }
      if (balance < 0) reasons.push("overpaid_or_misapplied");
      let due = inv.dueDate;
      if (due !== null && !isIsoDate(due)) {
        caveats.push(
          `Invoice ${inv.number} has an unreadable due date; treated as not recorded.`,
        );
        due = null;
      }
      let state: InvoiceView["state"];
      let daysOverdue: number | null = null;
      if (reasons.length) state = "held_for_review";
      else if (balance === 0) state = "settled";
      else if (!due) state = "outstanding_no_due_date";
      else if (due < asOf) {
        state = "overdue";
        daysOverdue = daysBetween(due, asOf);
      } else state = "outstanding_not_overdue";
      if (balance > 0) outstanding += balance;
      if (state === "held_for_review") {
        held += Math.max(0, balance);
        holds.push(
          `Invoice ${inv.number}: ${reasons.map((r) => HOLD_TEXT[r] ?? r).join("; ")}.`,
        );
      }
      if (state === "overdue") {
        overdue += balance;
        maxDaysOverdue = Math.max(maxDaysOverdue, daysOverdue as number);
        overdueLines.push({
          number: inv.number,
          date: inv.date,
          dueDate: due as string,
          balancePaise: balance,
        });
      }
      views.push({
        invoiceId: inv.id,
        number: inv.number,
        balancePaise: balance,
        dueDate: due,
        daysOverdue,
        state,
        holdReasons: reasons,
      });
    }
    const undated = views.filter(
      (v) => v.state === "outstanding_no_due_date",
    ).length;
    if (undated)
      caveats.push(
        `${undated} outstanding invoice${undated === 1 ? " has" : "s have"} no recorded due date; outstanding, not overdue` +
          (buyer.credit?.days
            ? ` (credit terms of ${buyer.credit.days} days are not used to infer one).`
            : "."),
      );
    if (unallocated)
      caveats.push(
        "Payments recorded without an invoice allocation; they are not applied to any invoice.",
      );
  } else caveats.push("No permission to read customer receivables.");

  const limit =
    buyer.credit && isMoney(buyer.credit.limitPaise)
      ? buyer.credit.limitPaise
      : null;
  const used = access.receivables ? outstanding : null;
  if (access.receivables && limit === null)
    caveats.push("Credit limit not recorded.");
  let reorder: ReorderTiming | null = null;
  if (access.orders) {
    const orders = snapshot.orders
      .filter((o) => o.buyerId === buyer.id)
      .sort(byId);
    orders.forEach((o) => evidence.push(`order:${o.id}`));
    reorder = reorderTiming(
      orders.map((o) => o.date),
      asOf,
      snapshot.policy.reorderWindowDays ?? 7,
    );
  } else caveats.push("No permission to read order history.");

  overdueLines.sort((a, b) =>
    a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0,
  );
  return {
    position: {
      buyerId: buyer.id,
      name: buyer.name,
      outstandingPaise: access.receivables ? outstanding : null,
      overduePaise: access.receivables ? overdue : null,
      heldForReviewPaise: access.receivables ? held : null,
      unallocatedPaymentsPaise: access.receivables ? unallocated : null,
      credit: {
        limitPaise: limit,
        usedPaise: used,
        utilisation:
          limit && used !== null
            ? Math.round((used / limit) * 1000) / 1000
            : null,
        overLimit: limit !== null && used !== null ? used > limit : null,
        days: buyer.credit?.days ?? null,
      },
      invoices: views,
      reorder,
      caveats,
    },
    overdueLines,
    evidence,
    holds,
    maxDaysOverdue,
  };
}

export function buildFollowups(snapshot: FollowupSnapshot): FollowupResult {
  const { asOf, policy } = snapshot;
  const caveats: string[] = [];
  if (!isIsoDate(asOf))
    return {
      agent: "buyer-followup",
      merchantId: snapshot.merchantId,
      asOf,
      positions: [],
      followups: [],
      caveats: ["Report date is missing or invalid."],
      authorizedActions: [],
    };
  const captured = String(snapshot.capturedAt ?? "").slice(0, 10);
  const staleAfter = policy.staleAfterDays ?? 2;
  const stale =
    !isIsoDate(captured) || daysBetween(captured, asOf) > staleAfter;
  if (stale)
    caveats.push(
      `Snapshot is older than ${staleAfter} day(s); refresh before chasing any payment.`,
    );
  const cooldown = policy.contactCooldownDays ?? 7;
  const collection =
    policy.newCollection &&
    isIsoDate(policy.newCollection.launchedOn) &&
    policy.newCollection.launchedOn <= asOf
      ? policy.newCollection.title
      : null;

  const positions: BuyerPosition[] = [];
  const cases: Omit<FollowupCase, "rank">[] = [];
  for (const buyer of [...snapshot.buyers].sort(byId)) {
    const w = position(snapshot, buyer);
    const p = w.position;
    positions.push(p);
    const add = (
      kind: FollowupKind,
      priority: number,
      reasons: string[],
      draft: Draft | null,
    ) => {
      const evidence = [...new Set(w.evidence)].sort();
      cases.push({
        fingerprint: hash([
          "buyer-followup",
          snapshot.merchantId,
          buyer.id,
          kind,
        ]),
        revision: hash({
          kind,
          reasons,
          evidence,
          draft: draft?.text ?? null,
          asOf,
        }),
        buyerId: buyer.id,
        kind,
        priority,
        reasons,
        evidence,
        draft,
      });
    };
    const recent =
      isIsoDate(buyer.lastContactedOn) &&
      buyer.lastContactedOn <= asOf &&
      daysBetween(buyer.lastContactedOn, asOf) < cooldown
        ? buyer.lastContactedOn
        : null;

    const review = [...w.holds];
    if (p.credit.overLimit)
      review.push(
        "Credit used is above the recorded limit; staff decide before taking new orders on credit.",
      );
    if (review.length) add("review_flag", 90, review, null);

    const overdue = p.overduePaise ?? 0;
    if (overdue > 0) {
      const reasons = [
        `${w.overdueLines.length} invoice(s) past a recorded due date; oldest ${w.maxDaysOverdue} days overdue.`,
      ];
      let draft: Draft | null = paymentReminder(
        buyer,
        policy.businessName,
        w.overdueLines,
      );
      if (stale) {
        reasons.push("Held: snapshot is stale; refresh before sending.");
        draft = null;
      }
      if ((p.unallocatedPaymentsPaise ?? 0) > 0) {
        reasons.push(
          "Held: an unallocated payment is recorded; allocate it before chasing.",
        );
        draft = null;
      }
      if (recent)
        reasons.push(
          `Contacted on ${recent}; wait until the ${cooldown}-day gap has passed unless urgent.`,
        );
      add(
        "payment_reminder",
        60 + Math.min(30, Math.floor(w.maxDaysOverdue / 3)) - (recent ? 30 : 0),
        reasons,
        draft,
      );
    }

    // Marketing waits while money is overdue (unless policy allows), credit is over limit, an invoice is
    // held for review (e.g. disputed), or staff contacted the buyer recently.
    const marketingBlocked =
      buyer.noMarketing ||
      w.holds.length > 0 ||
      (!policy.nudgeWhileOverdue && overdue > 0) ||
      p.credit.overLimit === true ||
      recent !== null;
    const r = p.reorder;
    let nudged = false;
    if (
      r &&
      (r.status === "due_soon" || r.status === "past_usual") &&
      !marketingBlocked
    ) {
      const reasons = [
        r.label,
        r.status === "past_usual"
          ? "Past their usual reorder time."
          : "Usual reorder time is near.",
      ];
      add(
        "reorder_nudge",
        40 +
          (r.status === "past_usual" ? 10 : 0) -
          (r.confidence === "low" ? 10 : 0),
        reasons,
        reorderNudge(
          buyer,
          policy.businessName,
          r.lastOrderOn as string,
          daysBetween(r.lastOrderOn as string, asOf),
          collection,
        ),
      );
      nudged = true;
    }
    if (collection && !nudged && !marketingBlocked && r && r.orders > 0)
      add(
        "new_collection_note",
        20,
        [`New collection launched; buyer has ${r.orders} recorded order(s).`],
        newCollectionNote(buyer, policy.businessName, collection),
      );
  }

  const followups = cases
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        (a.buyerId < b.buyerId
          ? -1
          : a.buyerId > b.buyerId
            ? 1
            : a.kind < b.kind
              ? -1
              : 1),
    )
    .map((c, i) => ({ ...c, rank: i + 1 }));
  return {
    agent: "buyer-followup",
    merchantId: snapshot.merchantId,
    asOf,
    positions,
    followups,
    caveats,
    authorizedActions: [],
  };
}
