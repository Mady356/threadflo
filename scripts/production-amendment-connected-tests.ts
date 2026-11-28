import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { writeFile } from "node:fs/promises";
import { blankJob, type Stock } from "../lib/production/workspace";
import type { ProductionOrder } from "../lib/production/orders";

const output = process.env.THREADFLO_AMENDMENT_QA_OUT || "/private/tmp/threadflo-production-amendment-qa";
const configured = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
  url = new URL(configured);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55498");
assert.match(
  url.pathname,
  /^\/threadflo_production_isolated_amendments_20261125[a-z]$/,
);
const base = "http://127.0.0.1:3211",
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN;
assert(token);
const id = (n: number) =>
  `77000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entity = id(4),
  actor = "00000000-0000-4000-8000-000000000001",
  group = "00000000-0000-4000-8000-000000000003";
async function main() {
  const db = new Client({ connectionString: configured });
  await db.connect();
  const headers = {
    "Content-Type": "application/json",
    "x-production-test-token": token!,
    cookie: "satvaseekr_dev_auth=1",
  };
  const trace: any = { database: url.pathname, requests: {}, results: {} };
  async function http(path: string, body?: unknown, expected = 200) {
    const response = await fetch(base + path, {
      headers,
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify({ path, result }));
    return result;
  }
  const protectedState = async () =>
    (
      await db.query(
        "select (select jsonb_agg(to_jsonb(s) order by id) from inventory_units s) stocks,(select count(*) from inventory_movements) moves,(select count(*) from job_receive_records) receipts,(select count(*) from job_issue_slips) issues,(select count(*) from accounting_transactions) accounting,(select count(*) from sale_entries) invoices",
      )
    ).rows[0];
  try {
    const existing = (
      await db.query(
        "select document,created_by from production_orders order by id",
      )
    ).rows;
    assert(
      existing.length <= 1 &&
        existing.every(
          (row) =>
            row.created_by === actor &&
            row.document.reference === "PRD-AMENDMENT-TEST" &&
            row.document.revision === 1,
        ),
      "Only untouched own fixture may resume setup; never reset existing results",
    );
    const plan: ProductionOrder = existing[0]?.document || {
      id: randomUUID(),
      entity,
      reference: "PRD-AMENDMENT-TEST",
      name: "Fictional festive order",
      workType: "Embroidery",
      due: "2026-11-28",
      revision: 0,
      status: "planned",
      items: [
        {
          id: randomUUID(),
          description: "Cotton kurta",
          productId: id(10),
          quantity: 10,
          unit: "pcs",
          instructions: {
            text: "Small gold motifs; neckline plain.",
            version: 1,
            attachmentIds: [],
          },
        },
        {
          id: randomUUID(),
          description: "Dupatta",
          productId: id(10),
          quantity: 6,
          unit: "pcs",
          instructions: { text: "Plain border", version: 1, attachmentIds: [] },
        },
      ],
    };
    const saved = existing[0]
      ? { order: plan }
      : await http("/api/production/orders", {
          entity,
          operationId: randomUUID(),
          order: plan,
        });
    const job = blankJob(randomUUID(), entity, new Date().toISOString());
    job.worker = id(8);
    job.process = "Embroidery";
    job.source = id(6);
    job.name = "Fictional issued kurtas";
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
    const stocks = (
      await db.query<Stock>(
        "select * from inventory_units where metadata->>'physicalIdentityVersion'='1' order by barcode",
      )
    ).rows;
    job.inputs = stocks.map((stock) => ({
      id: randomUUID(),
      stockId: stock.id,
      productId: stock.product_id,
      name: "Cotton kurta",
      code: stock.sku,
      unit: "pcs",
      quantity: 1,
      used: 0,
      unused: 0,
      scrap: 0,
      loss: 0,
      orderGroupId: job.orderGroups![0].id,
      orderItemId: plan.items[0].id,
    }));
    const existingJobs = (
      await db.query("select workspace from production_jobs")
    ).rows;
    assert(existingJobs.length <= 1);
    const draft = existingJobs.length
      ? null
      : await http("/api/production/workspace", {
          entity,
          command: {
            id: job.id,
            operationId: randomUUID(),
            revision: 0,
            action: "save",
            document: job,
            payload: {},
          },
        });
    const issued = existingJobs.length
      ? { job: existingJobs[0].workspace }
      : await http("/api/production/workspace", {
          entity,
          command: {
            id: job.id,
            operationId: randomUUID(),
            revision: draft.job.revision,
            action: "issue",
            payload: {},
          },
        });
    if (existingJobs.length) job.id = issued.job.id;
    const original = structuredClone(issued.job),
      before = await protectedState();
    const contextPath = `/api/production/orders/amendments?entity=${entity}&order=${plan.id}`;
    const context = await http(contextPath);
    assert.equal(context.issues.length, 1);
    assert.equal(context.issues[0].pieces.length, 3);
    const kurta = context.items.find((row: any) => row.id === plan.items[0].id);
    assert.equal(kurta.issued, 3);
    assert.equal(kurta.unissued, 7);
    const edit = {
      version: 1,
      entity,
      orderId: plan.id,
      operationId: randomUUID(),
      revision: 1,
      action: "edit",
      due: "2026-11-29",
      contact: "+91 90000 00000",
      internalNotes: "Fictional early collection",
      items: context.order.items.map((item: any, index: number) => ({
        id: item.id,
        description: item.description,
        quantity: index ? 6 : 6,
        instructions: index
          ? item.instructions.text
          : "Silver cuffs for unissued work only",
      })),
    };
    const edited = await http("/api/production/orders/amendments", edit);
    assert.equal(edited.order.items.length, 3);
    assert.equal(edited.order.items[0].quantity, 3);
    assert.equal(
      edited.order.items[0].instructions.text,
      plan.items[0].instructions.text,
    );
    assert.equal(edited.order.items[1].quantity, 6);
    assert.equal(
      edited.order.items[1].instructions.text,
      edit.items[0].instructions,
    );
    assert.deepEqual(
      await http("/api/production/orders/amendments", edit),
      edited,
    );
    await http(
      "/api/production/orders/amendments",
      { ...edit, contact: "different" },
      409,
    );
    assert.deepEqual(
      (
        await db.query("select workspace from production_jobs where id=$1", [
          job.id,
        ])
      ).rows[0].workspace,
      original,
    );
    const pieces = context.issues[0].pieces;
    const change = {
      version: 1,
      entity,
      orderId: plan.id,
      operationId: randomUUID(),
      revision: 2,
      action: "request",
      jobId: job.id,
      itemId: plan.items[0].id,
      pieces: pieces.slice(0, 2).map((p: any) => p.stockId),
      instructions: "Add gold trim to cuff of 2 kurtas",
      reason: "Customer requested a change",
    };
    const pending = await http("/api/production/orders/amendments", change);
    assert.equal((await http(contextPath)).requests[0].response, null);
    assert.deepEqual(await protectedState(), before);
    await http(
      "/api/production/orders/amendments",
      { ...change, operationId: randomUUID() },
      409,
    );
    await http(
      "/api/production/orders/amendments",
      { ...change, operationId: randomUUID(), pieces: [id(999)] },
      409,
    );
    const response = {
      version: 1,
      entity,
      orderId: plan.id,
      operationId: randomUUID(),
      revision: 2,
      action: "respond",
      requestId: pending.requestId,
      accepted: true,
      method: "Phone call",
      note: "Fixture karigar confirmed cuff detail",
    };
    const accepted = await http("/api/production/orders/amendments", response);
    assert.equal(accepted.accepted, true);
    assert.deepEqual(
      await http("/api/production/orders/amendments", response),
      accepted,
    );
    await http(
      "/api/production/orders/amendments",
      { ...response, operationId: randomUUID(), accepted: false },
      409,
    );
    const rejectRequest = {
      ...change,
      operationId: randomUUID(),
      pieces: [pieces[2].stockId],
      instructions: "Different trim for third piece",
    };
    const rejection = await http(
      "/api/production/orders/amendments",
      rejectRequest,
    );
    await http("/api/production/orders/amendments", {
      ...response,
      operationId: randomUUID(),
      requestId: rejection.requestId,
      accepted: false,
      note: "Karigar cannot accommodate; return to boutique required",
    });
    const retryRejected = {
      ...rejectRequest,
      operationId: randomUUID(),
      instructions: "Must not bypass boutique return with another amendment",
    };
    await http("/api/production/orders/amendments", retryRejected, 409);
    assert.deepEqual(
      await protectedState(),
      before,
      "Requests, acceptance, rejection and plan edits never move stock/custody/accounting/approved charges",
    );
    const current = (
      await db.query("select workspace from production_jobs where id=$1", [
        job.id,
      ])
    ).rows[0].workspace;
    assert.deepEqual(current, original);
    await http(
      "/api/production/workspace",
      {
        entity,
        command: {
          id: job.id,
          operationId: randomUUID(),
          revision: current.revision,
          action: "revise",
          payload: { instructions: "Forbidden overwrite" },
        },
      },
      409,
    );
    // Cross-actor/branch and immutable history assertions run inside transactions
    // so each deliberately rejected SQL command leaves no test side effects.
    for (const [sql, values, pattern] of [
      [
        "select public.production_order_amendment_context($1,$2,$3,$4,$5)",
        [
          "00000000-0000-4000-8000-000000000002",
          group,
          entity,
          id(999),
          plan.id,
        ],
        /scope_denied/,
      ],
      [
        "update production_change_responses set accepted=false where request_id=$1",
        [pending.requestId],
        /immutable/,
      ],
      [
        "update production_orders set document=jsonb_set(document,'{items,0,instructions,text}','\"bypass\"') where id=$1",
        [plan.id],
        /protected_order_edit/,
      ],
    ] as const) {
      await assert.rejects(db.query(sql as string, [...values]), pattern);
    }
    const privileges = (
      await db.query(
        "select has_table_privilege('authenticated','production_change_requests','select') exposed,has_function_privilege('authenticated','commit_production_order_amendment(uuid,uuid,uuid,uuid,uuid,jsonb)','execute') executable",
      )
    ).rows[0];
    assert.deepEqual(privileges, { exposed: false, executable: false });
    trace.orderId = plan.id;
    trace.jobId = job.id;
    trace.originalJob = original;
    trace.requests = { edit, change, response, rejectRequest };
    trace.context = await http(contextPath);
    trace.protectedState = before;
    await writeFile(
      `${output}/actual-amendments.json`,
      JSON.stringify(trace, null, 2),
    );
    console.log(
      "PASS actual localhost API → native PostgreSQL: unissued split edit; original JI untouched; 2 of 3 explicit piece request; no pre-acceptance effect; staff acceptance/rejection; exact replay/tamper/conflict/foreign actor/history guards; zero stock, custody, charge or accounting mutations.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
