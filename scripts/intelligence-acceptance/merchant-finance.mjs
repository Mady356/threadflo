// Read-only translation of owner questions into Cash settlement checks and
// scoped Sales / Production ledgers. All monetary inputs are integer paise.
import * as cash from "../../lib/intelligence/cash-reconciliation/settlement.ts";
import * as cod from "../../lib/intelligence/cash-reconciliation/cod-payout.ts";
const { reconcileSettlement, formatPaise } = cash.default ?? cash;
const { readCodPayout } = cod.default ?? cod;

function checked(c, source, valid) {
  if (!valid) c.fail("source_conflict:" + source.id);
}
function units(c, source, value) {
  checked(c, source, Number.isSafeInteger(value) && value >= 0);
  return value;
}
function identifier(c, source, value) {
  checked(c, source, typeof value === "string" && value.trim().length > 0);
  return value;
}
function group(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const k = key(row);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
  }
  return map;
}
const has = (source, name) =>
  source?.collections.some((col) => col.name === name);
const canonical = (value) =>
  typeof value === "string" ? value.trim().toUpperCase() : "";
function reference(row, ref) {
  if (!ref) return false;
  if (row.utr != null) return canonical(row.utr) === ref;
  // A substring of a longer bank reference is not corroboration.
  const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?:^|[^A-Z0-9])" + escaped + "(?:$|[^A-Z0-9])").test(
    canonical(row.narration),
  );
}

function courierBatches(c, source, name) {
  const rows = c.ledger(name, source, { observations: true });
  const batches = [];
  for (const [id, history] of group(rows, (row) =>
    identifier(c, source, name === "remittances" ? row.id : row.remittance),
  )) {
    // A repeated import has a new row ID but the same remittance and facts.
    // Compare all economic fields, never discard a changed completed value.
    const completed = history.filter((r) => r.status === "completed");
    const current = completed.length ? completed : history;
    const row = current[0];
    for (const observation of history) identifier(c, source, observation.id);
    const amount = row.net ?? (row.status === "pending" ? row.awaiting : null);
    const shipmentKey = (r) =>
      JSON.stringify([...(r.shipments ?? r.waybills ?? [])].sort());
    const signature = (r) =>
      JSON.stringify([
        r.net,
        r.deductions,
        r.awaiting,
        canonical(r.utr),
        r.processedAt,
      ]);
    const conflict =
      history.some(
        (r) =>
          !r.id ||
          !["completed", "pending"].includes(r.status) ||
          shipmentKey(r) !== shipmentKey(row) ||
          r.collected !== row.collected,
      ) ||
      current.some((r) => signature(r) !== signature(row)) ||
      !Number.isSafeInteger(amount) ||
      amount < 0 ||
      (row.deductions != null &&
        units(c, source, row.collected) - units(c, source, row.deductions) !==
          amount);
    if (conflict) {
      for (const r of history) c.cite(name, r, source);
      const values = [
        ...new Set(history.map((r) => r.net).filter(Number.isSafeInteger)),
      ];
      batches.push({
        id,
        conflict: true,
        values,
        refs: history.map((r) => canonical(r.utr)),
      });
      continue;
    }
    c.cite(name, row, source);
    // The fixture exports one aggregate per remittance, even for many AWBs.
    // Pass one net allocation, without multiplying by the number of shipments.
    const payout = readCodPayout(id, [
      {
        batch_id: id,
        remittance: id,
        allocation_id: row.id,
        shipment_reference: id,
        collected_paise: String(units(c, source, row.collected)),
        awaiting_paise:
          row.awaiting == null ? null : String(units(c, source, row.awaiting)),
        deduction_paise: row.deductions == null ? null : String(row.deductions),
        remittance_amount_paise: row.net == null ? null : String(row.net),
        payout_status: row.status,
        processed_at: row.processedAt ?? null,
        bank_reference: row.utr,
        import_digest: row.digest ?? row.id,
        import_line: 1,
        import_name: null,
      },
    ]);
    batches.push({
      id,
      amount,
      ref: canonical(row.utr),
      pending: payout.pendingOnly,
      payout,
    });
  }
  return batches;
}

function gatewayBatches(c, source) {
  return c.ledger("settlements", source).map((row) => {
    checked(
      c,
      source,
      ["created", "pending", "processed"].includes(row.status),
    );
    c.cite("settlements", row, source);
    return {
      id: row.id,
      ref: canonical(row.utr),
      amount: units(c, source, row.amount),
      pending: row.status !== "processed",
    };
  });
}

// A statement credit cannot prove both a gateway payment and a courier payout.
// Only use the other feed to reserve references, never to infer amounts.
function otherReferences(c, source) {
  const refs = new Set();
  for (const other of c.sources.connected) {
    if (other.id === source.id) continue;
    const names =
      other.kind === "payment_gateway"
        ? ["settlements"]
        : other.kind === "courier"
          ? ["remittances", "remittanceRows"]
          : [];
    for (const name of names.filter((n) => has(other, n))) {
      for (const row of c.ledger(name, other, { observations: true })) {
        if (canonical(row.utr)) refs.add(canonical(row.utr));
      }
    }
  }
  return [...refs];
}

