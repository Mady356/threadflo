import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    assert.equal(
      (
        await db.query<{ installed: boolean }>(
          "select to_regprocedure('public.production_planned_assignment_version()') is not null installed",
        )
      ).rows[0].installed,
      false,
    );
    await db.exec(
      await readFile(
        "supabase/migrations/20261124073300_production_preferred_worker_plan.sql",
        "utf8",
      ),
    );
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type,metadata) values($1,$2,'Actual preferred worker','tailor','{}'),($3,$2,'Archived worker','tailor','{\"archived\":true}'),($4,$2,'Supplier only','supplier','{}')",
      [id(800), id(2), id(801), id(802)],
    );
    await db.query(
      "insert into business_groups(id,auth_business_id) values($1,$2)",
      [id(803), id(1)],
    );
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Other business worker','tailor')",
      [id(804), id(803)],
    );
    const order = {
      id: randomUUID(),
      entity: id(3),
      revision: 0,
      customer: { id: id(200) },
      neededBy: "2026-11-28",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional kurta",
          code: "REF-KURTA",
          colour: "Navy",
          size: "M",
          quantity: 10,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Make",
          instructions: "Immutable source specification",
        },
      ],
    };
    const saved = (
      await db.query<{ result: { order: typeof order } }>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [id(1), id(2), id(9), id(3), randomUUID(), JSON.stringify(order)],
      )
    ).rows[0].result.order;
    const sourceLine = {
      orderId: order.id,
      lineId: order.lines[0].id,
      revision: 1,
      quantity: 1,
    };
    const operation = randomUUID(),
      lines = [{ ...sourceLine, preferredWorkerId: id(800) }];
    const commit = async (
      values: Array<typeof sourceLine & { preferredWorkerId?: string }> = lines,
      op = operation,
      actor = id(9),
    ) =>
      (
        await db.query<{
          result: {
            order: {
              id: string;
              preferredWorkerId?: string;
              preferredWorker?: { id: string; name: string };
              sourceAllocations: unknown[];
            };
            operationId: string;
          };
        }>("select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result", [
          id(1),
          id(2),
          id(3),
          actor,
          op,
          "Explicitly preferred worker plan",
          "Stitching",
          "2026-11-28",
          JSON.stringify(values),
        ])
      ).rows[0].result;
    const counts = async () =>
      (
        await db.query<{ stock: number; jobs: number }>(
          "select(select count(*) from inventory_movements)::int stock,(select count(*) from production_jobs)::int jobs",
        )
      ).rows[0];
    const before = await counts(),
      result = await commit();
    assert.equal(result.order.preferredWorkerId, id(800));
    assert.deepEqual(result.order.preferredWorker, {
      id: id(800),
      name: "Actual preferred worker",
    });
    assert.equal(result.order.sourceAllocations.length, 1);
    assert.deepEqual(await counts(), before);
    await db.query(
      "update external_parties set name='Later renamed',metadata='{\"archived\":true}' where id=$1",
      [id(800)],
    );
    assert.deepEqual(
      await commit(),
      result,
      "Exact retry preserves committed chosen worker even after archival/rename",
    );
    await assert.rejects(
      commit([{ ...sourceLine, preferredWorkerId: id(801) }]),
      /operation_payload_changed/,
    );
    for (const worker of [id(800), id(801), id(802), id(804), id(899)])
      await assert.rejects(
        commit([{ ...sourceLine, preferredWorkerId: worker }], randomUUID()),
        /preferred_worker_unavailable/,
      );
    await assert.rejects(
      commit(
        [{ ...sourceLine, preferredWorkerId: "not-a-uuid" }],
        randomUUID(),
      ),
      /invalid_preferred_worker/,
    );
    await assert.rejects(
      commit(
        [{ ...sourceLine, preferredWorkerId: id(801) }],
        randomUUID(),
        id(899),
      ),
      /scope_denied/,
    );
    const legacy = await commit([sourceLine], randomUUID());
    assert.equal(legacy.order.preferredWorkerId, undefined);
    assert.deepEqual(
      (
        await db.query<{ document: typeof saved }>(
          "select document from sales_orders where id=$1",
          [order.id],
        )
      ).rows[0].document,
      saved,
      "Original SO remains unchanged",
    );
    assert.deepEqual(
      await counts(),
      before,
      "Preferences never create an issue or stock effect",
    );
    for (const role of ["anon", "authenticated"])
      assert.equal(
        (
          await db.query<{ allowed: boolean }>(
            "select has_function_privilege($1,'production_planned_assignment_version()','execute') allowed",
            [role],
          )
        ).rows[0].allowed,
        false,
      );
    assert.equal(
      (
        await db.query<{ prosecdef: boolean }>(
          "select prosecdef from pg_proc where oid='public.production_planned_assignment_version()'::regprocedure",
        )
      ).rows[0].prosecdef,
      false,
    );
    console.log(
      "PASS preferred planning worker: scoped active real worker only, immutable saved ID/name, later archive/rename exact replay, changed-payload/role/foreign/supplier/archived rejection, legacy nine-argument compatibility, unchanged SO/allocations, zero Job Issue/stock effects, default-deny capability.",
    );
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
