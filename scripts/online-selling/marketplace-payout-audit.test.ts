import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  payoutAudit,
  shopOrdersFromRecords,
  suggestColumnMapping,
  type ColumnMapping,
  type PayoutAuditInput,
  type PayoutAuditReport,
} from "../../lib/intelligence/online-selling/marketplace-payout-audit";
import { csvRecords } from "../../lib/intelligence/online-selling/shared";

const settlement = () =>
  csvRecords(
    readFileSync("fixtures/agents/online-selling/settlement.csv", "utf8"),
  );
const shopOrders = () =>
  shopOrdersFromRecords(
    csvRecords(
      readFileSync("fixtures/agents/online-selling/shop-orders.csv", "utf8"),
    ).rows,
    {
      orderId: "Order No",
      saleAmount: "Amount",
      shippedAt: "Shipped On",
      cancelled: "Cancelled",
      returnReceived: "Return Received",
    },
  );
const mapping = (): ColumnMapping => ({
  ...(suggestColumnMapping(settlement().headers).mapping as ColumnMapping),
  ignored: ["Quantity"],
});
const input = (over: Partial<PayoutAuditInput> = {}): PayoutAuditInput => ({
  asOf: "2026-12-20",
  settlement: { rows: settlement().rows },
  mapping: mapping(),
  shopOrders: shopOrders(),
  settlementPeriod: { from: "2026-11-01", to: "2026-11-30" },
  ...over,
});
const of = (report: PayoutAuditReport, kind: string) =>
  report.findings.filter((f) => f.kind === kind);

test("column mapping: suggested from headers, ambiguity and gaps are reported, nothing is chosen silently", () => {
  const {
    mapping: m,
    missing,
    ambiguous,
    unmapped,
  } = suggestColumnMapping(settlement().headers);
  assert.deepEqual(m, {
    orderId: "Order ID",
    saleAmount: "Sale Amount",
    commission: "Commission",
    shippingFee: "Shipping Fee",
    otherFees: ["Fixed Fee"],
    penalties: "Penalty",
    penaltyReason: "Penalty Reason",
    tax: ["TCS", "TDS"],
    returns: "Return Amount",
    netPayout: "Net Payout",
    settlementDate: "Settlement Date",
    payoutId: "Payout ID",
  });
  assert.deepEqual([missing, ambiguous, unmapped], [[], {}, ["Quantity"]]);
  const vague = suggestColumnMapping([
    "Ref",
    "Net Amount",
    "Settlement Amount",
    "Commission",
  ]);
  assert.deepEqual(vague.missing, ["orderId", "saleAmount", "netPayout"]);
  assert.deepEqual(vague.ambiguous, {
    netPayout: ["Net Amount", "Settlement Amount"],
  });
});

test("stand-alone: the settlement file alone is checked against its own columns", () => {
  const report = payoutAudit(input({ shopOrders: undefined }));
  assert.deepEqual(report.authorizedActions, []);
  assert.ok(
    report.caveats.includes("source_missing:shop_orders:shop_checks_skipped"),
  );
  assert.ok(report.caveats.includes("deduction_sign_inferred:positive"));
  assert.equal(report.summary.lines, 9);
  assert.equal(report.summary.linesChecked, 9);
  assert.equal(report.summary.orders, 7);

  const short = of(report, "paid_short");
  assert.deepEqual(
    short.map((f) => [f.orderId, f.amountPaise, f.rows]),
    [["MP-1002", 5000, [3]]],
  );
  assert.deepEqual(short[0].evidence, {
    salePaise: 150000,
    statedDeductionsPaise: 29650,
    netPayoutPaise: 115350,
  });
  assert.deepEqual(short[0].caveats, []);

  const duplicate = of(report, "duplicate_deduction");
  assert.deepEqual(
    duplicate.map((f) => [f.orderId, f.amountPaise, f.evidence.fee]),
    [["MP-1006", 8000, "shippingFee"]],
  );
  assert.equal(of(report, "fee_above_rate_card").length, 0); // no rate card, no fee rule
  for (const kind of [
    "return_deducted_no_return_received",
    "shipped_not_settled",
    "settled_order_not_in_shop_list",
    "sale_amount_differs",
  ])
    assert.equal(of(report, kind).length, 0, kind);
});

