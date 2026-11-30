import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  PLATFORM,
  migrationFiles,
  migrationText,
  startCluster,
} from "./vision-real-schema-harness";

async function main() {
  const cluster = await startCluster("threadflo_selected_label_test");
  if (typeof cluster === "string") throw Error(cluster);
  const db = cluster.client;
  try {
    await db.query(PLATFORM);
    for (const file of await migrationFiles(true))
      await db.query(await migrationText(file));
    const business = randomUUID(),
      actor = randomUUID(),
      device = randomUUID(),
      printer = randomUUID(),
      job = randomUUID();
    await db.query(
      "insert into businesses(id,name) values($1,'Fictional label shop')",
      [business],
    );
    await db.query(
      "insert into auth.users(id,email) values($1,'labels@example.invalid')",
      [actor],
    );
    await db.query(
      "insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Owner','owner') on conflict(user_id) do update set business_id=excluded.business_id,role='owner'",
      [actor, business],
    );
    await db.query(
      "insert into bridge_devices(id,business_id,name,secret_hash,paired_by) values($1,$2,'Test PC',$3,$4)",
      [device, business, randomUUID(), actor],
    );
    await db.query(
      "insert into printers(id,business_id,device_id,system_name,display_name,purpose,language) values($1,$2,$3,'Thermal','Counter','labels','zpl')",
      [printer, business, device],
    );
    const first = {
      copies: 2,
      fields: { barcode: "TF-001", item_name: "Cotton kurta" },
    };
    const second = {
      copies: 1,
      fields: { barcode: "TF-002", item_name: "Cotton kurta" },
    };
    const last = {
      copies: 1,
      fields: { barcode: "TF-003", item_name: "Silk kurta" },
    };
    const layout = {
      name: "Original label",
      width_mm: 50,
      height_mm: 30,
      gap_mm: 3,
      elements: [],
    };
    const token = (
      await db.query(
        "insert into print_jobs(id,business_id,printer_id,title,kind,status,payload,quantity,labels_printed,template_snapshot) values($1,$2,$3,'Original labels','labels','failed',$4,4,1,$5) returning updated_at::text token",
        [job, business, printer, JSON.stringify([first, second, last]), layout],
      )
    ).rows[0].token;
    const submit =
      "select bridge_reprint_selected_labels($1,$2,$3,$4,$5,$6) as child";
    const args = [business, device, actor, job, token];
    for (const mask of ["00", "10", "0", "0100"])
      await assert.rejects(db.query(submit, [...args, mask]));
    await assert.rejects(
      db.query(submit, [business, randomUUID(), actor, job, token, "09"]),
    );
    const other = await cluster.connect();
    const [one, two] = await Promise.all([
      db.query(submit, [...args, "09"]),
      other.query(submit, [...args, "09"]),
    ]);
    assert.equal(one.rows[0].child, two.rows[0].child);
    await assert.rejects(db.query(submit, [...args, "03"]));
    const result = await db.query(
      "select payload,quantity,template_snapshot,labels_printed from bridge_claim_print_jobs($1,$2,3,60)",
      [business, device],
    );
    assert.equal(result.rowCount, 1);
    assert.deepEqual(result.rows[0], {
      payload: [{ ...first, copies: 1 }, last],
      quantity: 2,
      template_snapshot: layout,
      labels_printed: 0,
    });
    const original = (
      await db.query(
        "select payload,quantity,labels_printed,status,operator_outcome from print_jobs where id=$1",
        [job],
      )
    ).rows[0];
    assert.deepEqual(original, {
      payload: [first, second, last],
      quantity: 4,
      labels_printed: 1,
      status: "failed",
      operator_outcome: "closed",
    });
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from bridge_events where ref_id=$1",
          [job],
        )
      ).rows[0].n,
      1,
    );
    const completed = await db.query(
      "insert into print_jobs(business_id,printer_id,title,kind,status,payload,quantity,labels_printed,template_snapshot,operator_reviewed_at,operator_reviewed_by,operator_outcome) values($1,$2,'Printed originals','labels','completed',$3,1,1,$4,'2026-01-13T09:00Z',$5,'printed') returning id,updated_at::text token",
      [business, printer, JSON.stringify([last]), layout, actor],
    );
    const printed = completed.rows[0];
    await db.query(submit, [
      business,
      device,
      actor,
      printed.id,
      printed.token,
      "01",
    ]);
    const observed = (
      await db.query(
        "select operator_reviewed_at, operator_reviewed_by, operator_outcome from print_jobs where id=$1",
        [printed.id],
      )
    ).rows[0];
    assert.equal(
      observed.operator_reviewed_at.toISOString(),
      "2026-01-13T09:00:00.000Z",
    );
    assert.equal(observed.operator_reviewed_by, actor);
    assert.equal(observed.operator_outcome, "printed");
    assert.equal(
      (await db.query("select count(*)::int n from inventory_movements"))
        .rows[0].n,
      0,
    );
    console.log(
      "PASS concurrent selected-label replay, original immutable layout and copies, claimed subset, stale/foreign/invalid rejection, one audit event, zero stock movement.",
    );
  } finally {
    await cluster.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
