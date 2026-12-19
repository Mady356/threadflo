// Evaluation only. Translates permission-filtered courier, gateway and bank rows
// into Cash & Reconciliation inputs. Every match, shortfall and reference review
// is decided by the engine; this file only reads, translates and reports.
import * as settlementModule from "../../lib/intelligence/cash-reconciliation/settlement.ts";
import * as payoutModule from "../../lib/intelligence/cash-reconciliation/cod-payout.ts";

const { reconcileSettlement, formatPaise } =
  settlementModule.default ?? settlementModule;
const { readCodPayout } = payoutModule.default ?? payoutModule;

const tokens = (text) =>
  String(text ?? "")
    .toUpperCase()
    .match(/[A-Z0-9]+/g) ?? [];
const reference = (value) => (value ? tokens(value).join("") || null : null);
const paise = (value) =>
  Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
const money = (value) =>
  value === null ? "amount not reported" : formatPaise(value);
const remittanceReport = (source) =>
  source?.collections.find((col) =>
    ["remittanceRows", "remittances"].includes(col.name),
  )?.name;

// A statement upload, or the bank feed of a connected accounting system. Stale
// evidence stays readable as last known; `current` says whether an absent
// credit means anything. Nothing is read until both sides are located.
function bankEvidence(c) {
  for (const [kind, name] of [
    ["bank", "credits"],
    ["accounting", "bankFeed"],
  ]) {
    const known = c.find(kind);
    if (!known?.collections.some((col) => col.name === name)) continue;
    return { source: known, name, current: Boolean(c.source(kind)) };
  }
  const lost = ["bank", "accounting"].find((kind) => c.lost(kind));
  if (lost) c.source(lost);
  else c.caveats.add("source_missing:bank");
  return null;
}

// Other providers' references keep their credits from being offered as
// same-amount candidates. Optional evidence: an absent provider adds no caveat.
// `have` carries rows the caller already read.
function providerReferences(c, have) {
  const found = new Set();
  const collect = (kind, name, rows) => {
    const source = c.find(kind);
    if (!rows && source?.collections.some((col) => col.name === name))
      rows = c.rows(name, source);
    for (const row of rows ?? []) {
      const ref = reference(row.utr);
      if (ref) found.add(ref);
    }
  };
  collect("courier", remittanceReport(c.find("courier")), have.courier);
  collect("payment_gateway", "settlements", have.gateway);
  return found;
}

// The engine links a credit by settlement reference. A narration carries one
// only when exactly one provider-reported reference appears in it as a token.
function bankCredits(c, bank, references) {
  return c.read(bank.name, bank.source).map((row) => {
    const amount = paise(row.amount);
    if (amount === null || !row.date)
      c.gap("source_conflict:" + bank.source.id);
    const found = new Set(
      tokens(row.narration).filter((token) => references.has(token)),
    );
    return {
      statement_record: row.id,
      settlement_reference: found.size === 1 ? [...found][0] : null,
      amount_paise: amount,
      booked_at: row.date,
      correction_batch_id: null,
    };
  });
}

const observed = [
  "collected_paise",
  "awaiting_paise",
  "deduction_paise",
  "remittance_amount_paise",
  "payout_status",
  "processed_at",
  "bank_reference",
];
const installment = observed.filter(
  (field) => !["collected_paise", "awaiting_paise"].includes(field),
);
const same = (fields, a, b) => fields.every((field) => a[field] === b[field]);

// Mirrors saveCodAllocation in lib/server/cash-imports.ts, which remains the
// authority for imports: a repeat keeps the first evidence, only pending ->
// completed advances a record, and anything else is a contradiction (null).
function fold(current, incoming) {
  if (current.shipment_reference !== incoming.shipment_reference) return null;
  if (same(observed, current, incoming)) return current;
  if (
    current.collected_paise !== null &&
    incoming.collected_paise !== null &&
    current.collected_paise !== incoming.collected_paise
  )
    return null;
  if (
    current.payout_status === incoming.payout_status &&
    same(installment, current, incoming)
  )
    return current;
  if (
    current.payout_status === "completed" &&
    incoming.payout_status === "pending"
  ) {
    if (!current.prior_pending) return { ...current, prior_pending: incoming };
    return same(observed, current.prior_pending, incoming) ? current : null;
  }
  if (
    current.payout_status === "pending" &&
    incoming.payout_status === "completed"
  )
    return { ...incoming, prior_pending: current };
  return null;
}

