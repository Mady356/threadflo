import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import {
  productionCommand,
  productionLocalDB,
  closeProductionDB,
  productionHomePage,
} from "../lib/server/production-workspace";
import { blankJob, heldStock, type Job } from "../lib/production/workspace";
import { jobNextAction, jobScanQuery } from "../lib/production/presentation";
import type { OperationalActor } from "../lib/server/operational/authz";
const actor: OperationalActor = {
  userId: "00000000-0000-4000-8000-000000000001",
  businessId: "00000000-0000-4000-8000-000000000002",
  businessGroupId: "00000000-0000-4000-8000-000000000003",
  role: "owner",
  isDemo: true,
};
const entity = "00000000-0000-4000-8000-000000000004";
async function main() {
  const db = productionLocalDB();
  assert(db);
  assert.equal(
    (await db.query("select current_database() name")).rows[0].name,
    "threadflo_production_isolated_workflows_20261011",
  );
  const migration = await readFile(
    "supabase/migrations/059_record_context_workflows.sql",
    "utf8",
  );
  await db.query(migration);
  const source = (
    await db.query(
      "select * from inventory_locations where company_entity_id=$1 limit 1",
      [entity],
    )
  ).rows[0];
  const worker = (
    await db.query(
      "select * from external_parties where business_group_id=$1 limit 1",
      [actor.businessGroupId],
    )
  ).rows[0];
  const pid = randomUUID(),
    sid = randomUUID();
  await db.query(
    "insert into products(id,sku,title,status,business_group_id,metadata) values($1,$2,'Blue kurta acceptance fixture','active',$3,$4)",
    [
      pid,
      pid,
      actor.businessGroupId,
      { thumbnail_url: "/visual-decomposition/kurta_front.png" },
    ],
  );
  await db.query(
    "insert into inventory_units(id,product_id,sku,status,quantity,location_id,company_entity_id,metadata) values($1,$2,'KURTA-TEST','in_stock',20,$3,$4,'{\"unit\":\"pcs\"}')",
    [sid, pid, source.id, entity],
  );
  let job: Job = blankJob(randomUUID(), entity, new Date().toISOString());
  job.worker = worker.id;
  job.process = "Embroidery";
  job.source = source.id;
  job.inputs = [
    {
      id: randomUUID(),
      stockId: sid,
      productId: pid,
      name: "Blue kurta acceptance fixture",
      code: "KURTA-TEST",
      unit: "pcs",
      quantity: 20,
      used: 0,
      unused: 0,
      scrap: 0,
      loss: 0,
    },
  ];
  async function command(action: any, payload: any = {}, document?: Job) {
    const result = await productionCommand(actor, entity, {
      id: job.id,
      revision: job.revision,
      operationId: randomUUID(),
      action,
      payload,
      document,
    });
    job = result.job;
    return result;
  }
  await command("save", {}, job);
  await command("issue");
  await command("receive", {
    location: source.id,
    lines: [{ outputId: job.outputs[0].id, quantity: 12, held: 0 }],
  });
  assert.equal(job.outputs[0].quantity - job.outputs[0].returned, 8);
  const result = await command("receive", {
    location: source.id,
    lines: [
      {
        outputId: job.outputs[0].id,
        quantity: 5,
        held: 1,
        reason: "Inspection",
      },
    ],
  });
  assert.equal(job.outputs[0].returned, 17);
  assert.equal(job.outputs[0].accepted, 16);
  assert.equal(job.outputs[0].quantity - job.outputs[0].returned, 3);
  const stocks = (
    await db.query(
      "select * from inventory_units where metadata->>'productionJob'=$1",
      [job.id],
    )
  ).rows.map((s) => ({ ...s, quantity: Number(s.quantity) }));
  assert.equal(
    heldStock(job, stocks).reduce((n, s) => n + s.quantity, 0),
    1,
  );
  assert.equal(jobNextAction(job, stocks).label, "Receive items");
  assert.deepEqual(jobScanQuery("THREADFLO JOB " + job.reference), {
    reference: job.reference,
  });
  assert.deepEqual(
    jobScanQuery("https://app.threadflo.in/production?job=" + job.id),
    { id: job.id },
  );
  assert.deepEqual(jobScanQuery("KURTA-TEST"), { search: "KURTA-TEST" });
  const page = await productionHomePage(actor, entity, {
    filter: "All",
    query: worker.name,
    offset: 0,
    limit: 20,
  });
  assert(
    page.jobs.some((j: Job) => j.id === job.id),
    "worker name resolves saved job",
  );
  assert(
    page.products.some((p: any) => p.id === pid && p.metadata.thumbnail_url),
  );
  assert(page.stocks.some((s: any) => s.metadata.condition === "held"));
  const sales = new Pool({
    connectionString: "postgresql://127.0.0.1:55440/threadflo_sales_20261001",
  });
  try {
    await sales.query(migration);
    for (const [status, fulfilled, due, credit, expected] of [
      ["active", false, 0, false, "In progress"],
      ["confirmed", false, 0, false, "In progress"],
      ["confirmed", true, 100, false, "In progress"],
      ["confirmed", true, 100, true, "Completed"],
      ["confirmed", true, 0, false, "Completed"],
    ]) {
      const row = (
        await sales.query("select sales_workflow_state($1,$2,$3,$4) state", [
          status,
          fulfilled,
          due,
          credit,
        ])
      ).rows[0];
      assert.equal(row.state, expected);
    }
    const home = (
      await sales.query(
        "select sales_home_page($1,$2,$3,'All','',0,50) result",
        [
          "20000000-0000-4000-8000-000000000002",
          "20000000-0000-4000-8000-000000000003",
          "20000000-0000-4000-8000-000000000004",
        ],
      )
    ).rows[0].result;
    assert(home.visits.length > 0);
    assert.deepEqual(Object.keys(home.counts).sort(), [
      "Completed",
      "In progress",
    ]);
    assert(
      home.visits.every((r: any) =>
        ["Completed", "In progress"].includes(r.lifecycle),
      ),
    );
    const foreign = (
      await sales.query(
        "select sales_home_page($1,$2,$3,'All','',0,50) result",
        [randomUUID(), randomUUID(), "20000000-0000-4000-8000-000000000004"],
      )
    ).rows[0].result;
    assert.equal(foreign.visits.length, 0);
  } finally {
    await sales.end();
  }
  console.log(
    "PASS persisted workflow acceptance: 20 issued, 17 returned / 16 accepted / 1 held / 3 with worker; exact slip parsing; worker search/photos/custody; sales lifecycle/credit/draft isolation.",
  );
  console.log(
    JSON.stringify({
      job: job.id,
      product: pid,
      source: source.id,
      entity,
      operation: result.operationId,
    }),
  );
  await closeProductionDB();
}
main().catch(async (e) => {
  console.error(e);
  await closeProductionDB();
  process.exitCode = 1;
});
