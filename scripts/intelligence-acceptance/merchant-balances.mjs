// Evaluation only. Translates permission-filtered invoice, accounting and
// karigar rows into the Receivables and Karigar balance engines. Every balance,
// duplicate, conflict and caveat is decided by the engine; this file only
// locates sources, reads, translates and reports. Phone numbers and other
// contact fields are never passed to an engine.
import * as receivablesModule from "../../lib/intelligence/receivables/balances.ts";
import * as karigarModule from "../../lib/intelligence/karigar/balances.ts";

const { customerReceivables } = receivablesModule.default ?? receivablesModule;
const { karigarBalances } = karigarModule.default ?? karigarModule;

const has = (source, name) =>
  Boolean(source?.collections.some((col) => col.name === name));
const domainOf = (source, name) =>
  source.collections.find((col) => col.name === name)?.domain;
const citations = (c, ids) => {
  for (const id of ids) {
    const [source, collection, ...rest] = id.split("/");
    c.cite(collection, { id: rest.join("/") }, { id: source });
  }
};
// Reads rows unchanged so that the engine sees repeats and contradictions.
function readable(c, source, name) {
  if (!has(source, name)) return null;
  const domain = domainOf(source, name);
  if (!c.permitted(domain)) {
    c.caveats.add("permission:" + domain);
    return null;
  }
  return c.rows(name, source);
}
function finish(c, result, answer) {
  citations(c, result.evidence);
  for (const code of result.caveats) c.caveats.add(code);
  return c.result(
    result.status === "withheld" ? null : answer,
    result.lines.join(" "),
  );
}

function localDate(c) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: c.business.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(c.now));
}

export function customerBalances(c) {
  const native = c.native;
  const invoices = readable(c, native, "invoices");
  if (!invoices) c.gap("source_missing:" + native.id);
  const customers = readable(c, native, "customers") ?? [];
  const known = c.find("accounting");
  let accounting = null;
  if (known && has(known, "invoices")) {
    const permitted = c.permitted(domainOf(known, "invoices"));
    accounting = {
      source: known.id,
      collection: "invoices",
      connection: "connected",
      permitted,
      domain: domainOf(known, "invoices"),
      observedAt: known.observedAt,
      maxAgeHours: known.maxAgeHours ?? null,
      invoices: permitted
        ? c.rows("invoices", known).map((row) => ({
            id: row.id,
            number: row.number ?? null,
            status: row.status ?? null,
            balance: row.balance,
            paidOn: row.paidOn ?? null,
          }))
        : [],
    };
  } else if (c.lost("accounting")) {
    accounting = {
      source: c.disconnected.find((row) => row.kind === "accounting").id,
      collection: "invoices",
      connection: "disconnected",
      permitted: false,
      domain: "cash",
      observedAt: null,
      maxAgeHours: null,
      invoices: [],
    };
  }
  const result = customerReceivables({
    asOf: c.business.asOf,
    today: localDate(c),
    native: {
      source: native.id,
      collection: "invoices",
      invoices: invoices.map((row) => ({
        id: row.id,
        number: row.number ?? null,
        customer: row.customer ?? null,
        total: row.total,
        returned: row.returned,
        paid: row.paid,
        dueOn: row.dueOn ?? row.dueDate ?? null,
        status: row.status ?? null,
      })),
      // Only the ID and display name: contact fields never reach the engine.
      customers: customers.map((row) => ({ id: row.id, name: row.name })),
    },
    accounting,
  });
  return finish(c, result, {
    owing: result.owing.map((row) => ({
      customer: row.customer,
      name: row.name,
      amount: Number(row.amountPaise),
      overdue: Number(row.overduePaise),
      invoices: row.invoices,
    })),
    conflicting: result.conflicting.map((row) => ({
      customer: row.customer,
      name: row.name,
      invoices: row.invoices.map((i) => ({
        invoice: i.invoice,
        threadflo: Number(i.threadfloPaise),
        accounting:
          i.accountingPaise === null ? null : Number(i.accountingPaise),
      })),
    })),
    credits: result.credits.map((row) => ({
      customer: row.customer,
      amount: Number(row.creditPaise),
    })),
  });
}

const money = (rows) =>
  rows?.map((row) => ({
    id: row.id,
    worker: row.worker,
    amount: row.amount,
    at: row.at ?? null,
    kind: row.kind ?? null,
  })) ?? null;

export function workerBalances(c) {
  const native = c.native;
  const collections = {
    workers: "workers",
    jobs: "productionJobs",
    receipts: "productionReceipts",
    payments: "workerPayments",
    advances: "workerAdvances",
  };
  const jobs = readable(c, native, collections.jobs);
  const receipts = readable(c, native, collections.receipts);
  if (!jobs || !receipts) c.gap("source_missing:" + native.id);
  const result = karigarBalances({
    source: native.id,
    collections,
    // Only the ID and display name: phone numbers never reach the engine.
    workers: (readable(c, native, collections.workers) ?? []).map((row) => ({
      id: row.id,
      name: row.name,
    })),
    jobs: jobs.map((row) => ({
      id: row.id,
      worker: row.worker ?? null,
      quantity: row.quantity,
      rate: row.rate,
      status: row.status ?? null,
    })),
    receipts: receipts.map((row) => ({
      id: row.id,
      job: row.job,
      quantity: row.quantity,
      at: row.at ?? null,
    })),
    payments: money(readable(c, native, collections.payments)),
    advances: money(readable(c, native, collections.advances)),
  });
  return finish(c, result, {
    workers: result.workers.map((row) => ({
      worker: row.worker,
      name: row.name,
      balance: row.balancePaise === null ? null : Number(row.balancePaise),
      holdsUnadjustedAdvance: row.holdsUnadjustedAdvance,
    })),
  });
}
