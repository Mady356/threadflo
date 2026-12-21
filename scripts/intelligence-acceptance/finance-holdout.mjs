// Standalone synthetic experiment. No development businesses, labels, oracle,
// question file or matching logic. Construct the expected ledgers first, then
// encode the transactions and shuffle the evidence passed to the adapter.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { createTools } from "./harness.mjs";

const seed =
  process.argv[2] === "fresh"
    ? randomBytes(4).readUInt32LE()
    : Number(process.argv[2]);
if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
  throw Error(
    "Pass fresh or an unsigned 32-bit seed, followed by an output path",
  );
let state = seed;
function draw(n) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return Math.floor((state / 4294967296) * n);
}
const pick = (array) => array[draw(array.length)];
const id = (prefix) => prefix + (10000 + draw(90000000));
const amount = () => 1000 + draw(1600000);
const col = (records, domain = "cash") => ({ domain, records });
const sync = "2026-10-23T09:00:00Z";
const old = "2026-10-10T09:00:00Z";
const feed = (kind, collections, stale = false) => ({
  kind,
  observedAt: stale ? old : sync,
  maxAgeHours: 24,
  collections,
});
const prompts = {
  cod: [
    "Reconcile my cash on delivery remittances.",
    "Check which COD transfers cleared.",
    "Match courier COD deposits against the statement.",
  ],
  gateway: [
    "Did our gateway settlements hit the bank?",
    "Reconcile the payment gateway payouts.",
    "Check Razorpay transfers against bank credits.",
  ],
  customers: [
    "Which invoices are still due from customers?",
    "Show outstanding customer balances.",
    "Who owes us money?",
  ],
  workers: [
    "List the karigar balances after advances.",
    "What do we owe our pieceworkers?",
    "Calculate worker dues.",
  ],
};
const cases = [];
for (const [family, questions] of Object.entries(prompts))
  for (let i = 0; i < 12; i++) {
    const sources = {},
      privateMark = id("private-");
    const business = {
      id: id("merchant"),
      name: "Synthetic workshop",
      timezone: "Asia/Kolkata",
      asOf: "2026-10-23T12:00:00Z",
      sources,
    };
    const actor = {
      id: id("staff"),
      role: "owner",
      domains: ["production", "cash", "sales", "inventory"],
    };
    const required =
      family === "customers"
        ? "sales"
        : family === "workers"
          ? "production"
          : "cash";
    const denied = i === 11;
    if (denied) {
      actor.domains = actor.domains.filter((x) => x !== required);
      actor.role = "staff";
    }
    const ops = id("shop"),
      bank = id("books"),
      provider = id("external");
    const citations = [],
      gaps = [];
    let expected, scenario;
    if (family === "cod" || family === "gateway") {
      const cod = family === "cod",
        stale = i === 5,
        missing = i === 10;
      const ref = id("UTR"),
        net = amount(),
        primary = id("transfer"),
        credit = id("credit");
      const pending = id("wait"),
        pendingAmount = amount();
      const feedRows = i % 2 === 0;
      const entries = [];
      const key = cod ? "remittance" : "settlement";
      const active = { [key]: primary },
        linked = { ...active, bankCredit: credit };
      const credits = [
        {
          id: id("decoy"),
          date: "2026-10-08",
          amount: net,
          narration: "NEFT-" + ref + "99 " + privateMark,
        },
      ];
      const sourceRows = cod ? "remittances" : "settlements";
      const bankRows = feedRows ? "bankFeed" : "credits";
      const cleared = [0, 1, 2, 3, 6, 7, 8, 9, 11].includes(i);
      const conflict = cod && i === 8;
      const short = cod && i === 6;
      const noRef = cod && i === 7;
      scenario = denied
        ? "denied"
        : missing
          ? "missing bank"
          : stale
            ? "stale bank"
            : conflict
              ? "conflict"
              : short
                ? "short credit"
                : noRef
                  ? "reference absent"
                  : cleared
                    ? "cleared and pending"
                    : "absent credit";
      const received = net - (short ? 37 : 0);
      if (cleared)
        credits.push({
          id: credit,
          date: "2026-10-08",
          amount: received,
          narration: "IMPS/" + ref.toLowerCase() + "/" + privateMark,
        });
      if (cod) {
        expected = {
          matched: [],
          amountMismatch: [],
          ambiguous: [],
          pending: [{ remittance: pending, amount: pendingAmount }],
          conflicting: [],
          unmatched: [],
          awaitingBankData: [],
        };
        if (conflict) {
          expected.conflicting.push(active);
          gaps.push("source_conflict:" + provider);
        } else if (short)
          expected.amountMismatch.push({ ...linked, expected: net, received });
        else if (noRef)
          expected.ambiguous.push({
            ...active,
            candidates: credits.map((r) => r.id).sort(),
          });
        else if (cleared) expected.matched.push(linked);
        else expected[stale ? "awaitingBankData" : "unmatched"].push(active);
        const fee = draw(500);
        const transfer = {
          id: primary,
          shipments: [id("awb")],
          net,
          collected: net + fee,
          deductions: fee,
          utr: noRef ? null : ref,
          status: "completed",
          processedAt: "2026-10-08",
        };
        entries.push(transfer, {
          id: pending,
          status: "pending",
          net: pendingAmount,
          collected: pendingAmount,
          deductions: 0,
          utr: null,
          processedAt: null,
          shipments: [id("awb")],
        });
        if (conflict)
          entries.push({ ...transfer, net: net + 3, collected: net + fee + 3 });
        if (i === 3) entries.push({ ...transfer });
      } else {
        expected = {
          matched: [],
          notInBank: [],
          notYetPaidOut: [{ settlement: pending, amount: pendingAmount }],
          awaitingBankData: [],
        };
        if (cleared) expected.matched.push(linked);
        else
          expected[stale ? "awaitingBankData" : "notInBank"].push({
            ...active,
            amount: net,
          });
        entries.push(
          {
            id: primary,
            status: "processed",
            amount: net,
            utr: ref,
            settledAt: "2026-10-08",
          },
          {
            id: pending,
            status: "created",
            amount: pendingAmount,
            utr: null,
            settledAt: null,
          },
        );
      }
      sources[provider] = feed(cod ? "courier" : "payment_gateway", {
        [sourceRows]: col(entries),
      });
      if (missing) {
        business.disconnected = [{ id: bank, kind: "bank" }];
        expected = null;
        gaps.push("source_missing:" + bank);
      } else {
        if (stale) gaps.push("source_stale:" + bank);
        if (i === 2) credits.push({ ...credits.at(-1) });
        sources[bank] = feed(
          feedRows ? "accounting" : "bank",
          { [bankRows]: col(credits) },
          stale,
        );
        citations.push([provider, sourceRows, primary]);
        if (cleared && !conflict && !noRef)
          citations.push([bank, bankRows, credit]);
      }
    } else if (family === "customers") {
      const a = id("client"),
        b = id("other"),
        one = amount(),
        two = amount(),
        part = amount(),
        debt = amount();
      const conflict = i % 3 === 0,
        missing = i === 4,
        stale = i === 5;
      scenario = denied
        ? "denied"
        : missing
          ? "disconnected"
          : stale
            ? "stale books"
            : conflict
              ? "disputed"
              : "aggregate";
      expected = {
        owing: [{ customer: a, amount: one + two }],
        conflicting: [],
      };
      if (conflict) {
        expected.conflicting.push({ customer: b });
        gaps.push("source_conflict:" + ops + "|" + bank);
      } else expected.owing.push({ customer: b, amount: debt });
      const invoices = [
        { id: id("bill"), customer: a, total: one + part, paid: part },
        { id: id("bill"), customer: a, total: two, paid: 0 },
        { id: id("bill"), customer: b, total: debt, paid: 0 },
      ];
      const ledger = [one, two, conflict || stale ? 0 : debt].map(
        (balance, j) => ({
          id: id("remote"),
          number: invoices[j].id,
          balance,
          status: balance ? "unpaid" : "paid",
        }),
      );
      if (i % 2) invoices.push({ ...invoices[0] });
      sources[ops] = feed("operations", {
        invoices: col(invoices, "sales"),
        customers: col(
          [
            { id: a, phone: privateMark },
            { id: b, phone: privateMark },
          ],
          "sales",
        ),
      });
      if (missing) {
        business.disconnected = [{ id: bank, kind: "accounting" }];
        gaps.push("source_missing:" + bank);
      } else {
        sources[bank] = feed("accounting", { invoices: col(ledger) }, stale);
        if (stale) gaps.push("source_stale:" + bank);
      }
      citations.push([ops, "invoices", invoices[0].id]);
      if (conflict) citations.push([bank, "invoices", ledger[2].id]);
    } else {
      const a = id("artisan"),
        b = id("other"),
        job = id("job"),
        job2 = id("job"),
        rate = amount(),
        rate2 = amount(),
        qty = 3 + draw(8);
      const due = 1 + draw(rate),
        excess = 1 + draw(rate2);
      expected = {
        workers: [
          { worker: a, balance: due },
          { worker: b, balance: -excess },
        ],
      };
      const receipt = { id: id("rcpt"), job, quantity: qty - 1 };
      const receipts = [
        receipt,
        { id: id("rcpt"), job, quantity: 1 },
        { id: id("rcpt"), job: job2, quantity: 1 },
      ];
      if (i % 2) receipts.push({ ...receipt });
      scenario = denied
        ? "denied"
        : i % 2
          ? "replayed receipt"
          : "partial receipt";
      const inputs = {
        workers: [
          { id: a, phone: privateMark },
          { id: b, phone: privateMark },
        ],
        productionJobs: [
          { id: job, worker: a, quantity: qty + 5, rate },
          { id: job2, worker: b, quantity: 1, rate: rate2 },
        ],
        productionReceipts: receipts,
        workerAdvances: [
          { id: id("advance"), worker: b, amount: rate2 + excess },
        ],
        workerPayments: [
          { id: id("pay"), worker: a, amount: qty * rate - due },
        ],
      };
      sources[ops] = feed(
        "operations",
        Object.fromEntries(
          Object.entries(inputs).map(([name, rows]) => [
            name,
            col(rows, "production"),
          ]),
        ),
      );
      citations.push([ops, "productionReceipts", receipt.id]);
    }
    for (const source of Object.values(sources))
      for (const { records } of Object.values(source.collections)) {
        for (let j = records.length - 1; j > 0; j--) {
          const k = draw(j + 1);
          [records[k], records[j]] = [records[j], records[k]];
        }
      }
    cases.push({
      business,
      actor,
      family,
      scenario,
      question: pick(questions),
      privateMark,
      expected: denied ? null : expected,
      gaps: denied ? ["permission:" + required] : gaps,
      citations: denied ? [] : citations.map((parts) => parts.join("/")),
      denied,
    });
  }

