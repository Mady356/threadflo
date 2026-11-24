import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  readOrderAdvancePage,
  appendOrderAdvancePage,
} from "../lib/threadflo/sales-order-advances";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const order = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [
          id(1),
          id(2),
          id(9),
          id(3),
          randomUUID(),
          {
            id: randomUUID(),
            entity: id(3),
            revision: 0,
            customer: { id: id(200) },
            neededBy: "",
            lines: [
              {
                id: randomUUID(),
                kind: "ready",
                productId: id(6),
                name: "Fictional item",
                code: "CK18",
                colour: "Navy",
                quantity: 50,
                unit: "pcs",
                estimatedRate: 1050,
                fulfilment: "Ready",
                instructions: "",
              },
            ],
          },
        ],
      )
    ).rows[0].result.order;
    const page = async (offset = 0, actor = id(9)) =>
      (
        await db.query<any>(
          "select sales_v2_order_advance_page($1,$2,$3,$4,$5,$6) result",
          [id(1), id(2), id(3), actor, order.id, offset],
        )
      ).rows[0].result;
    const empty = readOrderAdvancePage(await page(), order.id, id(3));
    assert.equal(empty.remaining, 0);
    assert.deepEqual(empty.events, []);
    for (let n = 0; n < 43; n++)
      await db.query(
        "select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7)",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          order.id,
          randomUUID(),
          {
            action: "advance",
            orderRevision: order.revision,
            revision: n,
            amount: 1,
            method: "UPI",
            reference: "",
            date: new Date().toISOString().slice(0, 10),
            received: true,
          },
        ],
      );
    const first = readOrderAdvancePage(await page(), order.id, id(3));
    assert.equal(first.received, 43);
    assert.equal(first.remaining, 43);
    assert.equal(first.next, 40);
    assert.equal(first.events.length, 40);
    const last = readOrderAdvancePage(await page(40), order.id, id(3), 40);
    assert.equal(last.next, null);
    assert.equal(last.events.length, 3);
    assert.equal(appendOrderAdvancePage(first, last).events.length, 43);
    for (const bad of [
      null,
      {},
      { ...first, remaining: 999 },
      { ...first, events: [null] },
      { ...first, events: [{ ...first.events[0], method: "Advance applied" }] },
      { ...first, events: [{ ...first.events[0], remainingAfter: -1 }] },
    ])
      assert.throws(
        () => readOrderAdvancePage(bad, order.id, id(3)),
        /could not be verified/,
      );
    assert.throws(
      () =>
        appendOrderAdvancePage(first, { ...last, snapshot: "f".repeat(32) }),
      /changed while loading/,
    );
    assert.throws(
      () =>
        appendOrderAdvancePage(first, { ...last, events: [first.events[0]] }),
      /changed while loading/,
    );
    await assert.rejects(page(0, randomUUID()), /scope|denied/);
    await assert.rejects(page(-1), /invalid_advance_offset/);
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege($1,'sales_v2_order_advance_page(uuid,uuid,uuid,uuid,uuid,integer)','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      (
        await db.query<any>(
          "select prosecdef from pg_proc where oid='sales_v2_order_advance_page(uuid,uuid,uuid,uuid,uuid,integer)'::regprocedure",
        )
      ).rows[0].prosecdef,
      false,
    );
    assert.equal(
      (await db.query<any>("select count(*)::int n from inventory_movements"))
        .rows[0].n,
      0,
    );
    assert.equal(
      (await db.query<any>("select count(*)::int n from sale_entries")).rows[0]
        .n,
      0,
    );
    console.log(
      "PASS original advance ledger: empty sources explicit zero, 43 real scoped receipt operations page40+3 with immutable-source snapshot, actual unallocated liability retained, malformed/overlap/concurrent-page guards, unauthorized/invalid cursor denied, service-only INVOKER read, no invoice or inventory movement.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
