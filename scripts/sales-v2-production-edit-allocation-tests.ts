import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesProductionBridgeFixture } from "./sales-v2-production-bridge-fixture";
import { id } from "./sales-v2-financial-fixture";

/** Fictional SQL boundary test, separate from the unseeded real-browser journey.
 * Uses the unchanged source planner and the actual protected amendment RPC. */
async function main() {
  const db = await salesProductionBridgeFixture();
  try {
    const sources: any[] = [];
    for (const quantity of [6, 3, 6]) {
      const order = {
        id: randomUUID(),
        entity: id(3),
        revision: 0,
        customer: { id: id(200) },
        neededBy: "",
        lines: [
          {
            id: randomUUID(),
            kind: "custom",
            name: "Fictional edit boundary",
            code: "SAME-REF",
            productId: id(6),
            quantity,
            unit: "pcs",
            estimatedRate: 100,
            fulfilment: "Make",
            instructions: "Original source instructions",
          },
        ],
      };
      sources.push(
        (
          await db.query<any>(
            "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
            [id(1), id(2), id(9), id(3), randomUUID(), order],
          )
        ).rows[0].result.order,
      );
    }
    const planned = async (selections: [number, number][]) =>
      (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,'Fictional edit test','Stitching','',$6) result",
          [
            id(1),
            id(2),
            id(3),
            id(9),
            randomUUID(),
            JSON.stringify(
              selections.map(([n, quantity]) => ({
                orderId: sources[n].id,
                lineId: sources[n].lines[0].id,
                revision: 1,
                quantity,
              })),
            ),
          ],
        )
      ).rows[0].result.order;
    let plan = await planned([
      [0, 4],
      [1, 3],
    ]);
    const originalAllocations = (
      await db.query<any>(
        "select * from production_plan_allocations where production_order_id=$1 order by production_item_id",
        [plan.id],
      )
    ).rows;
    const protectedState = async () =>
      (
        await db.query<any>(
          "select (select jsonb_agg(document order by id) from sales_orders) orders,(select count(*)::int from inventory_movements) moves,(select count(*)::int from accounting_transactions) money,(select count(*)::int from production_jobs) jobs",
        )
      ).rows[0];
    const before = await protectedState();
    const command = (quantity: number) => ({
      version: 1,
      action: "edit",
      entity: id(3),
      orderId: plan.id,
      revision: plan.revision,
      operationId: randomUUID(),
      due: "",
      contact: "Fictional contact",
      internalNotes: "Production only",
      items: plan.items.map((item: any, n: number) => ({
        id: item.id,
        description: item.description,
        instructions: item.instructions.text,
        quantity: n === 0 ? quantity : item.quantity,
      })),
    });
    const commit = async (request: any, actor = id(9)) =>
      (
        await db.query<any>(
          "select commit_production_order_amendment($1,$2,$3,$4,$5,$6) result",
          [id(1), id(2), id(3), actor, request.operationId, request],
        )
      ).rows[0].result;
    const decrease = command(2),
      result = await commit(decrease);
    assert.deepEqual(
      await commit(decrease),
      result,
      "Exact retry creates one revision/allocation edit",
    );
    plan = result.order;
    assert.equal(
      Number(
        (
          await db.query<any>(
            "select quantity from production_plan_allocations where production_order_id=$1 and production_item_id=$2",
            [plan.id, plan.items[0].id],
          )
        ).rows[0].quantity,
      ),
      2,
    );
    await planned([[0, 3]]);
    await assert.rejects(
      commit(command(4)),
      /demand_already_planned/,
      "Another plan's claimed demand is never overwritten",
    );
    await assert.rejects(
      commit({ ...decrease, operationId: randomUUID() }),
      /order_revision_conflict/,
    );
    await assert.rejects(commit(command(1), randomUUID()), /scope_denied/);
    await assert.rejects(
      db.query(
        "update production_orders set document=jsonb_set(document,'{items,0,quantity}','1') where id=$1",
        [plan.id],
      ),
      /linked_plan_requires_impact_review/,
    );
    await assert.rejects(
      db.query(
        "update production_plan_allocations set quantity=1 where production_order_id=$1",
        [plan.id],
      ),
      /allocation_requires_audited_production_edit/,
    );
    await assert.rejects(
      db.query(
        "update production_plan_allocations set source_revision=2 where production_order_id=$1",
        [plan.id],
      ),
      /original_allocation_snapshot_locked/,
    );
    await assert.rejects(
      db.query(
        "delete from production_plan_allocations where production_order_id=$1",
        [plan.id],
      ),
      /production_allocation_history_required/,
    );
    const releasedId = plan.items[0].id;
    plan = (await commit(command(0))).order;
    assert.equal(plan.items.length, 1);
    const allocations = (
      await db.query<any>(
        "select * from production_plan_allocations where production_order_id=$1 order by production_item_id",
        [plan.id],
      )
    ).rows;
    assert.equal(
      Number(
        allocations.find((row) => row.production_item_id === releasedId)
          .quantity,
      ),
      0,
      "Released unissued allocation retained as history",
    );
    assert.deepEqual(
      allocations.map(({ quantity, ...row }) => row),
      originalAllocations.map(({ quantity, ...row }) => row),
      "Original source identities, snapshots, baselines, creator and date unchanged",
    );
    assert.deepEqual(
      await protectedState(),
      before,
      "No customer/source, stock, custody, money or JI changes",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from production_order_revisions where order_id=$1",
          [plan.id],
        )
      ).rows[0].n,
      2,
    );
    // Explicitly seeded issued-work boundary fixture, not a claimed UI issue.
    // The separate connected browser test performs all JI/JR operations itself.
    plan = await planned([[2, 6]]);
    const issuedItem = structuredClone(plan.items[0]),
      jobId = randomUUID(),
      stockId = randomUUID(),
      groupId = randomUUID();
    const job = {
      id: jobId,
      entity: id(3),
      status: "active",
      worker: id(40),
      revision: 1,
      ref: "FICTIONAL-ISSUED-BOUNDARY",
      process: "Stitching",
      instructions: "Original issued work",
      orderGroups: [
        { id: groupId, orderId: plan.id, snapshot: structuredClone(plan) },
      ],
      inputs: [
        {
          id: randomUUID(),
          stockId,
          productId: id(6),
          unit: "pcs",
          quantity: 1,
          orderGroupId: groupId,
          orderItemId: issuedItem.id,
        },
      ],
    };
    await db.exec(
      "begin;select set_config('threadflo.production_workspace','on',true);",
    );
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,barcode,metadata) values($1,$2,$3,$4,1,'in_production','FICTIONAL-EDIT-PIECE','{\"unit\":\"pcs\",\"physicalIdentityVersion\":1}')",
      [stockId, id(6), id(3), id(5)],
    );
    await db.query(
      "insert into production_jobs(id,business_group_id,company_entity_id,status,workspace,workspace_revision) values($1,$2,$3,'active',$4,1)",
      [jobId, id(2), id(3), job],
    );
    await db.exec("commit");
    const issuedState = (
      await db.query<any>(
        "select (select workspace from production_jobs where id=$1) job,(select to_jsonb(s) from inventory_units s where id=$2) stock",
        [jobId, stockId],
      )
    ).rows[0];
    const split = command(3);
    split.items[0].instructions = "Revised unissued work only";
    plan = (await commit(split)).order;
    assert.equal(
      plan.items.length,
      2,
      "New unissued instructions split off the locked issued item",
    );
    assert.equal(plan.items[0].quantity, 1);
    assert.deepEqual(
      { ...plan.items[0], quantity: 6 },
      issuedItem,
      "Issued identity and original instructions remain unchanged",
    );
    assert.equal(plan.items[1].quantity, 3);
    const splitRows = (
      await db.query<any>(
        "select * from production_plan_allocations where production_order_id=$1 order by created_at,production_item_id",
        [plan.id],
      )
    ).rows;
    assert.equal(splitRows.length, 2);
    assert.equal(
      Number(
        splitRows.find((row) => row.production_item_id === issuedItem.id)
          .quantity,
      ),
      1,
    );
    assert.equal(
      Number(
        splitRows.find((row) => row.production_item_id === plan.items[1].id)
          .quantity,
      ),
      3,
    );
    assert.deepEqual(
      splitRows[0].source_snapshot,
      splitRows[1].source_snapshot,
      "Split inherits the immutable original customer snapshot",
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select workspace from production_jobs where id=$1) job,(select to_jsonb(s) from inventory_units s where id=$2) stock",
          [jobId, stockId],
        )
      ).rows[0],
      issuedState,
      "Split changes no actual JI or piece custody",
    );
    console.log(
      "PASS source-linked protected edits reconcile actual quantities, preserve original snapshots and zero-quantity history; issued/unissued split retains original JI and source snapshot; replay, competing allocation bounds, stale/foreign/direct bypass and deletion guards; no source/stock/custody/money changes.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