function settlementReport(c, isCod) {
  const kind = isCod ? "courier" : "payment_gateway";
  const source = c.source(kind);
  const banks = c.sources.connected.filter(
    (s) => s.kind === "bank" || (s.kind === "accounting" && has(s, "bankFeed")),
  );
  const providers = c.sources.connected.filter((s) => s.kind === kind);
  const ambiguous =
    banks.length > 1 ? banks : providers.length > 1 ? providers : null;
  if (ambiguous)
    c.fail("source_conflict:" + ambiguous.map((s) => s.id).join("|"));
  const bank = banks[0];
  const fresh = c.source(
    bank?.kind ??
      (c.sources.disconnected.some((d) => d.kind === "accounting")
        ? "accounting"
        : "bank"),
  );
  if (!source || !bank)
    return c.result(
      null,
      "Both payout records and a bank statement are needed.",
    );
  // Only positive historical evidence may survive a stale statement.
  if (!fresh && !(Date.parse(bank.observedAt) <= c.now))
    return c.result(null, "Invalid statement date.");
  const creditName = bank.kind === "bank" ? "credits" : "bankFeed";
  const credits = c.ledger(creditName, bank);
  for (const row of credits) {
    units(c, bank, row.amount);
    checked(c, bank, Date.parse(row.date) <= Date.parse(bank.observedAt));
  }
  if (isCod && has(source, "remittances") && has(source, "remittanceRows"))
    c.fail("source_conflict:" + source.id);
  const batches = isCod
    ? courierBatches(
        c,
        source,
        has(source, "remittances") ? "remittances" : "remittanceRows",
      )
    : gatewayBatches(c, source);
  const report = isCod
    ? {
        matched: [],
        amountMismatch: [],
        ambiguous: [],
        pending: [],
        conflicting: [],
        unmatched: [],
        awaitingBankData: [],
      }
    : { matched: [], notInBank: [], notYetPaidOut: [], awaitingBankData: [] };
  const text = fresh ? [] : ["Last bank evidence " + bank.observedAt + "."];
  const refs = [
    ...batches.flatMap((b) => b.refs ?? [b.ref]),
    ...otherReferences(c, source),
  ].filter(Boolean);
  const owners = group(refs, (r) => r);
  const claims = group(
    credits.flatMap((row) =>
      [...owners.keys()]
        .filter((ref) => reference(row, ref))
        .map((ref) => ({ row, ref })),
    ),
    (x) => x.row.id,
  );
  for (const b of batches) {
    const key = isCod ? { remittance: b.id } : { settlement: b.id };
    const entry = isCod ? key : { ...key, amount: b.amount };
    if (b.conflict) {
      c.caveats.add("source_conflict:" + source.id);
      report.conflicting.push(key);
      text.push(
        b.id +
          " conflicting reports " +
          b.values.map(formatPaise).join(" / ") +
          ".",
      );
      continue;
    }
    if (b.pending) {
      report[isCod ? "pending" : "notYetPaidOut"].push({
        ...key,
        amount: b.amount,
      });
      text.push(b.id + " pending " + formatPaise(b.amount) + ".");
      continue;
    }
    const matches = credits.filter((row) => reference(row, b.ref));
    const candidates = b.ref
      ? matches
      : credits.filter((row) => row.amount === b.amount && !claims.has(row.id));
    for (const row of candidates) c.cite(creditName, row, bank);
    const shared =
      owners.get(b.ref)?.length > 1 ||
      matches.some((row) => claims.get(row.id)?.length > 1);
    if (shared || matches.length > 1 || !b.ref) {
      if (!isCod || shared || matches.length > 1)
        c.caveats.add("source_conflict:" + source.id + "|" + bank.id);
      if (candidates.length || shared || !isCod) {
        (report.ambiguous ??= []).push({
          ...key,
          candidates: candidates.map((r) => r.id).sort(),
        });
        text.push(b.id + " needs reference review. No verified match.");
        continue;
      }
    }
    const check = reconcileSettlement(
      {
        id: b.id,
        settlement_reference: b.ref || null,
        reference_matches: owners.get(b.ref)?.length ?? 0,
      },
      isCod
        ? []
        : [
            {
              kind: "capture",
              source_reference: b.id,
              amount_paise: String(b.amount),
              order_id: null,
            },
          ],
      matches.map((row) => ({
        statement_record: row.id,
        settlement_reference: b.ref,
        amount_paise: String(row.amount),
        booked_at: row.date,
        correction_batch_id: null,
      })),
      b.payout,
    );
    if (check.status === "matched") {
      report.matched.push({
        ...key,
        bankCredit: check.linked[0].statement_record,
      });
      text.push(
        b.id +
          " matches " +
          check.linked[0].statement_record +
          " for " +
          formatPaise(check.actualPaise) +
          ".",
      );
    } else if (check.status === "discrepancy") {
      (report.amountMismatch ??= []).push({
        ...key,
        bankCredit: check.linked[0].statement_record,
        expected: Number(check.expectedPaise),
        received: Number(check.actualPaise),
      });
      text.push(
        b.id +
          " expected " +
          formatPaise(check.expectedPaise) +
          ", credited " +
          formatPaise(check.actualPaise) +
          ".",
      );
    } else {
      checked(c, source, check.status === "awaiting_bank_evidence");
      report[
        fresh ? (isCod ? "unmatched" : "notInBank") : "awaitingBankData"
      ].push(entry);
      text.push(
        b.id +
          " " +
          formatPaise(b.amount) +
          (fresh ? " has no matching credit." : " awaits current bank data."),
      );
    }
  }
  return c.result(report, text.join(" ") || "No reported transfers.");
}

