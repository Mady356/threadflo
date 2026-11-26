import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  retailPurchaseFixture,
  addRetailSalesFixture,
  id,
} from "./retail-test-fixture";
import {
  calculate,
  type VoucherDocument,
} from "../lib/threadflo/voucher-config";
import { purchaseIntent, stagePiece } from "../lib/threadflo/retail-workflow";
import { hashPayload } from "../lib/server/operational/authz";
import { requireDeferredRefundLedger } from "../lib/server/sales-refund-capability";
import { originalReturnValue } from "../lib/threadflo/sales-refunds";
import { salesRpcValues } from "../lib/server/sales-rpc-values";
import {
  visitTotals,
  paymentAllocation,
  type SalesVisit,
} from "../lib/threadflo/sales-visit";

async function main() {
  assert.equal(
    salesRpcValues("sales_refund_payment_command", {
      p_payments: [{ method: "Cash", amount: 1, reference: "" }],
    })[0],
    '[{"method":"Cash","amount":1,"reference":""}]',
  );
  assert.deepEqual(
    salesRpcValues("unrelated", { p_ids: ["one", "two"] })[0],
    ["one", "two"],
    "SQL array arguments of other commands are not changed",
  );
  assert.equal(
    originalReturnValue({ total: 100, quantity: 3, returned: 1 }, 1, true),
    33.34,
  );
  assert.equal(
    originalReturnValue({ total: 100, quantity: 3, returned: 1 }, 1, false),
    33.33,
  );
  let posted = 0;
  const actor = {
      businessId: id(1),
      businessGroupId: id(2),
      userId: id(9),
      role: "owner" as const,
      isDemo: true,
    },
    source = { id: id(10), company_entity_id: id(3) };
  for (const response of [
    { data: null, error: { message: "PGRST202 missing RPC" } },
    { data: {}, error: null },
    { data: { ledgerVersion: 0 }, error: null },
  ]) {
    await assert.rejects(async () => {
      await requireDeferredRefundLedger(
        async (parameters) => {
          assert.equal(parameters.p_visit, source.id);
          assert.equal(parameters.p_entity, id(3));
          return response;
        },
        actor,
        source,
      );
      posted++;
    }, /Apply migration 103/);
  }
  assert.equal(
    posted,
    0,
    "Missing migration/version fails closed before physical posting; never fall back to a paid refund",
  );
  await requireDeferredRefundLedger(
    async () => ({ data: { ledgerVersion: 1 }, error: null }),
    actor,
    source,
  );
  const db = await retailPurchaseFixture();
  try {
    await addRetailSalesFixture(db);
    await db.exec(`alter table customers add column metadata jsonb default '{}',add column location text;
   create table operational_idempotency_keys(business_id uuid,operation text,idempotency_key text,request_hash text,status text,response_snapshot jsonb,updated_at timestamptz,unique(business_id,operation,idempotency_key));
   create table sales_orders(id uuid primary key,business_id uuid,company_entity_id uuid,document jsonb,updated_at timestamptz,reference text,status text,revision integer);
   alter table external_parties add column supplier_code text;
   alter table purchase_entries add column created_at timestamptz default now();
   alter table sale_entries add column created_at timestamptz default now();
   create table purchase_returns(id uuid primary key,purchase_entry_id uuid,total_amount numeric,status text,accounting_date date,created_at timestamptz);
   create table purchase_payments(id uuid primary key,business_id uuid,company_entity_id uuid,supplier_id uuid,purchase_id uuid,amount numeric,mode text,accounting_date date,created_at timestamptz);`);
    for (const migration of [
      "096_customer_profiles_notes",
      "101_shared_customer_master",
      "102_source_linked_party_accounts",
    ])
      await db.exec(
        await readFile(`supabase/migrations/${migration}.sql`, "utf8"),
      );
    const today = (
      await db.query<{ today: string }>(
        `select (now() at time zone 'Asia/Kolkata')::date::text today`,
      )
    ).rows[0].today;
    await db.query(
      `insert into customers(id,business_group_id,name,phone) values($1,$2,'Fictional refund customer','')`,
      [id(200), id(2)],
    );
    const doc: VoucherDocument = {
      id: randomUUID(),
      form: "pe",
      h: {
        item_identity_version: 3,
        party: id(4),
        supplier_name: "Fixture supplier",
        company_entity_id: id(3),
        godown: id(5),
        bill_no: "REFUND-FIXTURE",
        date: "2026-10-01",
        physical_receipt_confirmed: true,
        reverse: false,
      },
      conf: {},
      history: [],
      lines: [
        {
          id: randomUUID(),
          pid: "",
          code: "REFUND/1",
          supplierCode: "RF1",
          category: "saree",
          name: "Fixture saree",
          qty: 3,
          rate: 100,
          unit: "pcs",
          gst: 0,
        },
      ],
    };
    doc.h.retailRequestHash = hashPayload(purchaseIntent(doc));
    const totals = calculate(doc, false);
    const bought = (
      await db.query<any>("select share_post_purchase($1,$2,$3,$4,$5,true) r", [
        id(1),
        id(2),
        id(9),
        doc,
        { ...totals, tax: 0 },
      ])
    ).rows[0].r;
    const product = bought.document.lines[0].pid,
      stocks = (
        await db.query<any>(
          "select * from inventory_units where product_id=$1 order by id",
          [product],
        )
      ).rows;
    await db.query("select retail_colour_command($1,$2,$3,$4,$5,$6)", [
      id(1),
      id(2),
      id(9),
      id(3),
      randomUUID(),
      {
        action: "catalogue_colour",
        productId: product,
        name: "Blue",
        assetId: null,
      },
    ]);
    const make = (stock: any): SalesVisit => {
      const visit: any = {
        id: randomUUID(),
        revision: 0,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        operator: "Fixture",
        context: { buyingFor: "", age: "", occasion: "", budget: "" },
        reactions: {},
        requests: [],
        filters: {
          query: "",
          category: "",
          occasion: "",
          liked: false,
          maxPrice: "",
        },
        view: "bill",
        scroll: 0,
        payments: [{ id: randomUUID(), mode: "Cash", amount: 200 }],
        noPurchaseReason: "",
        document: {
          id: "",
          form: "si",
          h: {
            company_entity_id: id(3),
            godown: id(5),
            party: id(200),
            customer_name: "Fictional refund customer",
            date: "2026-10-01",
            tax_inclusive: true,
            retail_workflow_version: 1,
          },
          lines: [],
          conf: {},
          history: [],
        },
      };
      visit.document.id = visit.id;
      visit.document.lines = [
        stagePiece(
          {
            id: randomUUID(),
            pid: product,
            name: "Fixture saree",
            code: "RF1",
            qty: 1,
            unit: "pcs",
            rate: 200,
            gst: 0,
            handover: "Take now",
          },
          {
            id: stock.id,
            barcode: stock.barcode,
            quantity: 1,
            colour: "",
            revision: 0,
            unit: "pcs",
            serialized: true,
          },
          [],
          "Blue",
        ),
      ];
      return visit;
    };
    const command = async (
      v: SalesVisit,
      action = "confirm",
      payload: Record<string, unknown> = {},
      event = randomUUID(),
    ) => {
      const t = visitTotals(v),
        payments = paymentAllocation(v.payments, t.net).allocations.filter(
          (p) => p.amount > 0,
        );
      return (
        await db.query<any>(
          "select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) r",
          [
            id(1),
            id(2),
            id(9),
            v.id,
            v.revision,
            event,
            action,
            v,
            {
              requestHash: hashPayload({ v, action, payload }),
              payments,
              allowCredit: false,
              ...payload,
            },
            {
              ...t,
              lines: t.lines.map((l) => ({ ...l, settledAmount: l.amount })),
            },
          ],
        )
      ).rows[0].r;
    };
    const visit = make(stocks[0]),
      sold = await command(visit);
    visit.revision = sold.revision;
    const legacy = make(stocks[1]),
      legacySale = await command(legacy),
      credited = make(stocks[2]),
      creditSale = await command(credited);
    legacy.revision = legacySale.revision;
    credited.revision = creditSale.revision;
    // Existing issued legacy invoices remain returnable after the reviewed GST,
    // owner quality policy and custody guards. Install the prospective refund
    // extension last, as a real deployment must.
    for (const migration of [
      "087_reviewed_gst",
      "090_sales_return_owner_disposition",
      "091_sales_wip_custody_eligibility",
      "103_deferred_sales_refunds",
    ])
      await db.exec(
        await readFile(`supabase/migrations/${migration}.sql`, "utf8"),
      );
    const original = (
      await db.query<any>(
        "select document,total,paid,returned from sales_visits where id=$1",
        [visit.id],
      )
    ).rows[0];
    const returnEvent = randomUUID(),
      payload = {
        outcome: "Refund",
        refundPayableVersion: 1,
        refundMethod: "UPI",
        accountingDate: today,
        lines: [
          {
            id: visit.document.lines[0].id,
            quantity: 1,
            condition: "Damaged",
            disposition: "Hold for check",
          },
        ],
      };
    const returned = await command(visit, "return", payload, returnEvent);
    assert.deepEqual(
      await command(visit, "return", payload, returnEvent),
      returned,
      "Physical return replay has one effect",
    );
    const state = async () =>
      (
        await db.query<any>("select sales_refund_state($1,$2,$3,$4,$5) r", [
          id(1),
          id(2),
          id(3),
          id(9),
          visit.id,
        ])
      ).rows[0].r;
    const pending = await state();
    assert.equal(pending.payables.length, 1);
    assert.equal(pending.payables[0].remaining, 200);
    assert.equal(
      pending.payments.length,
      0,
      "Choosing Refund creates a payable, not a cash refund",
    );
    assert.equal(
      (
        await db.query<any>(
          `select count(*) n from sales_receipts where visit_id=$1 and mode='Refund'`,
          [visit.id],
        )
      ).rows[0].n,
      0,
    );
    const stockAfterReturn = (
      await db.query<any>("select * from inventory_units order by id")
    ).rows;
    const movementsAfterReturn = (
      await db.query<any>("select * from inventory_movements")
    ).rows;
    const invoiceAfterReturn = (
      await db.query<any>(
        "select document,total,paid,returned from sales_visits where id=$1",
        [visit.id],
      )
    ).rows[0];
    assert.deepEqual(invoiceAfterReturn.document, original.document);
    assert.equal(Number(invoiceAfterReturn.total), 200);
    assert.equal(Number(invoiceAfterReturn.paid), 0);
    assert.equal(Number(invoiceAfterReturn.returned), 200);
    const settle = async (
      revision: number,
      payments: unknown,
      operation = randomUUID(),
      actor = id(9),
      entity = id(3),
      date = today,
    ) =>
      (
        await db.query<any>(
          "select sales_refund_payment_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false) r",
          salesRpcValues("sales_refund_payment_command", {
            p_business: id(1),
            p_group: id(2),
            p_entity: entity,
            p_actor: actor,
            p_visit: visit.id,
            p_payable: returnEvent,
            p_operation: operation,
            p_revision: revision,
            p_payments: payments,
            p_date: date,
          }),
        )
      ).rows[0].r;
    const op = randomUUID(),
      part = [
        { method: "UPI", amount: 100, reference: "Fixture-UPI" },
        { method: "Cash", amount: 50, reference: "" },
      ],
      partial = await settle(1, part, op);
    assert.equal(partial.payable.remaining, 50);
    assert.equal(partial.receiptIds.length, 2);
    // Bridge's refund planner follows exactly this chain: each payout receipt →
    // its own refund_payment event → refundPayable (= the original return event)
    // → that event's sales_return_resolutions (credit notes).
    const chain = (
      await db.query<any>(
        `select r.id,r.event_id,e.kind,e.business_id,e.payload,p.id payable,p.visit_id,p.company_entity_id,
           (select count(*) from sales_return_resolutions s where s.visit_id=r.visit_id and s.event_id=r.event_id) own_resolutions,
           (select count(*) from sales_return_resolutions s where s.visit_id=p.visit_id and s.event_id=p.id) original_resolutions,
           (select kind from sales_visit_events o where o.id=p.id and o.visit_id=p.visit_id) source_kind
         from sales_receipts r join sales_visit_events e on e.id=r.event_id and e.visit_id=r.visit_id
         join sales_refund_payables p on p.id=(e.payload->>'refundPayable')::uuid
         where r.id = any($1::uuid[]) order by e.payload->>'refundMethod' desc`,
        [partial.receiptIds],
      )
    ).rows;
    assert.equal(chain.length, 2);
    assert.equal(new Set(chain.map((c: any) => c.event_id)).size, 2, "each payout has its own event identity");
    for (const c of chain) {
      assert.equal(c.kind, "refund_payment");
      assert.equal(c.business_id, id(1));
      assert.equal(c.payable, returnEvent, "the payable id is the original return event");
      assert.equal(c.visit_id, visit.id);
      assert.equal(c.company_entity_id, id(3));
      assert.equal(c.source_kind, "return");
      assert.equal(Number(c.own_resolutions), 0, "a payout event has no credit notes of its own");
      assert.ok(Number(c.original_resolutions) > 0, "the original return event carries the credit notes");
    }
    assert.deepEqual(chain.map((c: any) => c.payload.refundMethod), ["UPI", "Cash"]);
    assert.deepEqual(
      await settle(1, part, op),
      partial,
      "Split refund retry cannot create another receipt",
    );
    await assert.rejects(
      settle(1, [{ method: "Cash", amount: 20 }], op),
      /refund_payload_changed/,
    );
    await assert.rejects(
      settle(1, [{ method: "Cash", amount: 20 }]),
      /refund_changed/,
    );
    await assert.rejects(
      settle(2, [{ method: "Cash", amount: 51 }]),
      /refund_exceeds_payable/,
    );
    for (const amount of [0, -1, "NaN", "Infinity", 0.001])
      await assert.rejects(
        settle(2, [{ method: "Cash", amount }]),
        /invalid_refund_payments/,
      );
    await assert.rejects(
      settle(2, [{ method: "Other", amount: 1 }]),
      /invalid_refund_payments/,
    );
    await assert.rejects(
      settle(
        2,
        [{ method: "Cash", amount: 1 }],
        randomUUID(),
        id(9),
        id(3),
        "2026-09-30",
      ),
      /invalid_refund_date|refund_date_before_return/,
    );
    const finalOperation = randomUUID(),
      finalPayments = [
        { method: "Bank transfer", amount: 50, reference: "Fixture-bank" },
      ],
      final = await settle(2, finalPayments, finalOperation);
    assert.deepEqual(
      await settle(2, finalPayments, finalOperation),
      final,
      "A lost full-settlement acknowledgement replays even after no payable remains",
    );
    assert.equal(final.payable.remaining, 0);
    assert.equal((await state()).payments.length, 3);
    const paged = (
      await db.query<any>("select sales_refund_state($1,$2,$3,$4,$5,2) r", [
        id(1),
        id(2),
        id(3),
        id(9),
        visit.id,
      ])
    ).rows[0].r;
    assert.equal(paged.payments.length, 1);
    assert.equal(paged.payables.length, 0);
    await assert.rejects(
      db.query("select sales_refund_state($1,$2,$3,$4,$5,-1)", [
        id(1),
        id(2),
        id(3),
        id(9),
        visit.id,
      ]),
      /invalid_refund_offset/,
    );
    await assert.rejects(
      settle(3, [{ method: "Cash", amount: 1 }]),
      /refund_exceeds_payable/,
    );
    assert.deepEqual(
      (await db.query<any>("select * from inventory_units order by id")).rows,
      stockAfterReturn,
      "Settlement does not restock, move, reserve or reprice any piece",
    );
    assert.deepEqual(
      (await db.query<any>("select * from inventory_movements")).rows,
      movementsAfterReturn,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select document,total,paid,returned from sales_visits where id=$1",
          [visit.id],
        )
      ).rows[0],
      invoiceAfterReturn,
      "Settlement cannot rewrite the issued invoice or count credit a second time",
    );
    assert.equal(
      (
        await db.query<any>(
          `select count(*) n from accounting_transactions where related_entity_type='sales_receipt'`,
        )
      ).rows[0].n,
      3,
    );
    assert.deepEqual(
      (await state()).payments.map((p: any) => p.method).sort(),
      ["Bank transfer", "Cash", "UPI"],
    );
    const account = (
      await db.query<any>("select party_account_read($1,$2,$3,$4,$5,$6,0) r", [
        id(1),
        id(2),
        id(3),
        id(9),
        id(200),
        "customer",
      ])
    ).rows[0].r;
    assert.equal(account.summary.refundDue, 0);
    assert.equal(account.summary.refundRecorded, 200);
    assert.equal(account.refundPayables[0].paid, 200);
    await assert.rejects(
      command(legacy, "return", {
        ...payload,
        refundPayableVersion: 2,
        lines: [
          {
            id: legacy.document.lines[0].id,
            quantity: 1,
            condition: "Damaged",
            disposition: "Hold for check",
          },
        ],
      }),
      /unsupported_refund_version/,
    );
    await command(legacy, "return", {
      outcome: "Refund",
      refundMethod: "Cash",
      lines: [
        {
          id: legacy.document.lines[0].id,
          quantity: 1,
          condition: "Damaged",
          disposition: "Hold for check",
        },
      ],
    });
    assert.equal(
      (await db.query<any>("select count(*) n from sales_refund_payables"))
        .rows[0].n,
      1,
      "No historical/legacy refund is relabelled unpaid",
    );
    assert.equal(
      (
        await db.query<any>(
          `select count(*) n from sales_receipts where visit_id=$1 and mode='Refund'`,
          [legacy.id],
        )
      ).rows[0].n,
      1,
    );
    const creditEvent = randomUUID(),
      creditPayload = {
        outcome: "Store credit",
        lines: [
          {
            id: credited.document.lines[0].id,
            quantity: 1,
            condition: "Unworn, tags on",
            disposition: "Hold for check",
          },
        ],
      };
    const creditResult = await command(
      credited,
      "return",
      creditPayload,
      creditEvent,
    );
    assert.deepEqual(
      await command(credited, "return", creditPayload, creditEvent),
      creditResult,
    );
    const afterCredit = (
      await db.query<any>("select party_account_read($1,$2,$3,$4,$5,$6,0) r", [
        id(1),
        id(2),
        id(3),
        id(9),
        id(200),
        "customer",
      ])
    ).rows[0].r;
    assert.equal(
      afterCredit.summary.spendableCredit,
      200,
      "Physical return credit is reachable and spendable by this customer, not labelled a cash refund",
    );
    assert.equal(
      (
        await db.query<any>(
          `select count(*) n from sales_receipts where visit_id=$1 and mode='Refund'`,
          [credited.id],
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (await db.query<any>("select count(*) n from sales_refund_payables"))
        .rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query<any>(
          `select position('owner_return_approval_required' in pg_get_functiondef('sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure))>0 ok`,
        )
      ).rows[0].ok,
      true,
      "The guarded refund extension preserves owner-only damaged-stock release",
    );
    await db.query("insert into user_profiles values($1,$2,$3)", [
      id(201),
      id(1),
      "sales",
    ]);
    await db.query(`insert into entity_access values($1,$2,'{"view":true}')`, [
      id(201),
      id(3),
    ]);
    await assert.rejects(
      settle(3, [{ method: "Cash", amount: 1 }], randomUUID(), id(201)),
      /refund_scope_denied/,
    );
    await assert.rejects(
      settle(3, [{ method: "Cash", amount: 1 }], randomUUID(), id(9), id(999)),
      /customer_scope_denied/,
    );
    for (const fn of [
      "sales_refund_state(uuid,uuid,uuid,uuid,uuid,integer)",
      "sales_refund_payment_command(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean)",
    ])
      assert.equal(
        (
          await db.query<any>("select has_function_privilege($1,$2,$3) ok", [
            "authenticated",
            fn,
            "execute",
          ])
        ).rows[0].ok,
        false,
      );
    console.log(
      "PASS deferred physical refund obligations; no false payment on return; partial/split settlement and exact replay; stale/overpayment/date/role/entity fences; actual receipt methods; original invoice/stock/movements unchanged; legacy refunds retain their original paid state; account payable clears only once.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