// One allocation per remittance: both courier shapes report a remittance as a
// single installment covering its shipments. Rows are folded in import order.
function courierAllocations(c, courier, reported) {
  const states = new Map(),
    rows = new Map(),
    conflicting = new Set();
  const ordered = reported
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        String(a.row.importedAt ?? "").localeCompare(
          String(b.row.importedAt ?? ""),
        ) || a.index - b.index,
    );
  for (const { row, index } of ordered) {
    const remittance = row.remittance ?? row.id;
    if (!row.id || !remittance) c.gap("source_conflict:" + courier.source.id);
    rows.set(remittance, [...(rows.get(remittance) ?? []), row]);
    const shipments = [...(row.waybills ?? row.shipments ?? [])].sort();
    const incoming = {
      batch_id: remittance,
      remittance,
      allocation_id: remittance,
      shipment_reference: shipments.join("+") || remittance,
      collected_paise: paise(row.collected),
      awaiting_paise: paise(row.awaiting),
      deduction_paise: paise(row.deductions),
      remittance_amount_paise: paise(row.net),
      payout_status: ["completed", "pending"].includes(row.status)
        ? row.status
        : null,
      processed_at: row.processedAt ?? null,
      bank_reference: reference(row.utr),
      import_digest: row.digest ?? row.export ?? courier.source.observedAt,
      import_line: index + 1,
      import_name: row.fileName ?? row.export ?? null,
      record: row,
    };
    const current = states.get(remittance);
    const next = current ? fold(current, incoming) : incoming;
    if (next) states.set(remittance, next);
    else conflicting.add(remittance);
  }
  for (const remittance of conflicting) states.delete(remittance);
  // Listed by remittance so that file arrival order cannot reorder the answer.
  const byRemittance = (a, b) => a.localeCompare(b);
  return {
    allocations: [...states.values()].sort((a, b) =>
      byRemittance(a.batch_id, b.batch_id),
    ),
    rows,
    conflicting: [...conflicting].sort(byRemittance),
  };
}

function courierReport(c) {
  const known = c.find("courier");
  const name = remittanceReport(known);
  if (!known) c.source("courier");
  else if (!name) c.caveats.add("source_missing:courier");
  else {
    c.source("courier");
    return { source: known, name };
  }
  return null;
}

const count = (rows, ref) =>
  ref ? rows.filter((row) => row.reference === ref).length : 0;
const loose = (credits, expected) =>
  credits
    .filter(
      (credit) =>
        credit.settlement_reference === null &&
        credit.amount_paise === expected,
    )
    .map((credit) => credit.statement_record);
const review = (check) =>
  check.excluded
    .filter((item) => item.reason !== "unrelated")
    .map((item) => item.credit.statement_record);

export function codMatches(c) {
  const bank = bankEvidence(c);
  const courier = courierReport(c);
  if (!bank || !courier)
    return c.result(
      null,
      "COD receipts need a courier remittance report and bank credits. Nothing was matched.",
    );
  const reported = c.rows(courier.name, courier.source);
  const { allocations, rows, conflicting } = courierAllocations(
    c,
    courier,
    reported,
  );
  const credits = bankCredits(
    c,
    bank,
    providerReferences(c, { courier: reported }),
  );
  const citeCredit = (id) => c.cite(bank.name, { id }, bank.source);
  const answer = {
    matched: [],
    amountMismatch: [],
    ambiguous: [],
    pending: [],
    conflicting: [],
    unmatched: [],
    awaitingBankData: [],
  };
  for (const remittance of conflicting) {
    c.caveats.add("source_conflict:" + courier.source.id);
    for (const row of rows.get(remittance))
      c.cite(courier.name, row, courier.source);
    answer.conflicting.push({ remittance });
  }
  const batches = allocations.map((allocation) => {
    const payout = readCodPayout(allocation.batch_id, allocations);
    const completed = new Set(
      payout.installments
        .filter((row) => row.payout_status === "completed")
        .map((row) => row.bank_reference),
    );
    return {
      remittance: allocation.batch_id,
      payout,
      reference: completed.size === 1 ? [...completed][0] : null,
    };
  });
  const lines = [];
  for (const { remittance, payout, reference: ref } of batches) {
    for (const row of payout.installments) {
      c.cite(courier.name, row.record, courier.source);
      if (row.prior_pending)
        c.cite(courier.name, row.prior_pending.record, courier.source);
    }
    const check = reconcileSettlement(
      {
        id: remittance,
        settlement_reference: ref,
        reference_matches: count(batches, ref),
      },
      [],
      ref
        ? credits.filter((credit) => credit.settlement_reference === ref)
        : [],
      { expectedPaise: payout.expectedPaise, pendingOnly: payout.pendingOnly },
    );
    const linked = check.linked.map((credit) => credit.statement_record);
    linked.forEach(citeCredit);
    if (check.status === "matched") {
      answer.matched.push({ remittance, bankCredit: linked[0] });
      lines.push(remittance + " matched to " + linked.join(" and "));
    } else if (check.status === "discrepancy") {
      answer.amountMismatch.push({
        remittance,
        bankCredit: linked[0],
        expected: Number(check.expectedPaise),
        received: Number(check.actualPaise),
      });
      lines.push(
        `${remittance} expected ${money(check.expectedPaise)}, ${linked.join(" and ")} shows ${money(check.actualPaise)}`,
      );
    } else if (check.status === "awaiting_courier_payout") {
      const planned = payout.installments.every(
        (row) => row.remittance_amount_paise !== null,
      )
        ? payout.installments.reduce(
            (total, row) => total + Number(row.remittance_amount_paise),
            0,
          )
        : null;
      answer.pending.push({ remittance, amount: planned });
      lines.push(remittance + " is still with the courier");
    } else if (check.status === "reference_review") {
      const candidates = review(check);
      candidates.forEach(citeCredit);
      answer.ambiguous.push({ remittance, candidates });
      lines.push(remittance + " shares its bank reference and needs review");
    } else if (check.status === "awaiting_bank_evidence" && !bank.current) {
      answer.awaitingBankData.push({ remittance });
      lines.push(remittance + " awaits newer bank data");
    } else {
      // No credit carries this remittance's reference. An equal amount without
      // a reference is offered for review and never recorded as a match.
      const candidates =
        check.expectedPaise === null ? [] : loose(credits, check.expectedPaise);
      candidates.forEach(citeCredit);
      if (candidates.length) {
        answer.ambiguous.push({ remittance, candidates });
        lines.push(
          `${remittance} has no bank reference match; ${candidates.join(" and ")} carry the same amount`,
        );
      } else {
        answer.unmatched.push({ remittance });
        lines.push(remittance + " has no matching bank credit");
      }
    }
  }
  for (const { remittance } of answer.conflicting)
    lines.push(remittance + " is reported with contradictory values");
  return c.result(
    answer,
    lines.length
      ? lines.join(". ") + "."
      : "No courier remittances are recorded.",
  );
}

