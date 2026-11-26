/** Actual local HTTP -> Production authorization -> native PostgreSQL.
 * Creates only uniquely identified fictional source/workers; no hosted access. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN;
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
    `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  old = process.argv.includes("--old-schema");
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    const source = randomUUID(),
      line = randomUUID(),
      worker = randomUUID(),
      supplier = randomUUID(),
      archived = randomUUID();
    const document = {
      id: source,
      entity: id(4),
      revision: 0,
      customer: { id: id(6), name: "Fictional plan customer" },
      neededBy: "2026-11-28",
      lines: [
        {
          id: line,
          kind: "custom",
          name: "Fictional assignment kurta",
          code: "PREFERRED-ONLY",
          colour: "Navy",
          size: "M",
          quantity: 10,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Make",
          instructions: "Original retained specifications",
        },
      ],
    };
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
      id(2),
      id(3),
      id(1),
      id(4),
      randomUUID(),
      JSON.stringify(document),
    ]);
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type,metadata) values($1,$2,'Fictional active preference','tailor','{}'),($3,$2,'Fictional supplier not worker','supplier','{}'),($4,$2,'Fictional archived worker','tailor','{\"archived\":true}')",
      [worker, id(3), supplier, archived],
    );
    const request = {
      entity: id(4),
      operationId: randomUUID(),
      name: "Fictional scoped worker plan",
      workType: "Stitching",
      due: "2026-11-28",
      preferredWorkerId: worker,
      planLines: [{ orderId: source, lineId: line, revision: 1, quantity: 1 }],
    };
    const http = async (body: unknown) => {
      const response = await fetch(base + "/api/production/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-production-test-token": token!,
          cookie: "satvaseekr_dev_auth=1",
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const original = await db.query(
      "select document from sales_orders where id=$1",
      [source],
    );
    if (old) {
      assert.equal(
        (
          await db.query(
            "select to_regprocedure('public.production_planned_assignment_version()') installed",
          )
        ).rows[0].installed,
        null,
      );
      const response = await http(request);
      assert.equal(response.status, 503, JSON.stringify(response));
      assert.equal(
        (
          await db.query(
            "select count(*)::int count from production_plan_allocations where sales_order_id=$1",
            [source],
          )
        ).rows[0].count,
        0,
      );
      console.log(
        "PASS old-schema actual HTTP preferred planning fails closed503, no allocation or worker preference silently lost.",
      );
      return;
    }
    for (const preferredWorkerId of [supplier, archived, randomUUID()]) {
      const result = await http({
        ...request,
        operationId: randomUUID(),
        preferredWorkerId,
      });
      assert.equal(result.status, 409, JSON.stringify(result));
      assert.match(result.body.error, /preferred worker.*unavailable/i);
    }
    const invalid = await http({
      ...request,
      operationId: randomUUID(),
      preferredWorkerId: "not-a-uuid",
    });
    assert.equal(invalid.status, 400);
    const wrongScope = await http({
      ...request,
      operationId: randomUUID(),
      entity: randomUUID(),
    });
    assert.equal(wrongScope.status, 403);
    const confirmed = await http(request);
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed));
    assert.equal(confirmed.body.order.preferredWorkerId, worker);
    assert.deepEqual(confirmed.body.order.preferredWorker, {
      id: worker,
      name: "Fictional active preference",
    });
    assert.equal(confirmed.body.order.sourceAllocations.length, 1);
    const listResponse = await fetch(
      `${base}/api/production/orders?entity=${id(4)}`,
      {
        headers: {
          "x-production-test-token": token!,
          cookie: "satvaseekr_dev_auth=1",
        },
      },
    );
    const list = await listResponse.json();
    assert.equal(listResponse.status, 200, JSON.stringify(list));
    assert.equal(
      list.orders.find(
        (order: { id: string }) => order.id === confirmed.body.order.id,
      )?.workState,
      "planned",
      "Complete actual scoped history, not planned document status alone, proves no issued work",
    );
    await db.query(
      "update external_parties set name='Later archived',metadata='{\"archived\":true}' where id=$1",
      [worker],
    );
    const replay = await http(request);
    assert.equal(replay.status, 200, JSON.stringify(replay));
    assert.deepEqual(
      replay.body,
      confirmed.body,
      "Exact retry uses original immutable preference after worker change",
    );
    const badManual = await http({
      entity: id(4),
      operationId: randomUUID(),
      order: {
        ...confirmed.body.order,
        id: randomUUID(),
        sourceAllocations: undefined,
        sourceOrderId: undefined,
        sourceRevision: undefined,
        planningVersion: undefined,
        revision: 0,
      },
    });
    assert.equal(badManual.status, 409, JSON.stringify(badManual));
    assert.deepEqual(
      (
        await db.query("select document from sales_orders where id=$1", [
          source,
        ])
      ).rows,
      original.rows,
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int count from production_plan_allocations where sales_order_id=$1",
          [source],
        )
      ).rows[0].count,
      1,
    );
    console.log(
      "PASS actual HTTP preferred planning: active scoped worker saved immutably, supplier/archive/missing/invalid/scope guards, exact replay after archival, generic manual-save forgery blocked, unchanged SO and one original allocation.",
    );
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
