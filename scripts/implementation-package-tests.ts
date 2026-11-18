import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { optionalCustomerPhone } from "../lib/threadflo/customer-details";
import { closedSource } from "../lib/production/closed-receipt";
import { saleableUnit } from "../lib/threadflo/retail-workflow";
import {
  applyProduction,
  blankJob,
  type Context,
  type Stock,
} from "../lib/production/workspace";
import {
  retailPurchaseFixture,
  addRetailSalesFixture,
  id,
} from "./retail-test-fixture";
async function main() {
  assert.equal(optionalCustomerPhone(""), "");
  assert.equal(optionalCustomerPhone(null), "");
  assert.equal(optionalCustomerPhone("+91 9876543210"), "9876543210");
  assert.throws(() => optionalCustomerPhone("123"), /valid/);
  assert.deepEqual(closedSource(20, 3, "m"), { unused: 3, used: 17, scrap: 0 });
  assert.deepEqual(closedSource(4, 4, "pcs"), { unused: 4, used: 0, scrap: 0 });
  for (const n of [-1, 21, NaN, "", Infinity])
    assert.throws(() => closedSource(20, n, "m"));
  assert.throws(() => closedSource(4, 0.5, "pcs"), /whole/);
  const j = blankJob(id(70), id(3), new Date().toISOString());
  j.status = "active";
  j.receiptMode = "grouped";
  j.receiptReconciliation = "closed";
  j.worker = id(40);
  j.source = id(5);
  j.orderGroups = [
    {
      id: id(71),
      orderId: id(72),
      orderRevision: 1,
      snapshot: {
        id: id(72),
        entity: id(3),
        reference: "PRD/1",
        name: "Fixture",
        workType: "Stitching",
        due: "",
        revision: 1,
        status: "planned",
        items: [],
      },
    },
  ];
  j.inputs = [
    {
      id: id(73),
      stockId: id(74),
      productId: id(6),
      name: "Cotton",
      code: "F1",
      unit: "m",
      quantity: 20,
      used: 0,
      unused: 0,
      scrap: 0,
      loss: 0,
      orderGroupId: id(71),
    },
  ];
  const stock: Stock = {
    id: id(74),
    product_id: id(6),
    company_entity_id: id(3),
    location_id: id(5),
    quantity: 20,
    status: "in_production",
    sku: "F1",
    metadata: { unit: "m", productionJob: j.id },
  };
  const context: Context = {
    actor: id(9),
    role: "owner",
    now: new Date().toISOString(),
    stocks: [stock],
    products: [
      { id: id(6), title: "Cotton", business_product_code: "KEEP/0001" },
    ],
    locations: [id(5)],
    locationEntities: { [id(5)]: id(3) },
    workers: [id(40)],
  };
  const command = (materials: unknown[], outputs: unknown[] = []) => ({
    id: j.id,
    revision: 0,
    operationId: randomUUID(),
    action: "receive" as const,
    payload: { location: id(5), finalReceipt: true, reconciliation: "closed", materials, outputs },
  });
  const good = { inputId: id(73), ...closedSource(20, 3, "m") };
  const received = applyProduction(j, command([good]), context, randomUUID);
  assert.equal(received.job?.inputs[0].used, 17);
  assert.equal(received.job?.inputs[0].unused, 3);
  assert.equal(
    stock.quantity,
    20,
    "Domain calculation cannot mutate source input",
  );
  assert.throws(
    () => applyProduction(j, command([]), context, randomUUID),
    /every original/,
  );
  assert.throws(
    () =>
      applyProduction(j, command([{ ...good, used: 16 }]), context, randomUUID),
    /Consumed/,
  );
  assert.throws(
    () =>
      applyProduction(
        j,
        command(
          [{ inputId: id(73), unused: 20, used: 0, scrap: 0 }],
          [{ id: id(75) }],
        ),
        context,
        randomUUID,
      ),
    /Unchanged Receive all/,
  );
  const output = {
    id: id(75),
    orderGroupId: id(71),
    name: "Finished panels",
    quantity: 4,
    unit: "pcs",
    stage: "finished",
    productId: id(6),
  };
  const finished = applyProduction(
    j,
    command([good], [output]),
    context,
    randomUUID,
  );
  const pieces = finished.stocks
    .filter((s) => s.before === null && s.after.metadata.outputId === id(75))
    .map((s) => s.after);
  assert.equal(pieces.length, 4);
  assert(pieces.every((s) => s.quantity === 1 && s.barcode));
  assert.equal(new Set(pieces.map((s) => s.barcode)).size, 4);
  const held = applyProduction(
    j,
    command([good], [{ ...output, outputStatus: "held" }]),
    context,
    randomUUID,
  );
  assert(
    held.stocks
      .filter((s) => s.before === null && s.after.metadata.outputId)
      .every((s) => !saleableUnit(s.after)),
  );
  const wip = applyProduction(
    j,
    command([good], [{ ...output, stage: "wip", productId: undefined }]),
    context,
    randomUUID,
  );
  assert(
    wip.stocks
      .filter((s) => s.before === null && s.after.metadata.outputId)
      .every((s) => !saleableUnit(s.after)),
  );
  const db = await retailPurchaseFixture();
  try {
    await addRetailSalesFixture(db);
    // Main's reviewed-GST triggers and return-allocation rewrite must survive
    // the owner-policy and saleability migrations applied afterwards.
    await db.exec(await readFile("supabase/migrations/087_reviewed_gst.sql", "utf8"));
    await db.exec(
      await readFile(
        "supabase/migrations/090_sales_return_owner_disposition.sql",
        "utf8",
      ),
    );
    await db.exec(
      await readFile(
        "supabase/migrations/091_sales_wip_custody_eligibility.sql",
        "utf8",
      ),
    );
    const customer = await db.query<any>(
      "select sales_customer_create($1,$2,$3,$4) r",
      [id(2), id(80), "Same name", ""],
    );
    const other = await db.query<any>(
      "select sales_customer_create($1,$2,$3,$4) r",
      [id(2), id(81), "Same name", ""],
    );
    assert.notEqual(
      customer.rows[0].r.customer.id,
      other.rows[0].r.customer.id,
      "Identical names with no phone remain separate identities",
    );
    assert.deepEqual(
      (
        await db.query<any>("select sales_customer_create($1,$2,$3,$4) r", [
          id(2),
          id(80),
          "Same name",
          "",
        ])
      ).rows,
      customer.rows,
    );
    await db.exec(
      `insert into user_profiles values('${id(10)}','${id(1)}','manager');alter table inventory_units add column if not exists updated_at timestamptz;`,
    );
    await db.query(
      `insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,barcode,metadata) values($1,$2,$3,$4,'Held item',1,'damaged','KEEP-001',$5)`,
      [
        id(82),
        id(6),
        id(3),
        id(5),
        {
          returnLine: id(83),
          returnCondition: "Damaged",
          condition: "held",
          pieceRevision: 2,
        },
      ],
    );
    const operation = randomUUID();
    const approve = (
      actor = id(9),
      op = operation,
      revision = 2,
      reason = "Inspected and repaired by owner",
    ) =>
      db.query<any>(
        "select sales_return_disposition_command($1,$2,$3,$4,$5,$6,$7,$8) r",
        [id(1), id(2), actor, id(3), op, id(82), revision, reason],
      );
    await assert.rejects(approve(id(10)), /owner_return_approval_required/);
    await assert.rejects(
      approve(id(9), randomUUID(), 1),
      /returned_stock_changed/,
    );
    await db.query("update inventory_units set metadata=metadata-'condition' where id=$1",[id(82)]);
    await assert.rejects(approve(),/returned_stock_changed/);
    await db.query("update inventory_units set metadata=metadata||'{\"condition\":\"held\"}' where id=$1",[id(82)]);
    const released = await approve();
    assert.equal(released.rows[0].r.stock.status, "in_stock");
    assert.equal(released.rows[0].r.stock.barcode, "KEEP-001");
    assert.equal(Number(released.rows[0].r.stock.quantity), 1);
    assert.deepEqual(
      (await approve()).rows,
      released.rows,
      "Original operation replay is exactly-once",
    );
    await assert.rejects(
      approve(id(9), operation, 2, "Changed approval intent"),
      /operation_changed/,
    );
    await assert.rejects(
      approve(id(9), randomUUID(), 2),
      /returned_stock_changed/,
    );
    assert.equal(
      (await db.query("select * from inventory_movements")).rows.length,
      0,
      "Approval changes availability, not physical quantity or restocking",
    );
    for (const eligibility of [
      { inventoryStage: "wip" },
      { ownership: "customer" },
    ]) {
      await db.query(
        "update inventory_units set metadata=metadata||$1 where id=$2",
        [eligibility, id(82)],
      );
      const available = await db.query<any>(
        "select retail_stock_rows($1,$2,$3,$4,null) r",
        [id(2), id(3), id(5), id(6)],
      );
      assert.equal(
        available.rows[0].r.rows.length,
        0,
        "Custody and WIP cannot appear as saleable pieces",
      );
      const saleId = randomUUID(),
        line = {
          id: randomUUID(),
          pid: id(6),
          name: "Not for sale",
          code: "NO",
          qty: 1,
          unit: "pcs",
          rate: 100,
          gst: 0,
          disc: 0,
          stockId: id(82),
          handover: "Take now",
        };
      await assert.rejects(
        db.query(
          "select sales_visit_command($1,$2,$3,$4,0,$5,$6,$7,$8,$9,true)",
          [
            id(1),
            id(2),
            id(9),
            saleId,
            randomUUID(),
            "confirm",
            {
              document: {
                id: saleId,
                form: "si",
                h: {
                  company_entity_id: id(3),
                  godown: id(5),
                  date: "2026-11-18",
                  retail_workflow_version: 1,
                },
                lines: [line],
              },
            },
            {
              requestHash: "a".repeat(64),
              payments: [{ mode: "Cash", amount: 100 }],
              allowCredit: false,
            },
            {
              net: 100,
              taxable: 100,
              cgst: 0,
              sgst: 0,
              igst: 0,
              disc: 0,
              lines: [{ settledAmount: 100 }],
            },
          ],
        ),
        /selected_piece_not_saleable/,
      );
    }
    // Exercise the actual return command, not just the separate approval RPC:
    // a manager cannot bypass the owner policy by checking "Back to sale".
    await db.query(
      `insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total,paid) values($1,$2,$3,$4,$5,$6,$7,'confirmed',100,100)`,
      [
        id(90),
        id(1),
        id(2),
        id(3),
        id(5),
        id(9),
        { document: { h: { company_entity_id: id(3), godown: id(5) } } },
      ],
    );
    await db.query(
      `insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,handed) values($1,$2,$3,$4,1,100,1)`,
      [id(91), id(90), id(6), { code: "RETURN-001" }],
    );
    await db.query(
      `insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,barcode,metadata) values($1,$2,$3,$4,'Returned piece',1,'sold','ORIGINAL-RETURN',$5)`,
      [id(92), id(6), id(3), id(5), { salesLine: id(91), pieceRevision: 0 }],
    );
    const returnCommand = (disposition: string,condition:string|null='Damaged') =>
      db.query(
        "select sales_visit_command($1,$2,$3,$4,0,$5,'return','{}',$6,'{}',true)",
        [
          id(1),
          id(2),
          id(10),
          id(90),
          randomUUID(),
          {
            requestHash: "b".repeat(64),
            outcome: "Refund",
            lines: [
              {
                id: id(91),
                quantity: 1,
                condition,
                disposition,
                checked: true,
              },
            ],
          },
        ],
      );
    await assert.rejects(
      returnCommand("Back to sale"),
      /owner_return_approval_required/,
    );
    await assert.rejects(returnCommand('Back to sale',null),/choose_condition/);
    assert.equal(
      (
        await db.query("select * from sales_visit_events where visit_id=$1", [
          id(90),
        ])
      ).rows.length,
      0,
      "Rejected direct availability rolls back the entire return",
    );
    await returnCommand("Hold for check");
    const actualHeld = (
      await db.query<any>(
        `select * from inventory_units where metadata->>'returnLine'=$1`,
        [id(91)],
      )
    ).rows[0];
    assert.equal(actualHeld.status, "damaged");
    assert.equal(actualHeld.barcode, "ORIGINAL-RETURN");
    assert(!saleableUnit(actualHeld));
    const beforeRelease = (await db.query("select * from inventory_movements"))
      .rows.length;
    const actualRelease = (
      await db.query<any>(
        "select sales_return_disposition_command($1,$2,$3,$4,$5,$6,0,$7) r",
        [
          id(1),
          id(2),
          id(9),
          id(3),
          randomUUID(),
          actualHeld.id,
          "Owner inspected condition after repair",
        ],
      )
    ).rows[0].r.stock;
    assert(saleableUnit(actualRelease));
    assert.equal(actualRelease.barcode, "ORIGINAL-RETURN");
    assert.equal(
      (await db.query("select * from inventory_movements")).rows.length,
      beforeRelease,
    );
  } finally {
    await db.close();
  }
  console.log(
    "PASS optional customer phone and duplicate identity, closed-source original units and unchanged/output fence, owner-only held return release, stale revision rejection, immutable barcode, no restocking and exact replay.",
  );
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
