/** Real loopback HTTP -> actor guard -> native PG. No mocked financial RPC. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import {
  readAdvanceAftercareIntent,
  readAdvanceAftercareResult,
  readAdvanceAftercareState,
} from "../lib/threadflo/sales-advance-aftercare";
import { readOrderAdvancePage } from "../lib/threadflo/sales-order-advances";
import {
  readCreditGrants,
  readStoreCreditHistory,
} from "../lib/threadflo/sales-store-credit";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(["127.0.0.1", "localhost"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const http = async (
      path: string,
      body?: unknown,
      auth = true,
      origin?: string,
    ) => {
      const response = await fetch(base + path, {
        headers: {
          ...(auth ? headers : { "Content-Type": "application/json" }),
          ...(origin ? { origin } : {}),
        },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return {
        status: response.status,
        body: await response.json(),
        cache: response.headers.get("cache-control"),
      };
    };
    const source = {
      id: randomUUID(),
      entity: id(4),
      reference: "",
      revision: 0,
      status: "open",
      customer: { id: id(6), name: "Fictional customer", phone: "9999991234" },
      neededBy: "",
      initialAdvance: {
        amount: 1000,
        method: "UPI",
        reference: "advance-api-source",
        received: true,
        date: accountingToday(),
      },
      lines: [
        {
          id: randomUUID(),
          kind: "ready",
          productId: id(7),
          name: "Fictional native kurta",
          code: "CK18",
          colour: "Navy",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Ready",
          instructions: "",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const created = await http("/api/sales/orders", {
      entity: id(4),
      operation: randomUUID(),
      action: "save",
      order: source,
    });
    assert.equal(created.status, 200, JSON.stringify(created));
    const order = created.body.order,
      advance = (
        await db.query("select * from sales_order_advances where order_id=$1", [
          order.id,
        ])
      ).rows[0];
    assert(advance);
    const query = `entity=${id(4)}&order=${order.id}`;
    const state = async () => {
      const value = await http(`/api/sales/advance-aftercare?${query}`);
      assert.equal(value.status, 200, JSON.stringify(value));
      assert.match(value.cache || "", /no-store/);
      return readAdvanceAftercareState(value.body, {
        entity: id(4),
        orderId: order.id,
      });
    };
    const intent = async (action: string, extra: any = {}) => {
      const s = await state();
      return readAdvanceAftercareIntent({
        version: 1,
        entity: id(4),
        orderId: order.id,
        operation: randomUUID(),
        request: {
          version: 1,
          action,
          advanceId: advance.id,
          orderRevision: s.orderRevision,
          fulfilmentRevision: s.fulfilmentRevision,
          date: accountingToday(),
          ...extra,
        },
      });
    };
    const dueIntent = await intent("refund_due", {
      amount: 300,
      reason: "Fictional customer refund requested",
    });
    const denied = await http("/api/sales/advance-aftercare", dueIntent, false);
    assert([401, 403].includes(denied.status));
    assert.equal((await state()).remaining, 1000);
    assert.equal(
      (
        await http(
          "/api/sales/advance-aftercare",
          dueIntent,
          true,
          "https://foreign.example.invalid",
        )
      ).status,
      403,
    );
    // Treat a received response as lost, reconcile the exact saved request, then
    // retry it: no second payable/number/payout is permitted.
    const due = await http("/api/sales/advance-aftercare", dueIntent);
    assert.equal(due.status, 200, JSON.stringify(due));
    readAdvanceAftercareResult(due.body, dueIntent);
    assert.equal(due.body.state.refundDue, 300);
    assert.equal(due.body.state.refunded, 0);
    const proof = await http(
      `/api/sales/advance-aftercare?${query}&operation=${dueIntent.operation}`,
    );
    assert.equal(proof.status, 200, JSON.stringify(proof));
    assert.equal(proof.body.confirmedAbsent, false);
    assert.deepEqual(proof.body.request, dueIntent.request);
    assert.deepEqual(proof.body.result, due.body);
    const repeated = await http("/api/sales/advance-aftercare", dueIntent);
    assert.equal(repeated.status, 200);
    assert.deepEqual(repeated.body, due.body);
    const changed = await http("/api/sales/advance-aftercare", {
      ...dueIntent,
      request: { ...dueIntent.request, amount: 301 },
    });
    assert.notEqual(changed.status, 200);
    assert(
      !changed.body.rejectedUncommitted,
      "Changed original identity is not clearance to replace uncertain intent",
    );
    const creditIntent = await intent("credit", {
        amount: 400,
        reason: "Agreed same-customer store credit",
      }),
      credit = await http("/api/sales/advance-aftercare", creditIntent);
    assert.equal(credit.status, 200, JSON.stringify(credit));
    readAdvanceAftercareResult(credit.body, creditIntent);
    assert.match(credit.body.reference, /^SC\/\d{4}\/\d{6}$/);
    const payIntent = await intent("refund_payment", {
        resolutionId: dueIntent.operation,
        revision: 1,
        sent: true,
        payments: [{ method: "UPI", amount: 100, reference: "actual-api-upi" }],
      }),
      paid = await http("/api/sales/advance-aftercare", payIntent);
    assert.equal(paid.status, 200, JSON.stringify(paid));
    readAdvanceAftercareResult(paid.body, payIntent);
    assert.equal(paid.body.state.refundDue, 200);
    assert.equal(paid.body.state.refunded, 100);
    const unverified = await http("/api/sales/advance-aftercare", {
      ...(await intent("refund_payment", {
        resolutionId: dueIntent.operation,
        revision: 2,
        sent: true,
        payments: [{ method: "Cash", amount: 50, reference: "" }],
      })),
      request: { ...payIntent.request, sent: false },
    });
    assert.equal(unverified.status, 400);
    const payoutRaceIntent = await intent("refund_payment", {
      resolutionId: dueIntent.operation,
      revision: 2,
      sent: true,
      payments: [
        { method: "Cash", amount: 125, reference: "" },
        { method: "Bank transfer", amount: 75, reference: "api-bank-ref" },
      ],
    });
    const race = await Promise.all([
      http("/api/sales/advance-aftercare", payoutRaceIntent),
      http("/api/sales/advance-aftercare", {
        ...payoutRaceIntent,
        operation: randomUUID(),
      }),
    ]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await state()).refunded, 300);
    assert.equal((await state()).refundDue, 0);
    const credits = await http(
      `/api/sales/credits?entity=${id(4)}&customer=${id(6)}`,
    );
    assert.equal(credits.status, 200);
    assert(
      readCreditGrants(credits.body).some(
        (c) =>
          c.id === creditIntent.operation &&
          c.kind === "advance" &&
          c.remaining === 400,
      ),
    );
    const history = await http(
      `/api/sales/credit-history?entity=${id(4)}&customer=${id(6)}`,
    );
    assert.equal(history.status, 200, JSON.stringify(history));
    assert(
      readStoreCreditHistory(history.body, {
        entity: id(4),
        customer: id(6),
      }).documents.some(
        (d) =>
          d.event_id === creditIntent.operation &&
          d.source_kind === "advance" &&
          d.visit_id === null &&
          d.order_id === order.id,
      ),
    );
    const ledger = await http(`/api/sales/fulfilment?${query}&view=advance`);
    assert.equal(ledger.status, 200);
    const l = readOrderAdvancePage(ledger.body, order.id, id(4));
    assert.equal(l.remaining, 300);
    assert.equal(l.resolved, 700);
    assert.deepEqual(
      l.events.map((e) => e.kind),
      ["received"],
    );
    const persisted = (
      await db.query(
        "select amount,payment_reference from sales_order_advances where id=$1",
        [advance.id],
      )
    ).rows[0];
    assert.equal(Number(persisted.amount), 1000);
    assert.equal(persisted.payment_reference, "advance-api-source");
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_advance_refund_payments p join sales_advance_resolutions r on r.id=p.resolution_id where r.order_id=$1",
          [order.id],
        )
      ).rows[0].n,
      2,
    );
    const outgoing = (
      await db.query(
        "select methods from sales_advance_refund_payments p join sales_advance_resolutions r on r.id=p.resolution_id where r.order_id=$1",
        [order.id],
      )
    ).rows.flatMap((r) => r.methods);
    assert(
      outgoing.some(
        (p) => p.method === "Bank transfer" && p.reference === "api-bank-ref",
      ),
    );
    console.log(
      "PASS real HTTP/native PG advance aftercare: actual SO receipt, unauth/origin denial, immutable original-operation GET/replay, changed identity retained, refunddue≠payout, genuine SC, partial/split-method RF, payout race200/409, strict current credit/history/I32 source reads and persisted original receipt/method references.",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
