/** Real HTTP/native-PG read/revision proof. Job rows below are explicitly
 * fictional read fixtures, NOT proof of a physical Production handover. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database);
const base = process.env.SALES_API_TEST_BASE || "http://localhost:3200",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname) && token);
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: database });
  try {
    // Match the real 004/033 Production scope column in this deliberately tiny
    // test scaffold. No application migration or hosted database is touched.
    await db.query(
      "alter table production_jobs add column if not exists business_group_id uuid",
    );
    const request = async (body: unknown) => {
      const r = await fetch(base + "/api/sales/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sales-test-token": token!,
          cookie: "satvaseekr_dev_auth=1",
        },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    };
    const doc = {
      id: randomUUID(),
      entity: id(4),
      revision: 0,
      reference: "",
      status: "open",
      customer: { id: id(6), name: "Fictional customer", phone: "9999991234" },
      neededBy: "",
      lines: [0, 1].map((n) => ({
        id: randomUUID(),
        kind: "custom",
        name: `Fictional work ${n}`,
        code: "REF-FICTIONAL-COMPATIBLE",
        colour: "Maroon",
        size: "M",
        quantity: 10,
        unit: "pcs",
        estimatedRate: 8000,
        fulfilment: "Make",
        instructions: "Original short sleeves",
        instructionVersion: 1,
        invoiced: 0,
        cancelled: 0,
      })),
    };
    const created = await request({
      entity: id(4),
      operation: randomUUID(),
      action: "save",
      order: doc,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const plan = (
      await db.query(
        "select plan_production_lines($1,$2,$3,$4,$5,'Fictional impact plan','Stitching','',$6) result",
        [
          id(2),
          id(3),
          id(4),
          id(1),
          randomUUID(),
          JSON.stringify(
            doc.lines.map((l) => ({
              orderId: doc.id,
              lineId: l.id,
              revision: 1,
              quantity: 6,
            })),
          ),
        ],
      )
    ).rows[0].result.order;
    const firstItem = plan.items.find(
        (i: any) => i.instructions.sourceLineId === doc.lines[0].id,
      ),
      otherItem = plan.items.find(
        (i: any) => i.instructions.sourceLineId === doc.lines[1].id,
      );
    const firstJob = randomUUID();
    const job = (item: any, reference: string, status = "active") => ({
      id: randomUUID(),
      entity: id(4),
      reference,
      status,
      notes: "PRIVATE-FIXTURE-NOTE",
      rate: { agreed: "PRIVATE-FIXTURE-RATE" },
      orderGroups: [
        {
          id: firstJob,
          orderId: plan.id,
          orderRevision: plan.revision,
          snapshot: plan,
        },
      ],
      inputs: [
        { id: randomUUID(), orderGroupId: firstJob, orderItemId: item.id },
      ],
    });
    const jobs = Array.from({ length: 101 }, (_, i) =>
      job(firstItem, `JI-FICTIONAL-${i}`),
    );
    for (const j of [
      ...jobs,
      job(otherItem, "JI-SIBLING-NOT-AFFECTED"),
      job(firstItem, "JI-DRAFT-NOT-ISSUED", "draft"),
    ])
      await db.query(
        "insert into production_jobs(id,status,company_entity_id,business_group_id,workspace) values($1,'in_progress',$2,$3,$4)",
        [j.id, id(4), id(3), j],
      );
    const cross = job(firstItem, "JI-OTHER-ENTITY-PRIVATE");
    await db.query(
      "insert into production_jobs(id,status,company_entity_id,business_group_id,workspace) values($1,'in_progress',$2,$3,$4)",
      [cross.id, randomUUID(), id(3), cross],
    );
    const revised = {
      ...created.body.order,
      lines: created.body.order.lines.map((l: any, i: number) => ({
        ...l,
        instructions: i === 0 ? "Full sleeves" : l.instructions,
      })),
    };
    const before = (
      await db.query("select count(*)::int n from inventory_movements")
    ).rows[0].n;
    const preview = await request({
      entity: id(4),
      operation: randomUUID(),
      action: "preview",
      order: revised,
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.impacts.length, 1);
    const impact = preview.body.impacts[0];
    assert.equal(impact.productionReference, plan.reference);
    assert.equal(
      impact.issues.length,
      101,
      "Linked JI paging must not stop at the first 100",
    );
    assert(
      impact.issues.every(
        (j: any) => j.reference.startsWith("JI-FICTIONAL-") && j.version === 1,
      ),
    );
    assert(
      !/PRIVATE-FIXTURE|JI-SIBLING|JI-DRAFT|OTHER-ENTITY/.test(
        JSON.stringify(preview.body),
      ),
      "Sales preview must not expose private job agreements, notes, other allocations, drafts or entities",
    );
    const body = {
      entity: id(4),
      operation: randomUUID(),
      action: "save",
      order: {
        ...revised,
        productionImpactReview: {
          revision: 1,
          allocationIds: [impact.allocationId],
        },
      },
    };
    const saved = await request(body);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.order.lines[0].instructionVersion, 2);
    assert.deepEqual((await request(body)).body, saved.body);
    const original = (
      await db.query("select workspace from production_jobs where id=$1", [
        jobs[0].id,
      ])
    ).rows[0].workspace;
    assert.deepEqual(
      original,
      jobs[0],
      "Customer revision may not overwrite an issued original snapshot",
    );
    assert.equal(
      (await db.query("select count(*)::int n from inventory_movements"))
        .rows[0].n,
      before,
    );
    console.log(
      "PASS real HTTP/native-PG order impact: 101 linked issues paged; exact planned-item match; no sibling/draft/cross-entity/private-cost leak; explicit revision 2 and exact replay; original JI snapshots and inventory unchanged. Job handovers are fictional read fixtures, not physical Production E2E.",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
