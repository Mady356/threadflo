/** Actual loopback Next API -> native PG; fictional records, no mocked writes. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { accountingToday } from "../lib/threadflo/accounting-date";
import {
  readAdvanceManagementIntent,
  readAdvanceManagementResult,
  readAdvanceManagementState,
  readAdvanceManagementTargets,
  type AdvanceManagementState,
} from "../lib/threadflo/sales-advance-management";

const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  dbUrl = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN,
  id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
assert(
  ["localhost", "127.0.0.1"].includes(dbUrl.hostname) &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(dbUrl.pathname),
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);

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
    const customer = id(6),
      foreignCustomer = randomUUID();
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Fictional unrelated advance customer','')",
      [foreignCustomer, id(3)],
    );
    const createOrder = async (customerId = customer, advance = false) => {
      const order = {
        id: randomUUID(),
        entity: id(4),
        reference: "",
        revision: 0,
        status: "open",
        customer: {
          id: customerId,
          name: "Fictional advance customer",
          phone: "9999991234",
        },
        neededBy: "",
        ...(advance
          ? {
              initialAdvance: {
                amount: 500,
                method: "UPI",
                reference: "actual-original-upi",
                received: true,
                date: accountingToday(),
              },
            }
          : {}),
        lines: [
          {
            id: randomUUID(),
            kind: "ready",
            productId: id(7),
            name: "Fictional native kurta",
            code: "CK18",
            colour: "Navy",
            quantity: 10,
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
        order,
      });
      assert.equal(created.status, 200, JSON.stringify(created));
      return created.body.order;
    };
    const source = await createOrder(customer, true),
      target = await createOrder(),
      third = await createOrder(),
      foreign = await createOrder(foreignCustomer);
    const query = (orderId: string) =>
      `management=1&entity=${id(4)}&order=${orderId}`;
    const state = async (order = source): Promise<AdvanceManagementState> => {
      const r = await http(`/api/sales/advance-aftercare?${query(order.id)}`);
      assert.equal(r.status, 200, JSON.stringify(r));
      assert.match(r.cache || "", /no-store/);
      return readAdvanceManagementState(r.body, {
        entity: id(4),
        orderId: order.id,
      });
    };
    const beforeSecond = await state();
    const second = await http("/api/sales/fulfilment", {
      entity: id(4),
      order: source.id,
      operation: randomUUID(),
      request: {
        action: "advance",
        orderRevision: beforeSecond.orderRevision,
        revision: beforeSecond.fulfilmentRevision,
        amount: 500,
        method: "Cash",
        reference: "actual-original-cash",
        date: accountingToday(),
        received: true,
      },
    });
    assert.equal(second.status, 200, JSON.stringify(second));
    const originalReceipts = (
      await db.query(
        "select to_jsonb(a) row from sales_order_advances a where order_id=$1 order by id",
        [source.id],
      )
    ).rows;
    assert.equal(originalReceipts.length, 2);
    const rootIds = originalReceipts.map((r) => r.row.id);
    const physicalCounts = async () =>
      (
        await db.query(
          "select (select count(*) from inventory_units)::int stock,(select count(*) from inventory_movements)::int movements,(select count(*) from sale_entries)::int invoices,(select count(*) from accounting_transactions)::int accounting,(select count(*) from sales_receipts)::int receipts",
        )
      ).rows[0];
    const makeIntent = async (
      action: string,
      extra: Record<string, unknown>,
      order = source,
    ) => {
      const s = await state(order);
      return readAdvanceManagementIntent({
        version: 2,
        entity: id(4),
        orderId: order.id,
        operation: randomUUID(),
        request: {
          version: 2,
          action,
          amount: 100,
          date: accountingToday(),
          orderRevision: s.orderRevision,
          fulfilmentRevision: s.fulfilmentRevision,
          ...extra,
        },
      });
    };
    const getTargets = await http(
      `/api/sales/advance-aftercare?${query(source.id)}&targets=1&q=`,
    );
    assert.equal(getTargets.status, 200, JSON.stringify(getTargets));
    const targets = readAdvanceManagementTargets(getTargets.body, {
      entity: id(4),
      orderId: source.id,
      customerId: customer,
    });
    assert(targets.targets.some((t) => t.id === target.id));
    assert(
      !targets.targets.some((t) => [source.id, foreign.id].includes(t.id)),
    );
    const searched = await http(
      `/api/sales/advance-aftercare?${query(source.id)}&targets=1&q=${encodeURIComponent(target.reference)}`,
    );
    assert.equal(searched.status, 200, JSON.stringify(searched));
    assert(
      readAdvanceManagementTargets(
        searched.body,
        { entity: id(4), orderId: source.id, customerId: customer },
        target.reference,
      ).targets.some((t) => t.id === target.id),
    );
    const targetBefore = await state(target),
      transfer = await makeIntent("transfer", {
        amount: 600,
        targetOrderId: target.id,
        targetRevision: targetBefore.orderRevision,
        targetFulfilmentRevision: targetBefore.fulfilmentRevision,
      });
    const denied = await http("/api/sales/advance-aftercare", transfer, false);
    assert([401, 403].includes(denied.status));
    const upperIdentity = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    assert.equal(
      (
        await http("/api/sales/advance-aftercare", {
          ...transfer,
          operation: upperIdentity,
        })
      ).status,
      400,
      "Noncanonical identity is rejected before any financial write",
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_advance_management_operations where id=$1",
          [upperIdentity],
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (
        await http(
          "/api/sales/advance-aftercare",
          transfer,
          true,
          "https://foreign.invalid",
        )
      ).status,
      403,
    );
    const unchanged = await physicalCounts();
    const moved = await http("/api/sales/advance-aftercare", transfer);
    assert.equal(moved.status, 200, JSON.stringify(moved));
    readAdvanceManagementResult(moved.body, transfer);
    assert.equal(
      moved.body.allocations.length,
      2,
      "Transfer600 spans the two genuine500 receipts",
    );
    assert.equal(moved.body.state.remaining, 400);
    assert.deepEqual(
      await physicalCounts(),
      unchanged,
      "Transfer creates no cash, receipt, SI, stock or accounting transaction",
    );
    const after = await state(target);
    assert.equal(after.received, 0);
    assert.equal(after.transferIn, 600);
    assert.equal(after.remaining, 600);
    assert(
      after.funding.every(
        (f) => f.kind === "transfer" && rootIds.includes(f.rootAdvanceId),
      ),
    );
    // Ignore the first response as if it were lost; recover the exact immutable
    // request/result, then replay. No second transfer or allocation is permitted.
    const recovered = await http(
      `/api/sales/advance-aftercare?${query(source.id)}&operation=${transfer.operation}`,
    );
    assert.equal(recovered.status, 200, JSON.stringify(recovered));
    assert.equal(recovered.body.confirmedAbsent, false);
    assert.deepEqual(recovered.body.request, transfer.request);
    assert.deepEqual(recovered.body.result, moved.body);
    assert.deepEqual(
      (await http("/api/sales/advance-aftercare", transfer)).body,
      moved.body,
    );
    const changed = await http("/api/sales/advance-aftercare", {
      ...transfer,
      request: { ...transfer.request, amount: 599 },
    });
    assert.notEqual(changed.status, 200);
    assert(
      !changed.body.rejectedUncommitted,
      "A changed original operation is not permission to replace uncertain intent",
    );
    const absent = await http(
      `/api/sales/advance-aftercare?${query(source.id)}&operation=${randomUUID()}`,
    );
    assert.equal(absent.body.confirmedAbsent, true);
    const foreignState = await state(foreign),
      wrongCustomer = await makeIntent("transfer", {
        amount: 1,
        targetOrderId: foreign.id,
        targetRevision: foreignState.orderRevision,
        targetFulfilmentRevision: foreignState.fulfilmentRevision,
      });
    const rejected = await http("/api/sales/advance-aftercare", wrongCustomer);
    assert.equal(rejected.status, 409, JSON.stringify(rejected));
    assert.equal(rejected.body.rejectedUncommitted, true);
    assert.equal((await state()).remaining, 400);
    const dueIntent = await makeIntent("refund_due", { amount: 500 }, target),
      due = await http("/api/sales/advance-aftercare", dueIntent);
    assert.equal(due.status, 200, JSON.stringify(due));
    readAdvanceManagementResult(due.body, dueIntent);
    assert.equal(due.body.state.refundDue, 500);
    assert.equal(due.body.state.refunded, 0);
    assert.equal(due.body.state.remaining, 100);
    const payable = due.body.state.payables.find(
      (p: any) => p.id === dueIntent.operation,
    );
    assert(payable && payable.remaining === 500);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_advance_refund_payments p join sales_advance_resolutions r on r.id=p.resolution_id where r.order_id=$1",
          [target.id],
        )
      ).rows[0].n,
      0,
    );
    const partial = await makeIntent(
      "refund_payment",
      {
        amount: 200,
        payableId: payable.id,
        payableRevision: payable.revision,
        method: "Cash",
        reference: "actual-cash-payout",
        sent: true,
      },
      target,
    );
    const unpaidAttestation = await http("/api/sales/advance-aftercare", {
      ...partial,
      request: { ...partial.request, sent: false },
    });
    assert.equal(unpaidAttestation.status, 400);
    const paid = await http("/api/sales/advance-aftercare", partial);
    assert.equal(paid.status, 200, JSON.stringify(paid));
    readAdvanceManagementResult(paid.body, partial);
    assert.equal(paid.body.state.refundDue, 300);
    assert.equal(paid.body.state.refunded, 200);
    const currentPayable = paid.body.state.payables.find(
        (p: any) => p.id === payable.id,
      ),
      rest = await makeIntent(
        "refund_payment",
        {
          amount: 300,
          payableId: payable.id,
          payableRevision: currentPayable.revision,
          method: "Bank transfer",
          reference: "actual-bank-payout",
          sent: true,
        },
        target,
      );
    const race = await Promise.all([
      http("/api/sales/advance-aftercare", rest),
      http("/api/sales/advance-aftercare", {
        ...rest,
        operation: randomUUID(),
      }),
    ]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await state(target)).refunded, 500);
    assert.equal((await state(target)).refundDue, 0);
    const immediate = await makeIntent("refund_paid", {
        amount: 400,
        method: "UPI",
        reference: "actual-upi-payout",
        sent: true,
      }),
      immediateResult = await http("/api/sales/advance-aftercare", immediate);
    assert.equal(immediateResult.status, 200, JSON.stringify(immediateResult));
    readAdvanceManagementResult(immediateResult.body, immediate);
    assert.equal(immediateResult.body.state.refunded, 400);
    assert.equal(immediateResult.body.state.refundDue, 0);
    assert.equal(immediateResult.body.state.remaining, 0);
    const thirdState = await state(third),
      finalTransfer = await makeIntent(
        "transfer",
        {
          amount: 100,
          targetOrderId: third.id,
          targetRevision: thirdState.orderRevision,
          targetFulfilmentRevision: thirdState.fulfilmentRevision,
        },
        target,
      );
    const final = await http("/api/sales/advance-aftercare", finalTransfer);
    assert.equal(final.status, 200, JSON.stringify(final));
    assert.equal((await state(third)).remaining, 100);
    assert.equal((await state(third)).received, 0);
    assert(
      (await state(third)).funding.every((f) =>
        rootIds.includes(f.rootAdvanceId),
      ),
    );
    assert.deepEqual(
      (
        await db.query(
          "select to_jsonb(a) row from sales_order_advances a where order_id=$1 order by id",
          [source.id],
        )
      ).rows,
      originalReceipts,
      "Original cash receipt rows are byte-for-byte unchanged",
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_advance_transfers where operation_id=$1",
          [transfer.operation],
        )
      ).rows[0].n,
      2,
    );
    console.log(
      `PASS actual HTTP/native Manage Advance:500+500 original receipts; transfer600 across both with immutable root trace; unchanged transfer replay/recovery; same-customer eligibility;500due is not cash; actual200Cash+300Bank race once;400atomicUPI refund;100retransfer; no fabricated SI/stock/cash or original receipt rewrite. Source ${source.id}, target ${target.id}, third ${third.id}.`,
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