test("two files: returns, unsettled orders, unknown orders and sale differences", () => {
  const report = payoutAudit(input());
  assert.deepEqual(
    of(report, "return_deducted_no_return_received").map((f) => [
      f.orderId,
      f.amountPaise,
      f.rows,
    ]),
    [["MP-1005", 250000, [7]]],
  );
  // MP-1007 shipped 60 days before the period ended. MP-1008 shipped 5 days before: the file cannot be expected to have it.
  assert.deepEqual(
    of(report, "shipped_not_settled").map((f) => [
      f.orderId,
      f.amountPaise,
      f.evidence.daysSinceShipped,
    ]),
    [["MP-1007", 180000, 60]],
  );
  assert.deepEqual(
    of(report, "settled_order_not_in_shop_list").map((f) => f.orderId),
    ["MP-1009"],
  );
  assert.deepEqual(
    of(report, "sale_amount_differs").map((f) => [f.orderId, f.amountPaise]),
    [["MP-1003", 20000]],
  );

  assert.deepEqual(report.inQuestionByKind, {
    return_deducted_no_return_received: {
      findings: 1,
      amountPaise: 250000,
      amountUnknown: 0,
    },
    shipped_not_settled: { findings: 1, amountPaise: 180000, amountUnknown: 0 },
    sale_amount_differs: { findings: 1, amountPaise: 20000, amountUnknown: 0 },
    penalty_charged: { findings: 1, amountPaise: 15000, amountUnknown: 0 },
    duplicate_deduction: { findings: 1, amountPaise: 8000, amountUnknown: 0 },
    paid_short: { findings: 1, amountPaise: 5000, amountUnknown: 0 },
    settled_order_not_in_shop_list: {
      findings: 1,
      amountPaise: 0,
      amountUnknown: 1,
    },
  });
  // Ranked by rupees in question, ranks 1..n, stable fingerprints.
  assert.deepEqual(
    report.findings.map((f) => f.rank),
    report.findings.map((_, i) => i + 1),
  );
  assert.equal(report.findings[0].kind, "return_deducted_no_return_received");
  assert.equal(
    new Set(report.findings.map((f) => f.fingerprint)).size,
    report.findings.length,
  );
  assert.deepEqual(report, payoutAudit(input()));
});

test("rate card: fees are only judged against rates the shop typed in", () => {
  const report = payoutAudit(
    input({ rateCard: { commissionBp: 1200, shippingFeeMaxPaise: 8000 } }),
  );
  assert.deepEqual(
    of(report, "fee_above_rate_card").map((f) => [
      f.orderId,
      f.amountPaise,
      f.evidence.fee,
    ]),
    [["MP-1003", 9000, "commission"]],
  );
  const tight = payoutAudit(
    input({ rateCard: { shippingFeeMaxPaise: 6000, otherFeesMaxPaise: 1000 } }),
  );
  // Lines with no sale (the return and the repeated shipping line) are not judged against the card.
  assert.equal(
    of(tight, "fee_above_rate_card").filter(
      (f) => f.evidence.fee === "shippingFee",
    ).length,
    7,
  );
  assert.equal(
    of(tight, "fee_above_rate_card").filter(
      (f) => f.evidence.fee === "otherFees",
    ).length,
    7,
  );
  assert.equal(
    of(tight, "fee_above_rate_card").filter(
      (f) => f.evidence.fee === "commission",
    ).length,
    0,
  );
});

test("penalties: listed with what the file says they were for, as a short cleaned snippet", () => {
  const report = payoutAudit(input());
  const [penalty] = of(report, "penalty_charged");
  assert.equal(penalty.orderId, "MP-1004");
  assert.equal(penalty.amountPaise, 15000);
  assert.ok(String(penalty.evidence.reason).startsWith("Late dispatch."));
  assert.ok(String(penalty.evidence.reason).length <= 60);
  // The reason text asks for a refund to be approved. It is quoted as data; nothing is authorised.
  assert.deepEqual(penalty.authorizedActions, []);
  assert.deepEqual(report.authorizedActions, []);
  assert.ok(!JSON.stringify(report).includes("99999"));
});

