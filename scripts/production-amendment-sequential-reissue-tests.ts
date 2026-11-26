import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { blankJob } from "../lib/production/workspace";
const connection = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
  url = new URL(connection),
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN;
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55498");
assert.match(
  url.pathname,
  /^\/threadflo_production_isolated_amendments_20261125[a-z]$/,
);
assert(token);
async function main() {
  const prior = JSON.parse(
      await readFile(
        "/private/tmp/threadflo-production-amendment-qa/reissue-results.json",
        "utf8",
      ),
    ),
    original = JSON.parse(
      await readFile(
        "/private/tmp/threadflo-production-amendment-qa/actual-amendments.json",
        "utf8",
      ),
    );
  assert.equal(original.database, url.pathname);
  const file =
    "/private/tmp/threadflo-production-amendment-qa/sequential-reissue-results.json";
  let trace: any;
  try {
    trace = JSON.parse(await readFile(file, "utf8"));
    assert.equal(trace.database, url.pathname);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    trace = { database: url.pathname, requests: {}, results: {} };
  }
  const db = new Client({ connectionString: connection });
  await db.connect();
  const save = () => writeFile(file, JSON.stringify(trace, null, 2));
  async function command(key: string, make: () => any) {
    const request = trace.requests[key] || make();
    trace.requests[key] = request;
    await save();
    const r = await fetch("http://127.0.0.1:3211/api/production/workspace", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-production-test-token": token!,
          cookie: "satvaseekr_dev_auth=1",
        },
        body: JSON.stringify(request),
      }),
      result = await r.json();
    assert.equal(r.status, 200, JSON.stringify(result));
    if (trace.results[key]) assert.deepEqual(result, trace.results[key]);
    trace.results[key] = result;
    await save();
    return result;
  }
  try {
    const second = (
        await db.query("select workspace from production_jobs where id=$1", [
          prior.newJob,
        ])
      ).rows[0].workspace,
      money = (
        await db.query("select count(*)::int n from accounting_transactions")
      ).rows[0].n;
    await command("return", () => ({
      entity: second.entity,
      command: {
        id: second.id,
        revision: second.revision,
        operationId: randomUUID(),
        action: "receive",
        payload: {
          version: 2,
          location: second.source,
          materials: second.inputs.map((m: any) => ({
            inputId: m.id,
            used: 0,
            unused: 1,
          })),
          outputs: [],
        },
      },
    }));
    const returned = (
      await db.query(
        "select * from inventory_units where barcode=$1 and quantity=1",
        [prior.barcode],
      )
    ).rows;
    assert.equal(returned.length, 1);
    if (!trace.results.issue) {
      assert.equal(returned[0].status, "in_stock");
      assert.equal(returned[0].metadata.returnedFromJob, second.id);
    }
    const saved = await command("save", () => {
      const job = blankJob(
        randomUUID(),
        second.entity,
        new Date().toISOString(),
      );
      Object.assign(job, {
        worker: second.worker,
        process: second.process,
        source: second.source,
        receiptMode: "grouped",
        receiptWorkflowVersion: 2,
        receiptReconciliation: "incremental",
        orderGroups: second.orderGroups,
        inputs: second.inputs.map((m: any) => ({
          ...m,
          id: randomUUID(),
          stockId: returned[0].id,
          used: 0,
          unused: 0,
          loss: 0,
          scrap: 0,
          short: 0,
        })),
      });
      return {
        entity: second.entity,
        command: {
          id: job.id,
          revision: 0,
          operationId: randomUUID(),
          action: "save",
          document: job,
          payload: {},
        },
      };
    });
    const issued = await command("issue", () => ({
      entity: second.entity,
      command: {
        id: saved.job.id,
        revision: saved.job.revision,
        operationId: randomUUID(),
        action: "issue",
        payload: {},
      },
    }));
    await command("issue", () => {
      throw Error("Retain original issue");
    });
    const pieces = (
      await db.query(
        "select * from inventory_units where barcode=$1 and quantity=1",
        [prior.barcode],
      )
    ).rows;
    assert.equal(pieces.length, 1);
    assert.equal(pieces[0].metadata.productionJob, issued.job.id);
    assert.equal(Number(pieces[0].cost_price), Number(returned[0].cost_price));
    const links = (
      await db.query(
        "select job_id from production_change_reissues where request_id=$1 and piece_barcode=$2 order by job_id",
        [prior.rejectedRequest, prior.barcode],
      )
    ).rows;
    assert(links.some((row) => row.job_id === prior.newJob));
    assert(links.some((row) => row.job_id === issued.job.id));
    assert.equal(links.filter((row) => row.job_id === issued.job.id).length, 1);
    assert.equal(
      (await db.query("select count(*)::int n from accounting_transactions"))
        .rows[0].n,
      money,
    );
    assert.deepEqual(
      (
        await db.query(
          "select workspace->'orderGroups' snapshot from production_jobs where id=$1",
          [prior.newJob],
        )
      ).rows[0].snapshot,
      second.orderGroups,
    );
    trace.proof = {
      barcode: prior.barcode,
      priorIssue: second.id,
      nextIssue: issued.job.id,
      links,
      noAdditionalMoney: true,
    };
    await save();
    console.log(
      "PASS actual API/PostgreSQL refused piece: proven original return/reissue → second boutique return → next sequential issue; same permanent barcode/cost, immutable prior links/source snapshots, exact replay and no money changes.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
