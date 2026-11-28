import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { blankJob } from "../lib/production/workspace";
const output = process.env.THREADFLO_AMENDMENT_QA_OUT || "/private/tmp/threadflo-production-amendment-qa";
const configured = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
  url = new URL(configured),
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN;
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55498");
assert.match(
  url.pathname,
  /^\/threadflo_production_isolated_amendments_20261125[a-z]$/,
);
assert(token);
async function main() {
  const trace = JSON.parse(
    await readFile(
      `${output}/actual-amendments.json`,
      "utf8",
    ),
  );
  assert.equal(trace.database, url.pathname);
  const db = new Client({ connectionString: configured });
  await db.connect();
  const entity = trace.context.order.entity;
  const http = async (body: any, expected = 200) => {
    const r = await fetch("http://127.0.0.1:3211/api/production/workspace", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-production-test-token": token!,
        cookie: "satvaseekr_dev_auth=1",
      },
      body: JSON.stringify(body),
    });
    const b = await r.json();
    assert.equal(r.status, expected, JSON.stringify(b));
    return b;
  };
  try {
    const original = (
      await db.query("select workspace from production_jobs where id=$1", [
        trace.jobId,
      ])
    ).rows[0].workspace;
    const rejection = (
      await db.query(
        "select r.* from production_change_requests r join production_change_responses a on a.request_id=r.id where r.job_id=$1 and not a.accepted order by r.revision limit 1",
        [trace.jobId],
      )
    ).rows[0];
    assert(rejection);
    const rejectedPiece = rejection.pieces[0];
    const plan = (
      await db.query("select document from production_orders where id=$1", [
        trace.orderId,
      ])
    ).rows[0].document;
    const freshJob = (stock: any) => {
      const j = blankJob(randomUUID(), entity, new Date().toISOString());
      j.worker = original.worker;
      j.process = original.process;
      j.source = original.source;
      j.receiptMode = "grouped";
      j.receiptWorkflowVersion = 2;
      j.receiptReconciliation = "incremental";
      j.orderGroups = [
        {
          id: randomUUID(),
          orderId: plan.id,
          orderRevision: plan.revision,
          snapshot: plan,
        },
      ];
      j.inputs = [
        {
          ...original.inputs.find(
            (m: any) => m.stockId === rejectedPiece.stockId,
          ),
          id: randomUUID(),
          stockId: stock.id,
          quantity: 1,
          used: 0,
          unused: 0,
          short: 0,
          scrap: 0,
          loss: 0,
          orderGroupId: j.orderGroups[0].id,
        },
      ];
      return j;
    };
    const custody = (
      await db.query("select * from inventory_units where id=$1", [
        rejectedPiece.stockId,
      ])
    ).rows[0];
    assert.equal(custody.status, "in_production");
    const blocked = freshJob(custody),
      draft = await http({
        entity,
        command: {
          id: blocked.id,
          revision: 0,
          operationId: randomUUID(),
          action: "save",
          document: blocked,
          payload: {},
        },
      });
    await http(
      {
        entity,
        command: {
          id: blocked.id,
          revision: draft.job.revision,
          operationId: randomUUID(),
          action: "issue",
          payload: {},
        },
      },
      409,
    );
    const receipt = {
      entity,
      command: {
        id: original.id,
        revision: original.revision,
        operationId: randomUUID(),
        action: "receive",
        payload: {
          version: 2,
          location: original.source,
          materials: original.inputs.map((m: any) => ({
            inputId: m.id,
            used: 0,
            unused: m.stockId === rejectedPiece.stockId ? 1 : 0,
          })),
          outputs: [],
        },
      },
    };
    const result = await http(receipt);
    assert.equal(
      result.job.inputs.find((m: any) => m.stockId === rejectedPiece.stockId)
        .unused,
      1,
    );
    const returned = (
      await db.query(
        "select * from inventory_units where barcode=$1 and quantity=1",
        [rejectedPiece.barcode],
      )
    ).rows[0];
    assert.equal(returned.status, "in_stock");
    assert.equal(returned.metadata.returnedFromJob, original.id);
    const newJob = freshJob(returned),
      saved = await http({
        entity,
        command: {
          id: newJob.id,
          revision: 0,
          operationId: randomUUID(),
          action: "save",
          document: newJob,
          payload: {},
        },
      });
    const issue = {
        entity,
        command: {
          id: newJob.id,
          revision: saved.job.revision,
          operationId: randomUUID(),
          action: "issue",
          payload: {},
        },
      },
      issued = await http(issue);
    assert.deepEqual(await http(issue), issued);
    const links = (
      await db.query(
        "select * from production_change_reissues where request_id=$1 and job_id=$2",
        [rejection.id, newJob.id],
      )
    ).rows;
    assert.equal(links.length, 1);
    assert.equal(links[0].piece_barcode, rejectedPiece.barcode);
    const current = (
      await db.query(
        "select * from inventory_units where barcode=$1 and quantity=1",
        [rejectedPiece.barcode],
      )
    ).rows;
    assert.equal(current.length, 1);
    assert.equal(current[0].metadata.productionJob, newJob.id);
    assert.equal(Number(current[0].cost_price), Number(custody.cost_price));
    assert.deepEqual(
      (
        await db.query(
          "select workspace->'orderGroups' snapshots from production_jobs where id=$1",
          [original.id],
        )
      ).rows[0].snapshots,
      original.orderGroups,
    );
    assert.equal(
      (await db.query("select count(*)::int n from accounting_transactions"))
        .rows[0].n,
      Number(trace.protectedState.accounting),
    );
    await writeFile(
      `${output}/reissue-results.json`,
      JSON.stringify(
        {
          rejectedRequest: rejection.id,
          barcode: rejectedPiece.barcode,
          originalJob: original.id,
          newJob: newJob.id,
          receipt,
          issue,
          links,
          originalInstructionsRetained: true,
          noChargeOrAccountingChange: true,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS real API/PG rejection → blocked direct reissue → actual boutique Job Receive → new linked Job Issue; original barcode/cost/history preserved, replay creates one link/slip, no payment or approved charge change.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
