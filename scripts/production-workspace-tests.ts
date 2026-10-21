import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  productionLocalDB,
  closeProductionDB,
  productionCommand,
  productionData,
  productionOperation,
} from "../lib/server/production-workspace";
import {
  blankJob,
  charges,
  payable,
  materialRemaining,
  type Job,
  type Command,
} from "../lib/production/workspace";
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
  assert(db, "Explicit isolated loopback database required");
  assert.match(
    (await db.query("select current_database() name")).rows[0].name,
    /^threadflo_production_(20260930|isolated_[a-z0-9_]+)$/,
    "Never run fixture writes in another database",
  );
  await db.query(
    await readFile("supabase/migrations/033_production_workspace.sql", "utf8"),
  );
  await db.query(
    await readFile("supabase/migrations/036_screen_specific_performance.sql", "utf8"),
  );
  await db.query(await readFile("supabase/migrations/066_production_finalize_valuation.sql", "utf8"));
  await db.query(
    "insert into businesses(id,name) values($1,$2) on conflict do nothing",
    [actor.businessId, "Isolated Production fixture"],
  );
  await db.query(
    "insert into business_groups(id,name,auth_business_id,is_demo) values($1,$2,$3,true) on conflict do nothing",
    [actor.businessGroupId, "Isolated Production fixture", actor.businessId],
  );
  await db.query(
    "insert into auth.users(id,email) values($1,$2) on conflict do nothing",
    [actor.userId, "production-fixture@example.invalid"],
  );
  await db.query(
    "insert into users(id,name,role) values($1,$2,$3) on conflict do nothing",
    [actor.userId, "Fixture owner", "owner"],
  );
  await db.query(
    "insert into company_entities(id,name,business_group_id) values($1,$2,$3) on conflict do nothing",
    [entity, "Fictional test branch", actor.businessGroupId],
  );
  const location = randomUUID(),
    destination = randomUUID(),
    worker = randomUUID(),
    otherWorker = randomUUID();
  for (const [id, name] of [
    [location, "Main Godown"],
    [destination, "Park Street shop"],
  ])
    await db.query(
      "insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,$2,$3,$4)",
      [id, name, entity, actor.businessGroupId],
    );
  for (const [id, name] of [
    [worker, "Ramesh"],
    [otherWorker, "Anwar"],
  ])
    await db.query(
      "insert into external_parties(id,name,party_type,business_group_id) values($1,$2,$3,$4)",
      [id, name, "karigar", actor.businessGroupId],
    );
  async function stock(name: string, unit: string, quantity: number) {
    const pid = randomUUID(),
      sid = randomUUID();
    await db!.query(
      "insert into products(id,sku,title,category,status,business_group_id) values($1,$2,$3,$4,$5,$6)",
      [pid, pid, name, "Fixture", "active", actor.businessGroupId],
    );
    await db!.query(
      "insert into inventory_units(id,product_id,sku,status,quantity,location_id,company_entity_id,metadata) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [sid, pid, name, "in_stock", quantity, location, entity, { unit }],
    );
    return {
      id: randomUUID(),
      stockId: sid,
      productId: pid,
      name,
      code: name,
      unit,
      quantity,
      used: 0,
      unused: 0,
      scrap: 0,
      loss: 0,
    };
  }
  const M = await stock("KUR-001 M", "pcs", 100),
    L = await stock("KUR-001 L", "pcs", 100);
  async function execute(
    job: Job,
    action: Command["action"],
    payload: any = {},
    document?: Job,
  ) {
    return (
      await productionCommand(actor, entity, {
        id: job.id,
        revision: job.revision,
        operationId: randomUUID(),
        action,
        payload,
        document,
      })
    ).job as Job;
  }
  // Single receipt: transformed output remains quarantined until final costs.
  const cloth = await stock("Single receipt cloth", "m", 3), lining = await stock("Single receipt lining", "m", 2), trim = await stock("Single receipt trim", "pcs", 1);
  for (const m of [cloth, lining, trim]) await db.query("update inventory_units set cost_price=100 where id=$1", [m.stockId]);
  const outputProduct = await stock("Finished single output", "pcs", 1);
  let single = blankJob(randomUUID(), entity, new Date().toISOString());
  Object.assign(single, { receiptMode: "single", worker, source: location, process: "Stitch", mode: "different", inputs: [cloth, lining, trim], outputs: [{ id: randomUUID(), productId: outputProduct.productId, name: "Finished output", code: "FIN", unit: "pcs", quantity: 1, returned: 0, accepted: 0, lost: 0 }] });
  single = await execute(single, "save", {}, single);
  single = await execute(single, "issue");
  const receiptPayload = { location: destination, lines: [{ outputId: single.outputs[0].id, quantity: 1, held: 0 }], materials: single.inputs.map((m, i) => ({ inputId: m.id, used: i === 0 ? 2.5 : m.quantity, unused: i === 0 ? 0.4 : 0, short: i === 0 ? 0.1 : 0, reason: "Cutting short" })) };
  single = await execute(single, "receive", receiptPayload);
  assert.equal(single.status, "completed");
  assert.equal(single.inputs[0].short, 0.1);
  assert.equal(charges(single), null);
  const pendingStock = (await db.query("select * from inventory_units where metadata->>'receiptId'=$1 and metadata->>'condition'='awaiting_details' and quantity>0", [single.receiptId])).rows;
  assert.equal(pendingStock.length, 1);
  await assert.rejects(execute(single, "receive", receiptPayload), /single receipt/);
  const beforeFinalize = (await db.query("select (select count(*) from inventory_units) stocks, (select count(*) from job_receive_records where job_id=$1) receipts, (select count(*) from inventory_movements where related_entity_id=$1) movements", [single.id])).rows[0];
  const finalizeCommand: Command = { id: single.id, revision: single.revision, operationId: randomUUID(), action: "finalize", payload: { jobWork: 200 } };
  await assert.rejects(productionCommand(actor, entity, { ...finalizeCommand, operationId: randomUUID(), payload: { jobWork: 200, allocations: [{ stockId: pendingStock[0].id, total: 750 }, { stockId: randomUUID(), total: 0 }] } }), /exactly one allocation/);
  assert.equal((await db.query("select metadata->>'condition' condition from inventory_units where id=$1", [pendingStock[0].id])).rows[0].condition, "awaiting_details");
  const finalized = await productionCommand(actor, entity, finalizeCommand);
  assert.equal(finalized.job.costSummary.total, 750);
  await productionCommand(actor, entity, finalizeCommand);
  assert.deepEqual((await db.query("select (select count(*) from inventory_units) stocks, (select count(*) from job_receive_records where job_id=$1) receipts, (select count(*) from inventory_movements where related_entity_id=$1) movements", [single.id])).rows[0], beforeFinalize);
  const released = (await db.query("select * from inventory_units where id=$1", [pendingStock[0].id])).rows[0];
  assert.equal(Number(released.cost_price), 750);
  assert.equal(released.metadata.condition, null);
  assert.equal((await db.query("select count(*) n from qc_records where description like $1", [`%${single.receiptId}%`])).rows[0].n, "1");
  console.log("PASS: single transformation receipt, pending availability, shortage retained for review, exact-row cost finalization and replay without duplicate records");
  async function issueSame() {
    let j = blankJob(randomUUID(), entity, "2026-09-30T12:00:00Z");
    Object.assign(j, {
      worker,
      source: location,
      process: "Embroidery",
      instructions: "Keep neck opening unchanged",
      inputs: [
        { ...M, quantity: 10 },
        { ...L, quantity: 10 },
      ],
      rate: {
        status: "agreed",
        rate: 250,
        basis: "accepted",
        due: "acceptance",
        approved: 0,
        version: 1,
      },
    });
    j = await execute(j, "save", {}, j);
    return execute(j, "issue");
  }
  async function receive(j: Job, m: number, l: number, held = 0) {
    return execute(j, "receive", {
      location,
      lines: [
        { outputId: M.id, quantity: m, held: 0 },
        { outputId: L.id, quantity: l, held, reason: "Needs repair" },
      ],
    });
  }
  let job = await issueSame();
  job = await receive(job, 6, 6);
  assert.equal(charges(job), 3000);
  job = await receive(job, 3, 2, 1);
  assert.equal(charges(job), 4000);
  job = await receive(job, 1, 2);
  assert.equal(charges(job), 4750);
  assert.equal(job.status, "active");
  const held = (await productionData(actor, entity)).stocks.find(
    (s) =>
      s.metadata.productionJob === job.id &&
      s.metadata.condition === "held" &&
      s.quantity > 0,
  )!;
  job = await execute(job, "accept", { stockId: held.id, quantity: 1 });
  assert.equal(charges(job), 5000);
  assert.equal(job.status, "completed");
  assert.equal(
    job.outputs.reduce((n, o) => n + o.returned, 0),
    20,
  );
  job = await execute(job, "payment", {
    amount: 2000,
    method: "Cash",
    date: "2026-09-30",
  });
  assert.equal(payable(job), 3000);
  assert.equal(
    job.outputs.reduce((n, o) => n + o.accepted, 0),
    20,
  );
  console.log(
    "PASS A: 20 sent, partial receipts, held acceptance, charges, separate allocated payment",
  );
  let alternate = await issueSame();
  alternate = await receive(alternate, 6, 6);
  alternate = await receive(alternate, 3, 2, 1);
  let h = (await productionData(actor, entity)).stocks.find(
    (s) =>
      s.metadata.productionJob === alternate.id &&
      s.metadata.condition === "held" &&
      s.quantity > 0,
  )!;
  const stale = {
    id: alternate.id,
    revision: alternate.revision,
    operationId: randomUUID(),
    action: "accept",
    payload: { stockId: h.id, quantity: 1 },
  } as Command;
  alternate = await execute(alternate, "rework", {
    stockId: h.id,
    quantity: 1,
    worker: otherWorker,
    instructions: "Repair embroidery",
  });
  await assert.rejects(productionCommand(actor, entity, stale));
  h = (await productionData(actor, entity)).stocks.find(
    (s) =>
      s.metadata.productionJob === alternate.id &&
      s.metadata.rework &&
      s.quantity > 0,
  )!;
  alternate = await execute(alternate, "rework_return", {
    stockId: h.id,
    quantity: 1,
    held: 0,
    location,
  });
  assert.equal(
    alternate.outputs.reduce((n, o) => n + o.returned, 0),
    17,
  );
  assert.equal(charges(alternate), 4250);
  console.log(
    "PASS B: different-worker rework, stale accept rejection, no duplicated output/charge",
  );
  const fabric = await stock("FAB-112", "m", 30),
    thread = await stock("THR-07", "spools", 6),
    panels = await stock("PNL-204", "pcs", 0);
  let transform = blankJob(randomUUID(), entity, "2026-09-30T12:00:00Z");
  Object.assign(transform, {
    worker: otherWorker,
    source: location,
    process: "Stitching",
    mode: "different",
    inputs: [{ ...fabric, quantity: 18 }, thread],
    outputs: [
      {
        id: randomUUID(),
        productId: panels.productId,
        name: panels.name,
        code: panels.code,
        unit: "pcs",
        quantity: 12,
        returned: 0,
        accepted: 0,
        lost: 0,
      },
    ],
  });
  transform = await execute(transform, "save", {}, transform);
  transform = await execute(transform, "issue");
  transform = await execute(transform, "receive", {
    location,
    lines: [
      {
        outputId: transform.outputs[0].id,
        quantity: 10,
        held: 1,
        reason: "Inspection",
      },
    ],
  });
  const reconciliation = {
    location,
    scrapLocation: destination,
    lines: [
      { inputId: fabric.id, used: 15, unused: 2, scrap: 0.5 },
      { inputId: thread.id, used: 5, unused: 0, scrap: 0 },
    ],
  };
  transform = await execute(transform, "reconcile", reconciliation);
  assert.deepEqual(transform.inputs.map(materialRemaining), [0.5, 1]);
  const count = Number(
    (await db.query("select count(*) n from inventory_movements")).rows[0].n,
  );
  transform = await execute(transform, "reconcile", reconciliation);
  assert.equal(
    Number(
      (await db.query("select count(*) n from inventory_movements")).rows[0].n,
    ),
    count,
  );
  const panelStock = (await productionData(actor, entity)).stocks.find(
    (s) =>
      s.metadata.productionJob === transform.id &&
      s.status === "in_stock" &&
      s.quantity === 9,
  )!;
  // Explicit fixture reservation, not a production outcome inferred from yield.
  await db.query("update inventory_units set quantity=8 where id=$1", [
    panelStock.id,
  ]);
  await db.query(
    "insert into inventory_units(id,product_id,sku,status,quantity,location_id,company_entity_id,metadata) values($1,$2,$3,$4,1,$5,$6,$7)",
    [
      randomUUID(),
      panels.productId,
      panels.code,
      "reserved",
      location,
      entity,
      { ...panelStock.metadata, reservation: "fictional-order" },
    ],
  );
  assert.equal(
    (await productionData(actor, entity)).stocks
      .filter(
        (s) =>
          s.metadata.productionJob === transform.id && s.status === "in_stock",
      )
      .reduce((n, s) => n + s.quantity, 0),
    8,
  );
  console.log(
    "PASS C: mixed units, 9 accepted/1 held, explicit reservation, cumulative reconciliation, no duplicate delta",
  );
  const moveCommand: Command = {
    id: randomUUID(),
    revision: 0,
    operationId: randomUUID(),
    action: "move",
    payload: {
      from: location,
      to: destination,
      lines: [
        { stockId: M.stockId, quantity: 4 },
        { stockId: fabric.stockId, quantity: 12 },
      ],
      carrier: "Fixture carrier",
      reference: "MOVE-TEST",
    },
  };
  const moves = await Promise.all([
    productionCommand(actor, entity, moveCommand),
    productionCommand(actor, entity, moveCommand),
  ]);
  assert.deepEqual(moves[0], moves[1]);
  assert.equal(moves[0].event.payload.carrier, "Fixture carrier");
  await assert.rejects(
    productionCommand(actor, entity, {
      ...moveCommand,
      payload: { ...moveCommand.payload, note: "Changed" },
    }),
  );
  assert.equal(
    (await productionOperation(actor, entity, moveCommand.operationId)).status,
    "committed",
  );
  const nextStock = await stock("Concurrent move", "pcs", 2);
  const concurrent = await Promise.allSettled(
    [1, 2].map(() =>
      productionCommand(actor, entity, {
        id: randomUUID(),
        revision: 0,
        operationId: randomUUID(),
        action: "move",
        payload: {
          from: location,
          to: destination,
          lines: [{ stockId: nextStock.stockId, quantity: 2 }],
        },
      }),
    ),
  );
  assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
  console.log(
    "PASS D/E: move, concurrent stock lock, duplicate replay, changed-payload rejection, lost-response status recovery",
  );
  const restricted = {
    ...actor,
    userId: randomUUID(),
    role: "production" as const,
  };
  await assert.rejects(productionData(restricted, entity));
  await db.query("insert into users(id,name,role) values($1,$2,$3)", [
    restricted.userId,
    "Restricted fixture",
    "production_manager",
  ]);
  await db.query(
    "insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)",
    [
      restricted.userId,
      entity,
      { view: true, job_issue: true, job_receive: true, qc_check: true },
    ],
  );
  assert((await productionData(restricted, entity)).jobs.length);
  await assert.rejects(
    productionCommand(restricted, entity, {
      id: job.id,
      revision: job.revision,
      operationId: randomUUID(),
      action: "payment",
      payload: { amount: 1, method: "Cash", date: "2026-09-30" },
    }),
  );
  await assert.rejects(
    productionData({ ...actor, businessGroupId: randomUUID() }, entity),
  );
  console.log(
    "PASS E: restricted user branch access, payment denial, cross-tenant denial",
  );
  const workerCommand: Command = {
    id: randomUUID(),
    revision: 0,
    operationId: randomUUID(),
    action: "worker",
    payload: { name: "Retry-safe fixture worker", phone: "9876500123", workType: "Stitching" },
  };
  const workers = await Promise.all([
    productionCommand(actor, entity, workerCommand),
    productionCommand(actor, entity, workerCommand),
  ]);
  for (const payload of [{name:"Invalid worker",phone:"-------",workType:"Stitching"},{name:"Invalid worker",phone:"9876500123",workType:""}]) {
    await assert.rejects(productionCommand(actor,entity,{...workerCommand,id:randomUUID(),operationId:randomUUID(),payload}), /worker/);
  }
  assert.equal(workers[0].worker.id, workers[1].worker.id);
  let raced = await issueSame();
  const receipts = await Promise.allSettled(
    [1, 2].map(() =>
      productionCommand(actor, entity, {
        id: raced.id,
        revision: raced.revision,
        operationId: randomUUID(),
        action: "receive",
        payload: {
          location,
          lines: [
            { outputId: M.id, quantity: 10, held: 0 },
            { outputId: L.id, quantity: 10, held: 1, reason: "Inspection" },
          ],
        },
      }),
    ),
  );
  assert.equal(receipts.filter((r) => r.status === "fulfilled").length, 1);
  raced = (await productionData(actor, entity)).jobs.find(
    (j) => j.id === raced.id,
  )!;
  const heldNow = (await productionData(actor, entity)).stocks.find(
    (s) =>
      s.metadata.productionJob === raced.id &&
      s.metadata.condition === "held" &&
      s.quantity > 0,
  )!;
  const before = raced.outputs.reduce((n, o) => n + o.accepted, 0);
  raced = await execute(raced, "loss", {
    stockId: heldNow.id,
    quantity: 1,
    reason: "Reported missing during inspection",
    approval: "Review request only",
    physicallyLost: true,
  });
  assert.equal(
    raced.outputs.reduce((n, o) => n + o.accepted, 0),
    before,
  );
  assert.equal(raced.status, "active");
  assert.equal(
    Number(
      (
        await db.query(
          "select count(*) n from qc_records where production_job_id=$1",
          [raced.id],
        )
      ).rows[0].n,
    ),
    1,
  );
  // Explicit held-stock transfer must retain the condition; accepting subsequently uses the destination.
  await productionCommand(actor, entity, {
    id: randomUUID(),
    revision: 0,
    operationId: randomUUID(),
    action: "move",
    payload: {
      from: location,
      to: destination,
      lines: [{ stockId: heldNow.id, quantity: 1 }],
    },
  });
  const movedHeld = (await productionData(actor, entity)).stocks.find(
    (s) =>
      s.metadata.productionJob === raced.id &&
      s.metadata.condition === "held" &&
      s.quantity > 0,
  )!;
  assert.equal(movedHeld.location_id, destination);
  const resolutions = await Promise.allSettled(
    ["accept", "rework"].map((action) =>
      productionCommand(actor, entity, {
        id: raced.id,
        revision: raced.revision,
        operationId: randomUUID(),
        action: action as Command["action"],
        payload: {
          stockId: movedHeld.id,
          quantity: 1,
          worker: otherWorker,
          instructions: "Repair",
        },
      }),
    ),
  );
  assert.equal(resolutions.filter((r) => r.status === "fulfilled").length, 1);
  const extra = await stock("Additional fixture", "pcs", 2);
  transform = await execute(transform, "add_issue", {
    source: location,
    lines: [{ stockId: extra.stockId, quantity: 2 }],
  });
  assert.equal(transform.inputs.at(-1)?.quantity, 2);
  const heldFixture = await receive(
    await receive(await receive(await issueSame(), 6, 6), 3, 2, 1),
    1,
    2,
  );
  assert.equal(heldFixture.status, "active");
  console.log(
    "PASS E+: worker deduplication, concurrent receipt and hold decisions, loss review without write-off, moved hold location, additional issue",
  );
  const issuedFixture = await issueSame();
  await receive(await receive(await issueSame(), 6, 6), 3, 2, 1);
  await db.query(
    "insert into company_entities(id,name,business_group_id) values($1,$2,$3)",
    [randomUUID(), "Empty Production fixture", actor.businessGroupId],
  );
  const grants = await db.query(
    "select has_function_privilege('authenticated','public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)','execute') allowed",
  );
  assert.equal(
    grants.rows[0].allowed,
    false,
    "Authenticated clients cannot bypass API authorization via RPC",
  );
  console.log(
    JSON.stringify({
      entity,
      job: job.id,
      transformation: transform.id,
      heldOnly: heldFixture.id,
      issued: issuedFixture.id,
      location,
      destination,
    }),
  );
}
void main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(closeProductionDB);
