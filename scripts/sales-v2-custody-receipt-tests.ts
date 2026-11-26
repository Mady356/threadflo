import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";

async function main() {
  const db = await salesV2FinancialFixture();
  try {
    // Only the fields read by the cross-document collision guard are needed.
    await db.exec(
      "create table job_issue_slips(id uuid primary key,slip_number text not null unique); alter table inventory_locations add column name text default 'Fictional main godown';",
    );
    const worker = id(3210);
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Fictional custody tailor','tailor')",
      [worker, id(2)],
    );
    const command = async (
      custody: string,
      request: Record<string, unknown>,
      operation = randomUUID(),
      actor = id(9),
      entity = id(3),
    ) =>
      (
        await db.query<any>(
          "select sales_v2_custody_command($1,$2,$3,$4,$5,$6,$7) result",
          [id(1), id(2), entity, actor, custody, operation, request],
        )
      ).rows[0].result;
    const intake = (custody: string) =>
      command(custody, {
        action: "intake",
        revision: 0,
        customer: id(200),
        location: id(5),
        garment: "Customer blue silk blouse",
        instructions: "Shorten sleeves",
        quote: 1200,
        received: true,
      });
    const read = async (custody: string) =>
      (
        await db.query<any>(
          "select sales_v2_custody_read($1,$2,$3,$4,$5) result",
          [id(1), id(2), id(3), id(9), custody],
        )
      ).rows[0].result;
    const historical = id(3200),
      historicalOp = randomUUID(),
      issue = {
        action: "issue",
        revision: 1,
        karigar: worker,
        confirmed: true,
      };
    await intake(historical);
    const historicalResult = await command(historical, issue, historicalOp);
    await db.exec(
      await readFile(
        "supabase/migrations/20261124075506_sales_v2_customer_custody_receipts.sql",
        "utf8",
      ),
    );
    assert.equal(
      (await read(historical)).issueReceipt,
      null,
      "Reads do not fabricate historical JIs",
    );
    assert.deepEqual(
      await command(historical, issue, historicalOp),
      historicalResult,
      "Historical replay preserves original acknowledgement",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_customer_custody_issue_receipts",
        )
      ).rows[0].n,
      0,
    );
    const custody = id(3201),
      operation = randomUUID(),
      reference = `JI/${operation.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
    await intake(custody);
    const baseline = (
      await db.query<any>(
        "select (select count(*) from inventory_units)::int stock,(select count(*) from production_jobs)::int jobs,(select count(*) from sale_entries)::int sales,(select count(*) from sales_receipts)::int receipts",
      )
    ).rows[0];
    const result = await command(custody, issue, operation);
    assert.equal(result.custody.stage, "with_karigar");
    assert.equal(result.issueReceipt.id, operation);
    assert.equal(result.issueReceipt.reference, reference);
    assert.equal(result.issueReceipt.sourceType, "customer_custody");
    assert.equal(result.issueReceipt.snapshot.ownership, "customer");
    assert.equal(result.issueReceipt.snapshot.quantity, 1);
    assert.equal(result.issueReceipt.snapshot.unit, "piece");
    assert.equal(result.issueReceipt.snapshot.karigar.id, worker);
    assert.equal(
      result.events.find((e: any) => e.action === "issue").issueReference,
      reference,
    );
    assert.deepEqual(
      await command(custody, issue, operation),
      result,
      "Unknown response retry returns the same real receipt",
    );
    await assert.rejects(
      command(custody, { ...issue, revision: 2 }, operation),
      /operation_payload_changed/,
    );
    await assert.rejects(
      command(custody, issue, operation, id(8)),
      /scope|authoris|payload/i,
    );
    await assert.rejects(
      command(custody, issue, operation, id(9), id(4)),
      /scope|authoris|payload|entity/i,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from inventory_units)::int stock,(select count(*) from production_jobs)::int jobs,(select count(*) from sale_entries)::int sales,(select count(*) from sales_receipts)::int receipts",
        )
      ).rows[0],
      baseline,
      "Customer issue creates no owned stock, Production job, SI or money receipt",
    );
    await db.query(
      "update external_parties set name='Changed later name' where id=$1",
      [worker],
    );
    assert.equal(
      (await read(custody)).issueReceipt.snapshot.karigar.name,
      "Fictional custody tailor",
      "Issued source stays immutable",
    );
    await assert.rejects(
      db.query(
        "update sales_customer_custody_issue_receipts set snapshot='{}' where id=$1",
        [operation],
      ),
      /immutable/,
    );
    await assert.rejects(
      db.query(
        "delete from sales_customer_custody_issue_receipts where id=$1",
        [operation],
      ),
      /immutable/,
    );
    await assert.rejects(
      db.query("insert into job_issue_slips(id,slip_number) values($1,$2)", [
        randomUUID(),
        reference,
      ]),
      /reference_collision/,
    );
    const collided = id(3202),
      collisionOp = randomUUID(),
      collisionRef = `JI/${collisionOp.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
    await intake(collided);
    await db.query(
      "insert into job_issue_slips(id,slip_number) values($1,$2)",
      [randomUUID(), collisionRef],
    );
    await assert.rejects(
      command(collided, issue, collisionOp),
      /reference_collision/,
    );
    assert.equal(
      (await read(collided)).custody.stage,
      "received",
      "Collision rolls back custody transition atomically",
    );
    assert.equal((await read(collided)).issueReceipt, null);
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_customer_custody_events where id=$1",
          [collisionOp],
        )
      ).rows[0].n,
      0,
    );
    const permissions = (
      await db.query<any>(
        "select relrowsecurity rls,has_table_privilege('anon','sales_customer_custody_issue_receipts','select') anon,has_function_privilege('anon','sales_v2_custody_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)','execute') command from pg_class where oid='sales_customer_custody_issue_receipts'::regclass",
      )
    ).rows[0];
    assert.deepEqual(permissions, { rls: true, anon: false, command: false });
    console.log(
      `PASS custody issue receipt (${db.native ? "native PostgreSQL" : "PGlite"}): immutable actual source, canonical reference, cross-document collisions, historical no-backfill, atomic replay, role/scope, zero owned stock/jobs/accounting effects`,
    );
  } finally {
    await db.close();
  }
}
void main();
