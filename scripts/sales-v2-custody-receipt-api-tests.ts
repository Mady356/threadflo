/** Actual loopback Next custody routes -> scoped actor -> native PostgreSQL.
 * Fictional records only; never connects to or alters hosted Supabase. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(connection),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(token && ["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    assert(
      (
        await db.query(
          "select to_regclass('sales_customer_custody_issue_receipts') t",
        )
      ).rows[0].t,
      "Reviewed custody receipt migration must already be installed locally",
    );
    const customer = randomUUID(),
      worker = randomUUID(),
      custody = randomUUID();
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Fictional custody API customer','0000006641')",
      [customer, id(3)],
    );
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Fictional custody API tailor','tailor')",
      [worker, id(3)],
    );
    const headers = {
      "content-type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    async function http(path: string, body?: unknown) {
      const r = await fetch(base + path, {
        headers,
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: await r.json() };
    }
    const intake = {
      entity: id(4),
      id: custody,
      operation: randomUUID(),
      request: {
        action: "intake",
        revision: 0,
        customer,
        location: id(5),
        garment: "Customer blue blouse",
        instructions: "Shorten sleeves",
        quote: 1200,
        received: true,
      },
    };
    const received = await http("/api/sales/custody", intake);
    assert.equal(received.status, 200, JSON.stringify(received));
    assert.equal(received.body.issueReceipt, null);
    const baseline = (
      await db.query(
        "select (select count(*) from inventory_units)::int stock,(select count(*) from inventory_movements)::int movements,(select count(*) from production_jobs)::int jobs,(select count(*) from sale_entries)::int sales,(select count(*) from sales_receipts)::int payments",
      )
    ).rows[0];
    const request = {
      entity: id(4),
      id: custody,
      operation: randomUUID(),
      request: {
        action: "issue",
        revision: 1,
        karigar: worker,
        confirmed: true,
      },
    };
    const sent = await http("/api/sales/custody", request);
    assert.equal(sent.status, 200, JSON.stringify(sent));
    assert.equal(sent.body.issueReceipt.id, request.operation);
    assert.equal(
      sent.body.issueReceipt.reference,
      `JI/${request.operation.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
    );
    assert.equal(sent.body.issueReceipt.sourceType, "customer_custody");
    assert.equal(sent.body.issueReceipt.snapshot.ownership, "customer");
    const replay = await http("/api/sales/custody", request);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, sent.body);
    const recovered = await http(
      `/api/sales/custody?${new URLSearchParams({ entity: id(4), id: custody, operation: request.operation })}`,
    );
    assert.equal(recovered.status, 200);
    assert.deepEqual(recovered.body.result, sent.body);
    const read = await http(
      `/api/sales/custody?${new URLSearchParams({ entity: id(4), id: custody })}`,
    );
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.issueReceipt, sent.body.issueReceipt);
    const changed = await http("/api/sales/custody", {
      ...request,
      request: { ...request.request, revision: 2 },
    });
    assert.equal(changed.status, 409);
    const denied = await http(
      `/api/sales/custody?${new URLSearchParams({ entity: randomUUID(), id: custody })}`,
    );
    assert.equal(denied.status, 403);
    assert.deepEqual(
      (
        await db.query(
          "select (select count(*) from inventory_units)::int stock,(select count(*) from inventory_movements)::int movements,(select count(*) from production_jobs)::int jobs,(select count(*) from sale_entries)::int sales,(select count(*) from sales_receipts)::int payments",
        )
      ).rows[0],
      baseline,
      "Explicit customer-property issue has zero owned stock/job/accounting side effects",
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_customer_custody_issue_receipts where custody_id=$1",
          [custody],
        )
      ).rows[0].n,
      1,
    );
    const concurrentCustody = randomUUID(),
      concurrentIssue = randomUUID();
    const initial = await http("/api/sales/custody", {
      ...intake,
      id: concurrentCustody,
      operation: randomUUID(),
    });
    assert.equal(initial.status, 200);
    const simultaneous = {
      ...request,
      id: concurrentCustody,
      operation: concurrentIssue,
    };
    const concurrent = await Promise.all([
      http("/api/sales/custody", simultaneous),
      http("/api/sales/custody", simultaneous),
    ]);
    assert.equal(concurrent[0].status, 200, JSON.stringify(concurrent[0]));
    assert.deepEqual(
      concurrent[1],
      concurrent[0],
      "Concurrent same-operation acknowledgement is stable",
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_customer_custody_issue_receipts where custody_id=$1",
          [concurrentCustody],
        )
      ).rows[0].n,
      1,
    );
    // An explicitly seeded ordinary Production slip tests the shared reference
    // guard; it is not created by the custody command or merchant activity.
    const collisionCustody = randomUUID(),
      collisionOp = randomUUID(),
      job = randomUUID(),
      slip = randomUUID(),
      collisionRef = `JI/${collisionOp.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
    await db.query(
      "insert into production_jobs(id,status,company_entity_id,business_group_id) values($1,'active',$2,$3)",
      [job, id(4), id(3)],
    );
    await db.query(
      "insert into job_issue_slips(id,job_id,slip_number,instructions) values($1,$2,$3,'Fictional tailoring instructions')",
      [slip, job, collisionRef],
    );
    assert.equal(
      (
        await http("/api/sales/custody", {
          ...intake,
          id: collisionCustody,
          operation: randomUUID(),
        })
      ).status,
      200,
    );
    const collided = await http("/api/sales/custody", {
      ...request,
      id: collisionCustody,
      operation: collisionOp,
    });
    assert.equal(collided.status, 409, JSON.stringify(collided));
    assert.match(collided.body.error, /collision/);
    const rolledBack = await http(
      `/api/sales/custody?${new URLSearchParams({ entity: id(4), id: collisionCustody })}`,
    );
    assert.equal(rolledBack.body.custody.stage, "received");
    assert.equal(rolledBack.body.issueReceipt, null);
    await assert.rejects(
      db.query("update job_issue_slips set slip_number=$1 where id=$2", [
        sent.body.issueReceipt.reference,
        slip,
      ]),
      /reference_collision/,
    );
    await assert.rejects(
      db.query(
        "update sales_customer_custody_issue_receipts set snapshot='{}' where id=$1",
        [request.operation],
      ),
      /immutable/,
    );
    console.log(
      "PASS actual custody HTTP/native persistence: explicit issue, source receipt, replay/reconciliation, scope, payload mismatch and zero owned-stock/job/accounting effects",
    );
  } finally {
    await db.end();
  }
}
void main();
