import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { salesProductionBridgeFixture } from "./sales-v2-production-bridge-fixture";
import { id } from "./sales-v2-financial-fixture";
import {
  reviewedOutputIdentities,
  verifyOutputIdentityReview,
} from "../lib/server/production-output-identities";
import { readReviewedReceipt } from "../lib/production/output-identity-review";
import {
  productionOutputVariant,
  readProductionOutputMasters,
} from "../lib/production/output-variant";
import {
  applyProduction,
  blankJob,
  type Context,
  type Job,
} from "../lib/production/workspace";
async function main() {
  assert.deepEqual(
    productionOutputVariant(
      { metadata: { colour: " Maroon ", size: "M" } },
      { colour: "", size: "" },
    ),
    { colour: "Maroon", size: "M" },
  );
  assert.deepEqual(
    productionOutputVariant({ metadata: {} }),
    {},
    "No SO/description inference or fabricated blank physical facts",
  );
  for (const metadata of [
    { colour: 42 },
    { size: false },
    { colour: { value: "Blue" } },
  ])
    assert.throws(
      () => productionOutputVariant({ metadata }),
      /could not be verified/,
    );
  assert.throws(
    () =>
      productionOutputVariant(
        { metadata: { colour: "Maroon", size: "M" } },
        { colour: "Blue" },
      ),
    /variant changed/,
  );
  assert.throws(
    () =>
      productionOutputVariant(
        { metadata: { colour: "Maroon", size: "M" } },
        { size: "L" },
      ),
    /variant changed/,
  );
  assert.throws(
    () =>
      productionOutputVariant(
        { metadata: {} },
        { colour: "SO text is not evidence" },
      ),
    /variant changed/,
  );
  assert.deepEqual(
    readProductionOutputMasters({ products: [], next: null }, 0),
    { products: [], next: null },
  );
  for (const body of [
    { products: [null], next: null },
    { products: [], next: 0 },
    {
      products: [{ id: randomUUID(), title: "Actual master", metadata: [] }],
      next: null,
    },
    {
      products: [
        { id: randomUUID(), title: "Actual master", metadata: { colour: 4 } },
      ],
      next: null,
    },
  ])
    assert.throws(
      () => readProductionOutputMasters(body, 0),
      /could not be verified/,
    );
  const db = await salesProductionBridgeFixture();
  try {
    const finished = randomUUID(),
      rawStock = randomUUID(),
      lineId = randomUUID(),
      soId = randomUUID(),
      groupId = randomUUID();
    await db.query(
      'insert into products(id,business_group_id,sku,title,category,status,product_type,current_entity_id,metadata) values($1,$2,\'FICTIONAL-MAROON-M\',\'Fictional selected master\',\'lehenga\',\'active\',\'item\',$3,\'{"business_product_code":"FICTIONAL-MAROON-M","colour":"Maroon","size":"M","unit":"pcs"}\')',
      [finished, id(2), id(3)],
    );
    await db.query(
      'insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,sku,cost_price,metadata) values($1,$2,$3,$4,4,\'in_stock\',\'FICTIONAL-RAW\',100,\'{"unit":"m","ownership":"business"}\')',
      [rawStock, id(6), id(3), id(5)],
    );
    const order = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [
          id(1),
          id(2),
          id(9),
          id(3),
          randomUUID(),
          {
            id: soId,
            entity: id(3),
            reference: "",
            revision: 0,
            status: "open",
            customer: { id: id(200), name: "Fictional customer", phone: "" },
            neededBy: "",
            lines: [
              {
                id: lineId,
                kind: "custom",
                productId: finished,
                name: "Customer description cannot override master",
                code: "REF-1",
                colour: "Do not infer from order",
                size: "Do not infer from order",
                quantity: 1,
                unit: "pcs",
                estimatedRate: 0,
                fulfilment: "Make",
                instructions: "Original specification",
                instructionVersion: 1,
                invoiced: 0,
                cancelled: 0,
              },
            ],
          },
        ],
      )
    ).rows[0].result.order;
    const plan = (
      await db.query<any>(
        "select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          randomUUID(),
          "Fictional variant roundtrip",
          "Stitching",
          "",
          JSON.stringify([
            {
              orderId: order.id,
              lineId,
              revision: order.revision,
              quantity: 1,
            },
          ]),
        ],
      )
    ).rows[0].result.order;
    const stock = (
        await db.query<any>("select * from inventory_units where id=$1", [
          rawStock,
        ])
      ).rows.map((row) => ({ ...row, quantity: Number(row.quantity) })),
      products = (
        await db.query<any>(
          "select id,title,metadata,metadata->>'business_product_code' business_product_code from products where business_group_id=$1",
          [id(2)],
        )
      ).rows;
    const context: Context = {
      now: "2026-11-24T10:00:00Z",
      actor: id(9),
      role: "owner",
      stocks: stock,
      products,
      locations: [id(5)],
      locationEntities: { [id(5)]: id(3) },
      workers: [id(4)],
    };
    const job = blankJob(randomUUID(), id(3), context.now);
    Object.assign(job, {
      worker: id(4),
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
      inputs: [
        {
          id: randomUUID(),
          stockId: rawStock,
          productId: id(6),
          name: "Fictional input",
          code: "RAW",
          unit: "m",
          quantity: 1,
          used: 0,
          unused: 0,
          scrap: 0,
          loss: 0,
          orderGroupId: groupId,
          orderItemId: plan.items[0].id,
        },
      ],
    });
    const commit = async (effect: any, revision: number, operation: string) =>
      (
        await db.query<any>(
          "select commit_production_workspace($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          [
            id(1),
            id(2),
            id(9),
            id(3),
            job.id,
            revision,
            operation,
            JSON.stringify(effect),
            effect,
          ],
        )
      ).rows[0].result;
    const saveOp = randomUUID(),
      save = applyProduction(
        null,
        {
          id: job.id,
          revision: 0,
          operationId: saveOp,
          action: "save",
          document: job,
          payload: {},
        },
        context,
        randomUUID,
      ),
      drafted = await commit(save, 0, saveOp);
    const issueOp = randomUUID(),
      issue = applyProduction(
        drafted.job,
        {
          id: job.id,
          revision: 1,
          operationId: issueOp,
          action: "issue",
          payload: {},
        },
        context,
        randomUUID,
      ),
      issued = await commit(issue, 1, issueOp);
    const custody = (
        await db.query<any>(
          "select * from inventory_units where metadata->>'productionJob'=$1",
          [job.id],
        )
      ).rows.map((row) => ({ ...row, quantity: Number(row.quantity) })),
      receiveContext = { ...context, stocks: custody };
    const payload = {
      version: 2,
      location: id(5),
      materials: [
        { inputId: job.inputs[0].id, used: 1, unused: 0, allocations: [] },
      ],
      outputs: [
        {
          id: randomUUID(),
          orderGroupId: groupId,
          orderItemId: plan.items[0].id,
          productId: finished,
          name: "Fictional actual output",
          quantity: 1,
          unit: "pcs",
          stage: "finished",
          size: "",
          allocations: [{ location: id(5), quantity: 1 }],
        },
      ],
    };
    const before = (
      await db.query<any>(
        "select (select count(*) from job_receive_records)::int receipts,(select count(*) from inventory_units)::int stocks",
      )
    ).rows[0];
    const tampered = structuredClone(payload);
    Object.assign(tampered.outputs[0], { colour: "Blue" });
    assert.throws(
      () =>
        applyProduction(
          issued.job,
          {
            id: job.id,
            revision: 2,
            operationId: randomUUID(),
            action: "receive",
            payload: tampered,
          },
          receiveContext,
          randomUUID,
        ),
      /variant changed/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from job_receive_records)::int receipts,(select count(*) from inventory_units)::int stocks",
        )
      ).rows[0],
      before,
    );
    const receiveOp = randomUUID(),
      command = {
        id: job.id,
        revision: 2,
        operationId: receiveOp,
        action: "receive" as const,
        payload,
      };
    const scope = { business: id(1), group: id(2), entity: id(3) },
      review = reviewedOutputIdentities(scope, command);
    assert.deepEqual(
      reviewedOutputIdentities(scope, {
        payload: command.payload,
        action: command.action,
        operationId: command.operationId,
        revision: command.revision,
        id: command.id,
      }),
      review,
    );
    const reviewedCommand = {
      ...command,
      payload: { ...payload, identityReview: review },
    };
    assert.deepEqual(
      verifyOutputIdentityReview(scope, reviewedCommand),
      review,
    );
    assert.notDeepEqual(
      reviewedOutputIdentities({ ...scope, entity: randomUUID() }, command),
      review,
      "Foreign scope cannot allocate the same IDs",
    );
    const changed = structuredClone(reviewedCommand);
    changed.payload.outputs[0].quantity = 2;
    assert.throws(
      () => verifyOutputIdentityReview(scope, changed),
      /changed|allocations/,
    );
    const original = {
        entity: id(3),
        operation: randomUUID(),
        commands: [command],
      },
      prepared = { ...original, version: 1, commands: [reviewedCommand] };
    readReviewedReceipt(prepared, original);
    const malformed = structuredClone(prepared);
    malformed.commands[0].payload.identityReview.outputs[0].pieces[0].barcode =
      "FAKE";
    assert.throws(
      () => readReviewedReceipt(malformed, original),
      /could not be verified/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from job_receive_records)::int receipts,(select count(*) from inventory_units)::int stocks",
        )
      ).rows[0],
      before,
      "Preparing identity proof creates zero stock,receipt or job effects",
    );
    const effect = applyProduction(
      issued.job,
      reviewedCommand,
      {
        ...receiveContext,
        outputIdentity: (output, location, piece) =>
          review.outputs
            .find((row) => row.outputId === output)!
            .pieces.filter((row) => row.location === location)[piece],
      },
      randomUUID,
    );
    effect.outputIdentityReview = review;
    const collision = review.outputs[0].pieces[0];
    const consumed = effect.stocks.find((row) => row.before)?.before;
    assert(consumed);
    await assert.rejects(
      db.query(
        `with authorised as materialized (select set_config('threadflo.production_workspace','on',true)), changed as (update inventory_units set metadata=metadata||'{"fixtureConcurrentRevision":1}'::jsonb from authorised where id=$1 returning id) select commit_production_workspace($2,$3,$4,$5,$6,2,$7,$8,$9) from changed`,
        [
          consumed.id,
          id(1),
          id(2),
          id(9),
          id(3),
          job.id,
          receiveOp,
          JSON.stringify(effect),
          effect,
        ],
      ),
      /stock_revision_conflict/,
      "Reviewed identities do not bypass typed stock CAS at confirmation",
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from job_receive_records)::int receipts,(select count(*) from inventory_units)::int stocks",
        )
      ).rows[0],
      before,
      "Stale source validation rolls back without barcode creation",
    );
    await assert.rejects(
      db.query(
        `with collision as (insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,sku,barcode,metadata) values($1,$2,$3,$4,0,'archived','FICTIONAL-COLLISION',$5,'{}') returning id) select commit_production_workspace($6,$7,$8,$3,$9,2,$10,$11,$12) from collision`,
        [
          randomUUID(),
          finished,
          id(3),
          id(5),
          collision.barcode,
          id(1),
          id(2),
          id(9),
          job.id,
          receiveOp,
          JSON.stringify(effect),
          effect,
        ],
      ),
      /reviewed_output_identity_collision/,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select (select count(*) from job_receive_records)::int receipts,(select count(*) from inventory_units)::int stocks",
        )
      ).rows[0],
      before,
      "Collision rejection rolls back even zero-quantity historical duplicate",
    );
    const [received, simultaneous] = await Promise.all([
      commit(effect, 2, receiveOp),
      commit(effect, 2, receiveOp),
    ]);
    assert.deepEqual(
      simultaneous,
      received,
      "Concurrent exact confirmations return the same immutable receipt",
    );
    assert.deepEqual(
      await commit(effect, 2, receiveOp),
      received,
      "Exact replay must not create another barcode or change actual variant",
    );
    const outputs = (
      await db.query<any>(
        "select * from inventory_units where metadata->>'outputId'=$1",
        [payload.outputs[0].id],
      )
    ).rows;
    assert.equal(outputs.length, 1);
    assert.equal(outputs[0].id, collision.id);
    assert.equal(
      outputs[0].barcode,
      collision.barcode,
      "Exact reviewed future barcode becomes the actual immutable physical identity",
    );
    assert.equal(outputs[0].metadata.pieceColour, "Maroon");
    assert.equal(outputs[0].metadata.pieceSize, "M");
    assert.equal(outputs[0].metadata.salesOrder, order.id);
    assert.equal(outputs[0].metadata.salesOrderLine, lineId);
    assert(outputs[0].barcode.startsWith("UF-"));
    assert.equal(
      (await db.query<any>("select count(*)::int n from job_receive_records"))
        .rows[0].n,
      1,
    );
    await assert.rejects(
      commit(
        { ...effect, event: { ...effect.event, id: randomUUID() } },
        2,
        randomUUID(),
      ),
      /job_revision_conflict|incremental_issue_not_active|reviewed_output_identity_collision/,
    );
    assert.equal(
      (await db.query<any>("select count(*)::int n from job_receive_records"))
        .rows[0].n,
      1,
      "Stale receipt rolls back without another physical item",
    );
    console.log(
      `PASS ${db.native ? "native PostgreSQL" : "PGlite"} actual master→V2 JR→persisted stock roundtrip: omitted/blank candidate cannot erase Maroon/M, no SO inference,wrong/stale/malformed variant fails closed,exact source/barcode lineage,replay once,stale rollback,no backfill.`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
