import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { productionFixtureDB } from "./production-fixture-db";

const id = (n: number) =>
  `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = await productionFixtureDB();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
   create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);create table company_entities(id uuid primary key,business_group_id uuid);
   create table sales_visits(id uuid primary key,business_id uuid,company_entity_id uuid);
   create table user_profiles(user_id uuid,business_id uuid,role text);create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
   create table operational_idempotency_keys(business_id uuid,operation text,idempotency_key text,request_hash text,status text,response_snapshot jsonb,updated_at timestamptz,unique(business_id,operation,idempotency_key));
   create table sales_orders(id uuid primary key,business_id uuid,business_group_id uuid,company_entity_id uuid,reference text,revision integer,status text,document jsonb);
   create table inventory_units(id uuid primary key,quantity numeric);
   insert into businesses values('${id(1)}');insert into business_groups values('${id(2)}','${id(1)}');insert into company_entities values('${id(3)}','${id(2)}'),('${id(4)}','${id(2)}');
   insert into user_profiles values('${id(5)}','${id(1)}','owner'),('${id(6)}','${id(1)}','sales'),('${id(7)}','${id(1)}','production');
   insert into inventory_units values('${id(8)}',20);`);
    for (const migration of [
      "082_production_planning",
      "093_sales_order_production_planning",
      "20261122052434_production_planning_allocations",
    ])
      await db.exec(
        await readFile(`supabase/migrations/${migration}.sql`, "utf8"),
      );
    const line = {
      id: id(11),
      name: "Custom kurta",
      code: "CK18",
      colour: "Navy",
      kind: "custom",
      fulfilment: "Make",
      quantity: 10,
      invoiced: 0,
      cancelled: 0,
      unit: "pcs",
      instructions: "Navy with gold border",
      instructionVersion: 3,
    };
    const document = {
      id: id(10),
      customer: { id: id(12), name: "Fixture one" },
      neededBy: "2026-12-03",
      lines: [
        line,
        { ...line, id: id(13), fulfilment: "Source" },
        { ...line, id: id(14), kind: "ready" },
      ],
    };
    for (const n of [10, 20, 30])
      await db.query(
        "insert into sales_orders values($1,$2,$3,$4,$5,4,$6,$7)",
        [
          id(n),
          id(1),
          id(2),
          id(3),
          `SO-${n}`,
          "open",
          {
            ...document,
            id: id(n),
            customer: { id: id(n + 2), name: `Customer ${n}` },
            lines:
              n === 10
                ? document.lines
                : [
                    {
                      ...line,
                      id: id(n + 1),
                      instructions: `Customer ${n} custom border`,
                      colour: n === 20 ? "Red" : "Green",
                    },
                  ],
          },
        ],
      );
    const demand = async () =>
      (
        await db.query<any>(
          "select production_unplanned_demand($1,$2,$3) result",
          [id(1), id(2), id(3)],
        )
      ).rows[0].result as any[];
    const selected = (order = 10, quantity = 6) => ({
      orderId: id(order),
      lineId: id(order + 1),
      revision: 4,
      quantity,
    });
    const plan = async (
      lines: any[],
      operation = randomUUID(),
      actor = id(5),
      entity = id(3),
    ) =>
      (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          [
            id(1),
            id(2),
            entity,
            actor,
            operation,
            "Festive run",
            "Stitching",
            "2026-12-03",
            JSON.stringify(lines),
          ],
        )
      ).rows[0].result;
    assert.equal(
      (await demand()).find((row) => row.id === id(10)).lines.length,
      1,
      "Source and ready stock demand are not manufacturing",
    );
    const operation = randomUUID(),
      first = await plan([selected()], operation);
    assert.deepEqual(
      await plan([selected()], operation),
      first,
      "Original response replays exactly",
    );
    assert.equal(first.order.items[0].quantity, 6);
    assert.equal(first.order.sourceAllocations[0].quantity, 6);
    assert.equal(first.order.items[0].instructions.text, line.instructions);
    assert.equal(first.order.items[0].instructions.version, 3);
    assert.equal(
      first.order.items[0].instructions.sourceSnapshot.sourceOrderId,
      id(10),
    );
    let remaining = (await demand()).find((row) => row.id === id(10));
    assert.equal(remaining.lines[0].quantity, 4);
    assert.equal(remaining.lines[0].planned, 6);
    await assert.rejects(plan([selected(10, 7)]), /demand_already_planned/);
    await assert.rejects(
      plan([selected(10, 5)], operation),
      /operation_payload_changed/,
    );
    await assert.rejects(
      plan([selected(20, 1)], randomUUID(), id(6)),
      /planning_scope_denied/,
    );
    await assert.rejects(
      plan([selected(20, 1)], randomUUID(), id(7)),
      /planning_scope_denied/,
    );
    await assert.rejects(
      plan([selected(20, 1)], randomUUID(), id(5), id(4)),
      /source_not_open_in_store/,
    );
    await assert.rejects(
      plan([{ ...selected(20, 1), revision: 3 }]),
      /source_changed/,
    );
    await assert.rejects(plan([selected(20, 0.5)]), /invalid_planned_quantity/);
    await assert.rejects(
      plan([selected(20, 1), selected(20, 1)]),
      /invalid_line_plan/,
    );
    const batch = await plan([selected(10, 4), selected(20, 3)]);
    assert.equal(batch.order.items.length, 2);
    assert.equal(batch.order.sourceAllocations.length, 2);
    assert.notEqual(
      batch.order.items[0].instructions.sourceSnapshot.colour,
      batch.order.items[1].instructions.sourceSnapshot.colour,
    );
    assert.notEqual(
      batch.order.items[0].instructions.text,
      batch.order.items[1].instructions.text,
      "Different customer specifications are not merged",
    );
    assert.equal(
      (await demand()).some((row) => row.id === id(10)),
      false,
      "Fully planned demand leaves Sales Needs production",
    );
    assert.equal(
      (await demand()).find((row) => row.id === id(20)).lines[0].quantity,
      7,
      "Partially planned source remains visible",
    );
    await assert.rejects(
      db.query("select plan_sales_order($1,$2,$3,$4,$5,$6,$7,$8)", [
        id(1),
        id(2),
        id(3),
        id(5),
        randomUUID(),
        id(20),
        4,
        "Stitching",
      ]),
      /use_partial_line_planning/,
      "Old client cannot silently duplicate partial demand",
    );
    await db.query(
      `update sales_orders set document=jsonb_set(document,'{lines,0,code}','"DIFFERENT"') where id=$1`,
      [id(30)],
    );
    const before = Number(
      (await db.query<any>("select count(*) n from production_orders")).rows[0]
        .n,
    );
    await assert.rejects(
      plan([selected(20, 1), selected(30, 1)]),
      /incompatible_batch_lines/,
    );
    assert.equal(
      Number(
        (await db.query<any>("select count(*) n from production_orders"))
          .rows[0].n,
      ),
      before,
      "Invalid second source rolls back the whole plan",
    );
    await db.query(
      `update sales_orders set document=jsonb_set(document,'{lines,0,invoiced}','2') where id=$1`,
      [id(20)],
    );
    assert.equal(
      (await demand()).find((row) => row.id === id(20)).lines[0].quantity,
      7,
      "Invoicing two of three planned units does not subtract the commitment twice",
    );
    await db.query(
      `update sales_orders set document=jsonb_set(document,'{lines,0,invoiced}','8') where id=$1`,
      [id(30)],
    );
    await plan([selected(30, 2)]);
    assert.equal(
      (await demand()).some((row) => row.id === id(30)),
      false,
      "Invoices already present at first planning are excluded from new demand",
    );
    assert.equal(
      Number(
        (await db.query<any>("select sum(quantity) n from inventory_units"))
          .rows[0].n,
      ),
      20,
      "All planning paths move zero stock",
    );
    assert.deepEqual(
      (
        await db.query<any>("select document from sales_orders where id=$1", [
          id(10),
        ])
      ).rows[0].document,
      { ...document, customer: { id: id(12), name: "Customer 10" } },
      "Planning never rewrites the source Sales Order",
    );
    if (db.native) {
      await db.query(
        "insert into sales_orders values($1,$2,$3,$4,$5,4,$6,$7)",
        [
          id(40),
          id(1),
          id(2),
          id(3),
          "SO-40",
          "open",
          { ...document, id: id(40), lines: [{ ...line, id: id(41) }] },
        ],
      );
      const race = await Promise.allSettled([
        plan([selected(40, 7)]),
        plan([selected(40, 7)]),
      ]);
      assert.equal(
        race.filter((result) => result.status === "fulfilled").length,
        1,
      );
      const rejected = race.find(
        (result) => result.status === "rejected",
      ) as PromiseRejectedResult;
      assert.match(rejected.reason.message, /demand_already_planned/);
      assert.equal(
        (await demand()).find((row) => row.id === id(40)).lines[0].quantity,
        3,
      );
      console.log(
        "PASS native PostgreSQL concurrent line planning: two 7-unit plans against 10-unit demand commit only once, leaving 3 units unplanned.",
      );
    }
    for (const fn of [
      "plan_production_lines(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)",
      "production_unplanned_demand(uuid,uuid,uuid)",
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
      "PASS actual SQL line planning: partial/batch allocations, customer and revision snapshots, exact replay, unchanged Sales documents/inventory, remaining-only demand, legacy duplicate guard, invoice baseline, incompatible second-source rollback and role/store fences.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
