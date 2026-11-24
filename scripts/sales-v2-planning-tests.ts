import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { productionFixtureDB } from "./production-fixture-db";

const id = (n: number) =>
  `bb000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = await productionFixtureDB();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
   create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);
   create table company_entities(id uuid primary key,business_group_id uuid);
   create table sales_visits(id uuid primary key,business_id uuid,company_entity_id uuid);
   create table user_profiles(user_id uuid,business_id uuid,role text);
   create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
   create table operational_idempotency_keys(business_id uuid,operation text,idempotency_key text,request_hash text,status text,response_snapshot jsonb,updated_at timestamptz,unique(business_id,operation,idempotency_key));
   create table sales_orders(id uuid primary key,business_id uuid,business_group_id uuid,company_entity_id uuid,reference text,revision integer,status text,document jsonb);
   insert into businesses values('${id(1)}');insert into business_groups values('${id(2)}','${id(1)}');
   insert into company_entities values('${id(3)}','${id(2)}'),('${id(4)}','${id(2)}');
   insert into user_profiles values('${id(5)}','${id(1)}','owner'),('${id(6)}','${id(1)}','sales');`);
    for (const name of [
      "082_production_planning",
      "093_sales_order_production_planning",
      "20261122052434_production_planning_allocations",
    ])
      await db.exec(await readFile(`supabase/migrations/${name}.sql`, "utf8"));
    const line = (n: number, quantity = 10) => ({
      id: id(n + 1),
      kind: "custom",
      fulfilment: "Make",
      name: "Reference kurta",
      code: "REF-LH12",
      unit: "pcs",
      quantity,
      invoiced: 0,
      cancelled: 0,
      instructionVersion: 1,
      instructions: `Customer ${n} border`,
    });
    async function demand(n: number, quantity = 10) {
      const doc = {
        id: id(n),
        customer: { id: id(n + 2), name: `Customer ${n}` },
        neededBy: "",
        lines: [line(n, quantity)],
      };
      await db.query(
        "insert into sales_orders values($1,$2,$3,$4,$5,1,$6,$7)",
        [id(n), id(1), id(2), id(3), `SO-${n}`, "open", doc],
      );
      return doc;
    }
    const selected = (n: number, quantity: number) => ({
      orderId: id(n),
      lineId: id(n + 1),
      revision: 1,
      quantity,
    });
    async function plan(
      lines: unknown[],
      operation = randomUUID(),
      actor = id(5),
      entity = id(3),
    ) {
      return (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          [
            id(1),
            id(2),
            entity,
            actor,
            operation,
            "Compatible run",
            "Stitching",
            "",
            JSON.stringify(lines),
          ],
        )
      ).rows[0].result;
    }
    await demand(10, 2);
    await demand(20, 3);
    const legacy = (
      await db.query<any>(
        "select plan_sales_order($1,$2,$3,$4,$5,$6,1,$7) result",
        [id(1), id(2), id(3), id(5), randomUUID(), id(10), "Stitching"],
      )
    ).rows[0].result;
    const jsonPlan = await plan([selected(20, 2)]);
    const before = (
      await db.query<any>(
        "select id,document,revision from production_orders order by id",
      )
    ).rows;
    await db.exec(
      await readFile(
        "supabase/migrations/20261123084953_sales_v2_production_junction.sql",
        "utf8",
      ),
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select id,document,revision from production_orders order by id",
        )
      ).rows,
      before,
      "Backfill never rewrites historical PRDs/revisions",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from production_plan_allocations",
        )
      ).rows[0].n,
      2,
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from pg_indexes where indexname='production_order_saved_demand'",
        )
      ).rows[0].n,
      0,
      "093 unique index removed",
    );
    assert.equal(
      (await plan([selected(20, 1)])).order.items[0].quantity,
      1,
      "JSON plan backfill counts prior quantity",
    );
    assert.equal(legacy.order.sourceOrderId, id(10));
    assert.equal(jsonPlan.order.sourceAllocations[0].orderId, id(20));
    await demand(30);
    await demand(40);
    await demand(50);
    await demand(60);
    const operation = randomUUID(),
      first = await plan([selected(30, 6)], operation);
    assert.deepEqual(await plan([selected(30, 6)], operation), first);
    await assert.rejects(
      plan([selected(30, 5)], operation),
      /operation_payload_changed/,
    );
    const second = await plan([selected(30, 4)]);
    assert.notEqual(first.order.id, second.order.id);
    await assert.rejects(plan([selected(30, 1)]), /demand_already_planned/);
    const batch = await plan([selected(40, 2), selected(50, 3)]);
    assert.equal(
      batch.order.items.reduce((n: number, i: any) => n + i.quantity, 0),
      5,
    );
    const allocations = (
      await db.query<any>(
        "select sales_order_id,quantity,source_snapshot from production_plan_allocations where production_order_id=$1 order by sales_order_id",
        [batch.order.id],
      )
    ).rows;
    assert.deepEqual(
      allocations.map((a) => Number(a.quantity)),
      [2, 3],
    );
    assert.notEqual(
      allocations[0].source_snapshot.customer.id,
      allocations[1].source_snapshot.customer.id,
    );
    await assert.rejects(
      plan([selected(40, 1)], randomUUID(), id(6)),
      /planning_scope_denied/,
    );
    await assert.rejects(
      plan([selected(40, 1)], randomUUID(), id(5), id(4)),
      /source_not_open_in_store/,
    );
    await db.query("update sales_orders set revision=2 where id=$1", [id(40)]);
    await assert.rejects(plan([selected(40, 1)]), /source_changed/);
    const changed = structuredClone(first.order);
    changed.items[0].quantity = 9;
    await assert.rejects(
      db.query("select save_production_order($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        id(5),
        randomUUID(),
        "different",
        changed,
      ]),
      /linked_plan_requires_impact_review/,
    );
    if (db.native) {
      const race = await Promise.allSettled([
        plan([selected(60, 7)]),
        plan([selected(60, 7)]),
      ]);
      assert.equal(
        race.filter((r) => r.status === "fulfilled").length,
        1,
        "Two real transactions cannot both plan 7/10",
      );
      assert.equal(
        (
          await db.query<any>(
            "select sum(quantity) n from production_plan_allocations where sales_order_id=$1",
            [id(60)],
          )
        ).rows[0].n,
        "7.000",
      );
    }
    const grants = (
      await db.query<any>(
        "select has_table_privilege('authenticated','production_plan_allocations','select') readable,has_table_privilege('service_role','production_plan_allocations','update') mutable",
      )
    ).rows[0];
    assert.equal(grants.readable, false);
    assert.equal(grants.mutable, false);
    console.log(
      "PASS Sales V2 planning junction: immutable legacy/JSON backfill, removed 093 unique index, 6+4, 2+3 separate customer attribution, replay/hash, stale/scope and linked-plan mutation guards" +
        (db.native ? ", native concurrent 7/10 conflict" : ""),
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
