/** Real loopback HTTP + actual Production/Sales RPCs + native PostgreSQL.
 * Replays this harness's exact original operations; never resets or seeds
 * workflow rows. JSON evidence contains fictional IDs only. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { Pool } from "pg";
import { blankJob, type Job } from "../lib/production/workspace";
const connection = process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL || "",
  dbUrl = new URL(connection),
  base = process.env.SALES_API_TEST_BASE || "http://127.0.0.1:3210";
assert(
  ["127.0.0.1", "localhost"].includes(dbUrl.hostname) &&
    dbUrl.port === "55498" &&
    /^\/threadflo_production_fixture_sales_bridge_[a-z0-9_]+$/.test(
      dbUrl.pathname,
    ),
);
assert(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname) &&
    (new URL(base).port === "3210" ||
      (new URL(base).port === "3211" &&
        process.env.BRIDGE_REVIEWED_OUTPUTS === "1" &&
        /^\/threadflo_production_fixture_sales_bridge_reviewed_api_f0[46]$/.test(
          dbUrl.pathname,
        ))),
);
const id = (n: number) =>
    `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  entity = id(4),
  out =
    process.env.BRIDGE_TEST_OUT ||
    "/private/tmp/threadflo-sales-v2-qa/production-bridge/actual-flow.json";
const reviewed = process.env.BRIDGE_REVIEWED_OUTPUTS === "1";
async function main() {
  const db = new Pool({ connectionString: connection });
  let journal: {
    database: string;
    requests: Record<string, { path: string; body: any }>;
    results: Record<string, any>;
  };
  try {
    try {
      journal = JSON.parse(await readFile(out, "utf8"));
      assert.equal(journal.database, dbUrl.pathname);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      assert.equal(
        Number(
          (
            await db.query(
              "select (select count(*) from sales_orders)+(select count(*) from production_jobs)+(select count(*) from sale_entries) n",
            )
          ).rows[0].n,
        ),
        0,
      );
      journal = { database: dbUrl.pathname, requests: {}, results: {} };
    }
    const headers = {
      "content-type": "application/json",
      "x-sales-test-token": process.env.THREADFLO_SALES_TEST_TOKEN || "",
      "x-production-test-token":
        process.env.THREADFLO_PRODUCTION_TEST_TOKEN || "",
      cookie: "satvaseekr_dev_auth=1",
    };
    assert(headers["x-sales-test-token"] && headers["x-production-test-token"]);
    async function read(path: string) {
      const r = await fetch(base + path, { headers }),
        body = await r.json();
      assert.equal(
        r.status,
        200,
        JSON.stringify({ path, status: r.status, body }),
      );
      return body;
    }
    async function command(key: string, path: string, make: () => any) {
      const saved = journal.requests[key] || { path, body: make() };
      assert.equal(saved.path, path);
      journal.requests[key] = saved;
      if (
        reviewed &&
        path === "/api/production/receive-batch" &&
        !saved.body.commands[0].payload.identityReview
      ) {
        const stats = async () =>
            (
              await db.query(
                "select (select count(*) from inventory_units)::int stocks,(select count(*) from inventory_movements)::int movements,(select count(*) from job_receive_records)::int receipts,(select sum(workspace_revision) from production_jobs)::int revisions",
              )
            ).rows[0],
          before = await stats();
        const post = async (body: any) =>
          fetch(base + path + "/prepare", {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          });
        const preparedResponse = await post(saved.body),
          prepared = await preparedResponse.json();
        assert.equal(preparedResponse.status, 200, JSON.stringify(prepared));
        assert.match(
          preparedResponse.headers.get("cache-control") || "",
          /private.*no-store/,
        );
        const repeated = await post({
          commands: saved.body.commands,
          operation: saved.body.operation,
          entity: saved.body.entity,
        });
        assert.equal(repeated.status, 200);
        assert.deepEqual(
          await repeated.json(),
          prepared,
          "Prepare order-independent canonical hash and stable future IDs",
        );
        const foreign = await post({ ...saved.body, entity: randomUUID() });
        assert.equal(
          foreign.status,
          403,
          "Foreign entity cannot prepare identities",
        );
        assert.deepEqual(
          await stats(),
          before,
          "Prepare has zero stock,revision,movement or receipt side effects",
        );
        const tampered = structuredClone(prepared);
        delete tampered.version;
        tampered.commands[0].payload.outputs[0].name += " changed after review";
        const invalid = await fetch(base + path, {
          method: "POST",
          headers,
          body: JSON.stringify(tampered),
        });
        assert.equal(
          invalid.status,
          409,
          "Edited reviewed payload requires a new explicit review",
        );
        assert.deepEqual(
          await stats(),
          before,
          "Rejected proof never mutates stock",
        );
        saved.body = {
          entity: prepared.entity,
          operation: prepared.operation,
          commands: prepared.commands,
        };
      }
      await writeFile(out, JSON.stringify(journal, null, 2));
      const r = await fetch(base + path, {
          method: "POST",
          headers,
          body: JSON.stringify(saved.body),
        }),
        body = await r.json();
      assert.equal(
        r.status,
        200,
        JSON.stringify({ key, status: r.status, body }),
      );
      journal.results[key] = body;
      await writeFile(out, JSON.stringify(journal, null, 2));
      return body;
    }
    const orders: any[] = [];
    for (const [index, qty] of [2, 3].entries()) {
      const result = await command(
        `order${index}`,
        "/api/sales/orders",
        () => ({
          entity,
          operation: randomUUID(),
          action: "save",
          order: {
            id: randomUUID(),
            entity,
            reference: "",
            revision: 0,
            status: "open",
            customer: {
              id: id(10 + index),
              name: `Fictional customer ${index ? "B" : "A"}`,
              phone: "",
            },
            neededBy: "",
            lines: [
              {
                id: randomUUID(),
                kind: "custom",
                productId: id(21),
                name: "Fictional custom lehenga",
                code: "REF-LH12",
                colour: "Maroon",
                size: "M",
                quantity: qty,
                unit: "pcs",
                estimatedRate: 1050,
                fulfilment: "Make",
                instructions: `Original customer ${index} instructions`,
                instructionVersion: 1,
                invoiced: 0,
                cancelled: 0,
              },
            ],
          },
        }),
      );
      orders.push(result.order);
    }
    const pending = await read(`/api/production/orders?entity=${entity}`);
    assert.equal(pending.pending.length, journal.results.plan ? 0 : 2);
    const planned = await command("plan", "/api/production/orders", () => ({
        entity,
        operationId: randomUUID(),
        name: "Fictional two-customer batch",
        workType: "Stitching",
        due: "",
        planLines: orders.map((order) => ({
          orderId: order.id,
          lineId: order.lines[0].id,
          revision: order.revision,
          quantity: order.lines[0].quantity,
        })),
      })),
      plan = planned.order;
    assert.equal(plan.items.length, 2);
    assert.equal(plan.sourceAllocations.length, 2);
    assert.equal(
      (await db.query("select count(*)::int n from inventory_movements"))
        .rows[0].n,
      0,
      "Two SOs and batch PRD must not move stock",
    );
    const drafted = await command(
      "job-draft",
      "/api/production/workspace",
      () => {
        const job = blankJob(randomUUID(), entity, new Date().toISOString()),
          groupId = randomUUID();
        Object.assign(job, {
          name: "Fictional two-customer batch",
          worker: id(12),
          process: "Stitching",
          source: id(5),
          mode: "different",
          receiptMode: "grouped",
          receiptWorkflowVersion: 2,
          receiptReconciliation: "incremental",
          orderGroups: [
            {
              id: groupId,
              orderId: plan.id,
              orderRevision: plan.revision,
              snapshot: plan,
            },
          ],
          inputs: plan.items.map((item: any) => ({
            id: randomUUID(),
            stockId: id(23),
            productId: id(20),
            name: "Fictional cotton production input",
            code: "RAW-BRIDGE",
            unit: "m",
            quantity: item.quantity,
            used: 0,
            unused: 0,
            scrap: 0,
            loss: 0,
            orderGroupId: groupId,
            orderItemId: item.id,
          })),
        });
        return {
          entity,
          command: {
            id: job.id,
            revision: 0,
            operationId: randomUUID(),
            action: "save",
            document: job,
            payload: {},
          },
        };
      },
    );
    const issued = await command(
      "job-issue",
      "/api/production/workspace",
      () => ({
        entity,
        command: {
          id: drafted.job.id,
          revision: drafted.job.revision,
          operationId: randomUUID(),
          action: "issue",
          payload: {},
        },
      }),
    );
    assert.equal(
      (await db.query("select count(*)::int n from job_issue_slips")).rows[0].n,
      1,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select sum(quantity) n from inventory_units where status='in_production'",
          )
        ).rows[0].n,
      ),
      5,
    );
    const output = (job: Job, itemIndex: number, qty: number) => ({
      id: randomUUID(),
      orderGroupId: job.orderGroups![0].id,
      orderItemId: plan.items[itemIndex].id,
      productId: id(21),
      name: "Fictional custom lehenga",
      quantity: qty,
      unit: "pcs",
      stage: "finished",
      colour: "Maroon",
      size: "M",
      allocations: [{ location: id(5), quantity: qty }],
    });
    const received = await command(
      "job-receive-partial",
      "/api/production/receive-batch",
      () => ({
        entity,
        operation: randomUUID(),
        commands: [
          {
            id: issued.job.id,
            revision: issued.job.revision,
            operationId: randomUUID(),
            action: "receive",
            payload: {
              version: 2,
              location: id(5),
              materials: issued.job.inputs.map((input: any, index: number) => ({
                inputId: input.id,
                used: index ? 0 : 1,
                unused: 0,
                allocations: [],
              })),
              outputs: [output(issued.job, 0, 1)],
            },
          },
        ],
      }),
    );
    const partialJob = received.results[0].job;
    assert.equal(partialJob.status, "active");
    assert.equal(
      Number(
        (
          await db.query(
            "select sum(quantity) n from inventory_units where metadata->>'salesOrder' is not null",
          )
        ).rows[0].n,
      ),
      1,
    );
    const finished = await command(
      "job-receive-final",
      "/api/production/receive-batch",
      () => ({
        entity,
        operation: randomUUID(),
        commands: [
          {
            id: partialJob.id,
            revision: partialJob.revision,
            operationId: randomUUID(),
            action: "receive",
            payload: {
              version: 2,
              location: id(5),
              materials: partialJob.inputs.map((input: any, index: number) => ({
                inputId: input.id,
                used: index ? 3 : 1,
                unused: 0,
                allocations: [],
              })),
              outputs: [output(partialJob, 0, 1), output(partialJob, 1, 3)],
            },
          },
        ],
      }),
    );
    assert.equal(finished.results[0].job.status, "completed");
    const stock = (
      await db.query(
        "select * from inventory_units where metadata->>'salesOrder' is not null order by id",
      )
    ).rows;
    assert.equal(stock.length, 5);
    assert.equal(new Set(stock.map((row) => row.barcode)).size, 5);
    if (reviewed) {
      const expected = ["job-receive-partial", "job-receive-final"].flatMap(
        (key) =>
          journal.requests[key].body.commands.flatMap((c: any) =>
            c.payload.identityReview.outputs.flatMap((o: any) => o.pieces),
          ),
      );
      assert.deepEqual(
        stock
          .map((row) => ({
            id: row.id,
            barcode: row.barcode,
            location: row.location_id,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
        expected.sort((a: any, b: any) => a.id.localeCompare(b.id)),
        "Every real committed physical identity equals exactly the employee-reviewed map",
      );
    }
    assert(
      stock.every(
        (row) =>
          row.status === "reserved" &&
          row.barcode.startsWith("UF-") &&
          row.metadata.receiptId &&
          row.metadata.salesOrderLine &&
          row.metadata.productionOrder === plan.id,
      ),
    );
    for (const order of orders) {
      const state = await read(
        `/api/sales/fulfilment?entity=${entity}&order=${order.id}`,
      );
      assert.equal(state.pieces.length, order.lines[0].quantity);
      assert(
        state.pieces.every(
          (row: any) => row.allocated_line === order.lines[0].id,
        ),
        "Actual JR output must remain customer/order allocated",
      );
    }
    journal.results.completedProduction = {
      orders,
      plan,
      job: finished.results[0].job,
      stock: stock.map((row) => ({
        id: row.id,
        barcode: row.barcode,
        quantity: Number(row.quantity),
        sourceOrder: row.metadata.salesOrder,
        sourceLine: row.metadata.salesOrderLine,
        receipt: row.metadata.receiptId,
      })),
    };
    await writeFile(out, JSON.stringify(journal, null, 2));
    console.log(
      "PASS actual HTTP two SOs→one batch PRD→one JI→partial+final JR; five unique real reserved serial pieces retain both original customer allocations, actual receipt lineage, no planning stock movement. Invoice/handover browser continuation pending.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
