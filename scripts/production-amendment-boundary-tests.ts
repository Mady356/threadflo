import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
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
  const headers = {
    "content-type": "application/json",
    "x-production-test-token": token!,
    cookie: "satvaseekr_dev_auth=1",
  };
  const http = async (path: string, body?: any) => {
    const r = await fetch("http://127.0.0.1:3211" + path, {
      headers,
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json() };
  };
  const ok = async (path: string, body?: any) => {
    const result = await http(path, body);
    assert.equal(result.status, 200, JSON.stringify(result));
    return result.body;
  };
  try {
    const ctx = await ok(
        `/api/production/orders/amendments?entity=${entity}&order=${trace.orderId}`,
      ),
      pieces = ctx.issues[0].pieces;
    const before = (
      await db.query(
        "select jsonb_agg(to_jsonb(s) order by id) stocks from inventory_units s",
      )
    ).rows[0].stocks;
    const command = {
      ...trace.requests.change,
      operationId: randomUUID(),
      revision: ctx.order.revision,
      pieces: [pieces.find((piece: any) => !piece.changeBlocked).stockId],
      instructions: "Fictional concurrent request",
    };
    const duplicate = await Promise.all([
      http("/api/production/orders/amendments", command),
      http("/api/production/orders/amendments", command),
    ]);
    assert.deepEqual(
      duplicate.map((x) => x.status),
      [200, 200],
    );
    assert.deepEqual(duplicate[0].body, duplicate[1].body);
    const acknowledgement = {
      ...trace.requests.response,
      operationId: randomUUID(),
      revision: ctx.order.revision,
      requestId: command.operationId,
      note: "Fictional concurrent response",
    };
    const race = await Promise.all([
      http("/api/production/orders/amendments", acknowledgement),
      http("/api/production/orders/amendments", {
        ...acknowledgement,
        operationId: randomUUID(),
        accepted: false,
      }),
    ]);
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from production_change_responses where request_id=$1",
          [command.operationId],
        )
      ).rows[0].n,
      1,
    );
    const stale = await http("/api/production/orders/amendments", {
      ...command,
      operationId: randomUUID(),
      revision: 1,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, "amendment_not_committed");
    const foreign = await http(
      `/api/production/orders/amendments?entity=${randomUUID()}&order=${trace.orderId}`,
    );
    assert.equal(foreign.status, 403);
    assert.deepEqual(
      (
        await db.query(
          "select jsonb_agg(to_jsonb(s) order by id) stocks from inventory_units s",
        )
      ).rows[0].stocks,
      before,
      "Concurrent request/response races never move stock",
    );
    const plan = {
      ...ctx.order,
      id: randomUUID(),
      revision: 0,
      reference: "PRD-RAW-BOUNDARY",
      name: "Fictional fabric manufacture",
      items: [
        {
          ...ctx.order.items[0],
          id: randomUUID(),
          quantity: 4,
          instructions: {
            text: "Do not infer garments from metres",
            version: 1,
            attachmentIds: [],
          },
        },
      ],
    };
    delete plan.contact;
    delete plan.internalNotes;
    const saved = await ok("/api/production/orders", {
      entity,
      operationId: randomUUID(),
      order: plan,
    });
    const stock = (
        await db.query(
          "select * from inventory_units where barcode='LOT-FIXTURE' and quantity>0",
        )
      ).rows[0],
      original = ctx.issues[0];
    const job = blankJob(randomUUID(), entity, new Date().toISOString());
    job.worker = original.worker;
    job.process = original.process;
    job.source = stock.location_id;
    job.receiptMode = "grouped";
    job.receiptWorkflowVersion = 2;
    job.receiptReconciliation = "incremental";
    job.orderGroups = [
      {
        id: randomUUID(),
        orderId: plan.id,
        orderRevision: 1,
        snapshot: saved.order,
      },
    ];
    job.inputs = [
      {
        id: randomUUID(),
        stockId: stock.id,
        productId: stock.product_id,
        name: "Cotton lining",
        code: stock.sku,
        unit: "m",
        quantity: 1,
        used: 0,
        unused: 0,
        scrap: 0,
        loss: 0,
        orderGroupId: job.orderGroups[0].id,
        orderItemId: plan.items[0].id,
      },
    ];
    const draft = await ok("/api/production/workspace", {
      entity,
      command: {
        id: job.id,
        revision: 0,
        operationId: randomUUID(),
        action: "save",
        document: job,
        payload: {},
      },
    });
    await ok("/api/production/workspace", {
      entity,
      command: {
        id: job.id,
        revision: draft.job.revision,
        operationId: randomUUID(),
        action: "issue",
        payload: {},
      },
    });
    const raw = await ok(
      `/api/production/orders/amendments?entity=${entity}&order=${plan.id}`,
    );
    assert.equal(raw.items[0].ambiguous, true);
    assert.equal(raw.items[0].unissued, 0);
    assert.equal(raw.issues[0].pieces.length, 0);
    const noGuess = await http("/api/production/orders/amendments", {
      version: 1,
      entity,
      orderId: plan.id,
      operationId: randomUUID(),
      revision: 1,
      action: "edit",
      due: plan.due,
      contact: "",
      internalNotes: "",
      items: [
        {
          id: plan.items[0].id,
          description: plan.items[0].description,
          quantity: 1,
          instructions: plan.items[0].instructions.text,
        },
      ],
    });
    assert.equal(noGuess.status, 409);
    const unchanged = await ok("/api/production/orders/amendments", {
      version: 1,
      entity,
      orderId: plan.id,
      operationId: randomUUID(),
      revision: 1,
      action: "edit",
      due: plan.due,
      contact: "Fictional contact",
      internalNotes: "Metadata only",
      items: [
        {
          id: plan.items[0].id,
          description: plan.items[0].description,
          quantity: 0,
          instructions: plan.items[0].instructions.text,
        },
      ],
    });
    assert.equal(unchanged.order.items[0].quantity, 4);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from inventory_units where metadata->>'productionJob'=$1 and metadata->>'physicalIdentityVersion'='1'",
          [job.id],
        )
      ).rows[0].n,
      0,
      "Issue never makes premature permanent garment identities",
    );
    console.log(
      "PASS native concurrent same-operation request replay, acceptance/refusal race, stale rollback proof, foreign store; raw-metre manufacture locks ambiguous garment quantities while allowing contact/delivery/notes; no premature finished identities.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