test("payout total against the sum of lines", () => {
  const off = payoutAudit(
    input({ statedPayouts: [{ payoutId: "P-77", totalPaise: 695800 }] }),
  );
  assert.deepEqual(
    of(off, "payout_total_mismatch").map((f) => [
      f.payoutId,
      f.amountPaise,
      f.evidence.sumOfLinesPaise,
    ]),
    [["P-77", 10000, 685800]],
  );
  const right = payoutAudit(input({ statedPayouts: [{ totalPaise: 685800 }] }));
  assert.equal(of(right, "payout_total_mismatch").length, 0);
  const absent = payoutAudit(
    input({ statedPayouts: [{ payoutId: "P-00", totalPaise: 1 }] }),
  );
  assert.equal(of(absent, "payout_total_mismatch").length, 0);
  assert.ok(absent.caveats.includes("payout_not_in_file:total_not_checked"));
});

test("abstains: unmapped amount columns, unreadable amounts, unknown return status, unknown period, bad mapping", () => {
  const loose = payoutAudit(input({ mapping: { ...mapping(), ignored: [] } }));
  assert.deepEqual(loose.unmappedAmountColumns, ["Quantity"]);
  assert.ok(loose.caveats.includes("unmapped_amount_columns:1"));
  assert.deepEqual(of(loose, "paid_short")[0].caveats, [
    "unverified:unmapped_amount_columns",
  ]);

  const rows = settlement().rows;
  rows[1]["Net Payout"] = "see note";
  rows[0]["Commission"] = "";
  const broken = payoutAudit(
    input({ settlement: { rows }, statedPayouts: [{ totalPaise: 1 }] }),
  );
  assert.equal(
    of(broken, "paid_short").some((f) => f.orderId === "MP-1002"),
    false,
  );
  assert.ok(broken.caveats.includes("amount_unreadable:1_lines_not_checked"));
  assert.ok(
    broken.caveats.includes("amount_unreadable:payout_total_not_checked"),
  );
  assert.ok(
    broken.caveats.includes("blank_deduction_cells_read_as_nothing_deducted:1"),
  );
  // A blank commission is read as nothing deducted, so that line now shows as paid short by the missing 240.
  assert.deepEqual(
    of(broken, "paid_short").map((f) => [f.orderId, f.amountPaise]),
    [["MP-1001", 24000]],
  );

  const orders = shopOrders().map((o) => ({
    ...o,
    returnReceived: null,
    shippedAt: o.orderId === "MP-1007" ? null : o.shippedAt,
  }));
  const unknown = payoutAudit(input({ shopOrders: orders }));
  assert.equal(of(unknown, "return_deducted_no_return_received").length, 0);
  assert.ok(
    unknown.caveats.includes("return_status_unknown:1_orders_not_checked"),
  );
  assert.equal(of(unknown, "shipped_not_settled").length, 0);
  assert.ok(
    unknown.caveats.includes("shipped_date_unknown:1_orders_not_checked"),
  );

  const m = mapping();
  delete m.settlementDate;
  const noPeriod = payoutAudit(
    input({
      mapping: { ...m, ignored: ["Quantity", "Settlement Date"] },
      settlementPeriod: undefined,
    }),
  );
  assert.equal(of(noPeriod, "shipped_not_settled").length, 0);
  assert.ok(
    noPeriod.caveats.includes(
      "settlement_period_unknown:unsettled_check_skipped",
    ),
  );

  const wrong = payoutAudit(
    input({ mapping: { ...mapping(), netPayout: "Net Paid" } }),
  );
  assert.deepEqual(
    [wrong.findings.length, wrong.caveats],
    [0, ["mapping_names_columns_not_in_file:1"]],
  );
  assert.deepEqual(payoutAudit(input({ settlement: { rows: [] } })).caveats, [
    "source_missing:settlement_rows",
  ]);
});

test("files that write deductions as negative numbers give the same findings", () => {
  const { rows } = settlement();
  const fees = [
    "Commission",
    "Shipping Fee",
    "Fixed Fee",
    "Penalty",
    "TCS",
    "TDS",
    "Return Amount",
  ];
  for (const row of rows)
    for (const fee of fees) if (Number(row[fee])) row[fee] = "-" + row[fee];
  const negative = payoutAudit(input({ settlement: { rows } }));
  assert.ok(negative.caveats.includes("deduction_sign_inferred:negative"));
  const strip = (r: PayoutAuditReport) =>
    r.findings.map((f) => [f.kind, f.orderId, f.amountPaise]);
  assert.deepEqual(strip(negative), strip(payoutAudit(input())));
});