function receivables(c) {
  const invoices = c.ledger("invoices");
  const books = c.source("accounting", true);
  const text = [];
  let external = [];
  if (books && has(books, "invoices")) {
    if (c.permitted("cash")) external = c.ledger("invoices", books);
    else c.caveats.add("permission:cash");
  } else if (books) c.caveats.add("source_missing:" + books.id);
  if (!books && c.find("accounting"))
    text.push("Last accounting sync " + c.find("accounting").observedAt + ".");
  if (c.caveats.size)
    text.push(
      "Only native balances are shown. Payments recorded elsewhere were not checked.",
    );
  const remote = group(external, (r) => identifier(c, books, r.number));
  const owing = [],
    conflicting = [];
  for (const [customer, rows] of group(invoices, (r) =>
    identifier(c, c.native, r.customer),
  )) {
    let disputed = false,
      total = 0;
    for (const row of rows) {
      c.cite("invoices", row);
      const due = units(c, c.native, row.total) - units(c, c.native, row.paid);
      total = units(c, c.native, total + units(c, c.native, due));
      for (const other of remote.get(row.id) ?? []) {
        c.cite("invoices", other, books);
        if (units(c, books, other.balance) !== due) {
          disputed = true;
          c.caveats.add("source_conflict:" + c.native.id + "|" + books.id);
          text.push(
            customer +
              " " +
              row.id +
              " disputed. Native " +
              formatPaise(due) +
              ", accounting " +
              formatPaise(other.balance) +
              ".",
          );
        }
      }
    }
    if (disputed) conflicting.push({ customer });
    else if (total) {
      owing.push({ customer, amount: total });
      text.push(customer + " owes " + formatPaise(total) + ".");
    }
  }
  return c.result(
    { owing, conflicting },
    text.join(" ") || "No recorded customer dues.",
  );
}

function workerBalances(c) {
  const jobs = new Map(c.ledger("productionJobs").map((job) => [job.id, job]));
  const balances = new Map();
  const received = new Map();
  const add = (worker, delta) => {
    identifier(c, c.native, worker);
    const value = (balances.get(worker) ?? 0) + delta;
    checked(c, c.native, Number.isSafeInteger(value));
    balances.set(worker, value);
  };
  for (const receipt of c.ledger("productionReceipts")) {
    const job = jobs.get(receipt.job);
    checked(c, c.native, job);
    const pieces = units(c, c.native, receipt.quantity);
    const total = (received.get(job.id) ?? 0) + pieces;
    checked(c, c.native, total <= units(c, c.native, job.quantity));
    received.set(job.id, total);
    add(job.worker, units(c, c.native, pieces * units(c, c.native, job.rate)));
    c.cite("productionJobs", job);
    c.cite("productionReceipts", receipt);
  }
  const advances = new Set();
  for (const name of ["workerPayments", "workerAdvances"]) {
    if (name === "workerAdvances" && !has(c.native, name)) {
      c.caveats.add("source_missing:workerAdvances");
      continue;
    }
    for (const row of c.ledger(name)) {
      add(row.worker, -units(c, c.native, row.amount));
      if (name === "workerAdvances" && row.amount) advances.add(row.worker);
      c.cite(name, row);
    }
  }
  const workers = Array.from(balances, ([worker, balance]) => ({
    worker,
    balance,
  }));
  const text = workers
    .map(
      ({ worker, balance }) =>
        worker +
        " " +
        formatPaise(balance) +
        (balance < 0
          ? advances.has(worker)
            ? " (unadjusted advance)"
            : " (overpayment for review)"
          : ""),
    )
    .join(", ");
  return c.result(
    { workers },
    (text || "No recorded worker balances.") +
      (has(c.native, "workerAdvances") ? "" : " Balances exclude advances."),
  );
}

export function financeAnswer(c, intent) {
  if (intent === "cod" || intent === "payout")
    return settlementReport(c, intent === "cod");
  if (!c.source("operations"))
    return c.result(null, "Current business records unavailable.");
  return intent === "worker" ? workerBalances(c) : receivables(c);
}