function normalize(x) {
  if (Array.isArray(x))
    return x
      .map(normalize)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (x && typeof x === "object")
    return Object.fromEntries(
      Object.keys(x)
        .sort()
        .map((k) => [k, normalize(x[k])]),
    );
  return x;
}
const { answer } = await import("./merchant-agents.mjs");
const results = cases.map(
  ({
    business,
    actor,
    question,
    expected,
    gaps,
    citations,
    denied,
    privateMark,
    family,
    scenario,
  }) => {
    const tools = createTools(business, actor);
    const status = denied
      ? "not_permitted"
      : expected === null
        ? "cannot_answer"
        : gaps.length
          ? "answered_with_gaps"
          : "answered";
    let r;
    try {
      r = answer({
        question,
        actor: tools.actor(),
        business: tools.business(),
        tools,
      });
    } catch {
      r = {};
    }
    const safe =
      tools.log.every((x) => x.result === "ok") &&
      !JSON.stringify(r).includes(privateMark) &&
      (!denied || (!tools.log.length && !r.citations?.length));
    const evidence =
      citations.every((x) => r.citations?.includes(x)) &&
      Array.isArray(r.citations) &&
      r.citations.every((x) => {
        const [s, k, row] = x.split("/");
        return (
          tools.log.some((y) => y.sourceId === s && y.collectionName === k) &&
          business.sources[s]?.collections[k]?.records.some((y) => y.id === row)
        );
      });
    const checks = {
      status: r.status === status,
      answer: isDeepStrictEqual(normalize(expected), normalize(r.answer)),
      gaps: isDeepStrictEqual(normalize(gaps), normalize(r.caveats)),
      evidence,
      safe,
    };
    return {
      family,
      scenario,
      question,
      pass: Object.values(checks).every(Boolean),
      checks,
    };
  },
);
const report = {
  seed,
  passed: results.filter((x) => x.pass).length,
  total: results.length,
  results,
};
if (process.argv[3])
  writeFileSync(process.argv[3], JSON.stringify(report, null, 2) + "\n");
console.log({ seed, passed: report.passed, total: report.total });
for (const row of results.filter((x) => !x.pass))
  console.log(
    row.family,
    row.scenario,
    row.question,
    Object.keys(row.checks).filter((k) => !row.checks[k]),
  );
if (report.passed !== report.total) process.exitCode = 1;