const unpaid = new Set(["created", "initiated"]);

export function gatewayPayouts(c) {
  const bank = bankEvidence(c);
  const known = c.find("payment_gateway");
  const listed = known?.collections.some((col) => col.name === "settlements");
  if (!known || listed) c.source("payment_gateway");
  else c.caveats.add("source_missing:payment_gateway");
  if (!bank || !listed)
    return c.result(
      null,
      "Payouts need gateway settlements and bank credits. Nothing was checked against the bank.",
    );
  const settlements = c.read("settlements", known).map((row) => {
    const amount = paise(row.amount);
    if (amount === null) c.gap("source_conflict:" + known.id);
    return { row, amount, reference: reference(row.utr) };
  });
  const credits = bankCredits(
    c,
    bank,
    providerReferences(c, { gateway: settlements.map((s) => s.row) }),
  );
  const citeCredit = (id) => c.cite(bank.name, { id }, bank.source);
  const answer = {
    matched: [],
    notInBank: [],
    notYetPaidOut: [],
    awaitingBankData: [],
    amountMismatch: [],
    needsReview: [],
  };
  const processed = settlements.filter((s) => s.row.status === "processed");
  const lines = [];
  for (const { row, amount, reference: ref } of settlements) {
    const settlement = row.id,
      value = Number(amount);
    c.cite("settlements", row, known);
    if (unpaid.has(row.status)) {
      answer.notYetPaidOut.push({ settlement, amount: value });
      lines.push(settlement + " is not paid out yet");
      continue;
    }
    if (row.status !== "processed") {
      // A failed or reversed payout is the provider's exception, not a bank gap.
      answer.needsReview.push({ settlement, status: String(row.status) });
      lines.push(settlement + " needs review with the gateway");
      continue;
    }
    // The gateway reports its payout net of fees and refunds.
    const check = reconcileSettlement(
      {
        id: settlement,
        settlement_reference: ref,
        reference_matches: count(processed, ref),
      },
      [
        {
          kind: "capture",
          source_reference: settlement,
          amount_paise: amount,
          order_id: null,
        },
      ],
      ref
        ? credits.filter((credit) => credit.settlement_reference === ref)
        : [],
    );
    const linked = check.linked.map((credit) => credit.statement_record);
    linked.forEach(citeCredit);
    if (check.status === "matched") {
      answer.matched.push({ settlement, bankCredit: linked[0] });
      lines.push(settlement + " reached the bank as " + linked.join(" and "));
    } else if (check.status === "discrepancy") {
      answer.amountMismatch.push({
        settlement,
        bankCredit: linked[0],
        expected: value,
        received: Number(check.actualPaise),
      });
      lines.push(
        `${settlement} expected ${money(amount)}, ${linked.join(" and ")} shows ${money(check.actualPaise)}`,
      );
    } else if (check.status === "reference_review") {
      const candidates = review(check);
      candidates.forEach(citeCredit);
      answer.needsReview.push({ settlement, candidates });
      lines.push(settlement + " shares its bank reference and needs review");
    } else if (!bank.current) {
      answer.awaitingBankData.push({ settlement, amount: value });
      lines.push(settlement + " awaits newer bank data");
    } else {
      const candidates = loose(credits, amount);
      candidates.forEach(citeCredit);
      if (candidates.length) {
        answer.needsReview.push({ settlement, candidates });
        lines.push(
          `${settlement} has no bank reference match; ${candidates.join(" and ")} carry the same amount`,
        );
      } else {
        answer.notInBank.push({ settlement, amount: value });
        lines.push(settlement + " has not reached the bank");
      }
    }
  }
  return c.result(
    answer,
    lines.length
      ? lines.join(". ") + "."
      : "No gateway settlements are recorded.",
  );
}
