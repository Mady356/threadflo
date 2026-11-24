import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import {
  validExecutionAttachments,
  validateOrder,
} from "../lib/production/orders";
import type { OrderAttachment } from "../lib/threadflo/sales-order-attachments";
import type { ProductionOrder } from "../lib/production/orders";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124100639_production_execution_attachments.sql",
        "utf8",
      ),
    );
    const actor = id(901),
      other = id(902),
      sales = id(903),
      denied = id(904);
    await db.query(
      "insert into user_profiles values($1,$5,'production'),($2,$5,'production'),($3,$5,'sales'),($4,$5,'production')",
      [actor, other, sales, denied, id(1)],
    );
    await db.query(
      'insert into entity_access values($1,$4,\'{"view":true,"job_issue":true}\'),($2,$4,\'{"view":true}\'),($3,$4,\'{"view":true,"job_issue":false}\')',
      [actor, other, denied, id(3)],
    );
    const source = {
      id: randomUUID(),
      entity: id(3),
      revision: 0,
      customer: { id: id(200) },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional execution kurta",
          code: "EXEC-K",
          quantity: 20,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Make",
          instructions: "Original unchanged customer instruction",
        },
      ],
    };
    const saved = (
      await db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [id(1), id(2), id(9), id(3), randomUUID(), JSON.stringify(source)],
      )
    ).rows[0].result.order;
    const descriptor: OrderAttachment = {
      id: randomUUID(),
      kind: "photo",
      mime: "image/png",
      name: "fictional-execution.png",
      size: 100,
    };
    const request = {
      ...descriptor,
      order: source.id,
      line: source.lines[0].id,
      revision: 1,
      sha256: "a".repeat(64),
    };
    const reserve = async (
      body: unknown = request,
      user = actor,
      entity = id(3),
    ) =>
      (
        await db.query<any>(
          "select production_execution_attachment_reserve($1,$2,$3,$4,$5) result",
          [id(1), id(2), entity, user, JSON.stringify(body)],
        )
      ).rows[0].result;
    const counts = async () =>
      (
        await db.query<any>(
          "select(select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money,(select count(*) from production_jobs)::int jobs,(select count(*) from production_orders)::int plans,(select count(*) from production_execution_attachment_claims)::int claims",
        )
      ).rows[0];
    const before = await counts();
    assert.equal((await reserve()).status, "uploading");
    assert.equal((await reserve()).id, descriptor.id);
    await assert.rejects(
      reserve({ ...request, name: "changed.png" }),
      /operation_changed/,
    );
    await assert.rejects(
      reserve({ ...request, revision: 2 }),
      /operation_changed/,
    );
    await assert.rejects(
      reserve({ ...request, id: randomUUID(), revision: 2 }),
      /source_changed/,
    );
    await assert.rejects(
      reserve({ ...request, id: randomUUID(), line: randomUUID() }),
      /line_not_pending/,
    );
    for (const user of [sales, denied, id(999)])
      await assert.rejects(
        reserve({ ...request, id: randomUUID() }, user),
        /scope_denied/,
      );
    await assert.rejects(
      reserve({ ...request, id: randomUUID() }, actor, id(999)),
      /scope_denied/,
    );
    await db.query(
      "update sales_order_attachments set status='stored',local_fixture_bytes='ZmFrZQ==' where id=$1",
      [descriptor.id],
    );
    const operation = randomUUID(),
      lines = [
        {
          orderId: source.id,
          lineId: source.lines[0].id,
          revision: 1,
          quantity: 1,
          executionAttachments: [descriptor],
        },
      ];
    const plan = async (value: unknown = lines, op = operation, user = actor) =>
      (
        await db.query<any>(
          "select plan_production_lines($1,$2,$3,$4,$5,$6,$7,$8,$9) result",
          [
            id(1),
            id(2),
            id(3),
            user,
            op,
            "Execution only plan",
            "Stitching",
            "",
            JSON.stringify(value),
          ],
        )
      ).rows[0].result;
    await assert.rejects(plan(lines, randomUUID(), other), /not_authorised/);
    await assert.rejects(
      plan(
        [
          {
            ...lines[0],
            executionAttachments: [{ ...descriptor, name: "wrong.png" }],
          },
        ],
        randomUUID(),
      ),
      /not_authorised/,
    );
    for (const attachments of [
      [descriptor, descriptor],
      null,
      [{ ...descriptor, url: "https://invalid.example" }],
      Array.from({ length: 17 }, () => ({ ...descriptor, id: randomUUID() })),
    ]) {
      assert.equal(validExecutionAttachments(attachments), false);
      await assert.rejects(
        plan(
          [{ ...lines[0], executionAttachments: attachments }],
          randomUUID(),
        ),
        /invalid_execution|not_authorised/,
      );
    }
    const result = await plan();
    assert.deepEqual(result.order.items[0].instructions.executionAttachments, [
      descriptor,
    ]);
    assert.deepEqual(result.order.items[0].instructions.attachmentIds, []);
    assert.equal(
      result.order.items[0].instructions.sourceSnapshot.instructions,
      source.lines[0].instructions,
    );
    validateOrder(result.order as ProductionOrder);
    assert.deepEqual(
      await plan(),
      result,
      "Exact lost-response retry returns same PRD and item claims",
    );
    await assert.rejects(
      plan([{ ...lines[0], executionAttachments: [] }]),
      /operation_payload_changed/,
    );
    assert.deepEqual(
      (
        await db.query<any>("select document from sales_orders where id=$1", [
          source.id,
        ])
      ).rows[0].document,
      saved,
      "SO remains byte-for-byte unchanged",
    );
    assert.deepEqual(await counts(), {
      ...before,
      plans: before.plans + 1,
      claims: 1,
    });
    await assert.rejects(
      db.query(
        "update production_execution_attachment_claims set attachment='{}' where asset_id=$1",
        [descriptor.id],
      ),
      /immutable/,
    );
    await assert.rejects(
      db.query(
        "delete from production_execution_attachment_uploads where asset_id=$1",
        [descriptor.id],
      ),
      /immutable/,
    );
    const modified = structuredClone(result.order);
    modified.revision = 1;
    modified.items[0].instructions.executionAttachments = [];
    await assert.rejects(
      db.query("select save_production_order($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        actor,
        randomUUID(),
        JSON.stringify(modified),
        JSON.stringify(modified),
      ]),
      /linked_plan_requires_impact_review/,
    );
    // A known original source attachment can be retained by another authorized
    // production employee; ownership of an unrelated staged upload cannot.
    await db.query(
      "insert into sales_order_attachment_claims(order_id,line_id,asset_id,first_revision) values($1,$2,$3,1)",
      [source.id, source.lines[0].id, descriptor.id],
    );
    await db.query(
      "select production_validate_execution_attachments($1,$2,$3,$4,$5,$6,1,$7,$8)",
      [
        id(1),
        id(2),
        id(3),
        other,
        source.id,
        source.lines[0].id,
        JSON.stringify([descriptor]),
        JSON.stringify({ attachments: [descriptor] }),
      ],
    );
    await assert.rejects(
      db.query(
        "select production_validate_execution_attachments($1,$2,$3,$4,$5,$6,1,$7,'{}')",
        [
          id(1),
          id(2),
          id(3),
          other,
          source.id,
          source.lines[0].id,
          JSON.stringify([descriptor]),
        ],
      ),
      /not_authorised/,
    );
    for (const role of ["anon", "authenticated"]) {
      for (const table of [
        "production_execution_attachment_claims",
        "production_execution_attachment_uploads",
      ])
        assert.equal(
          (
            await db.query<any>(
              "select has_table_privilege($1,$2,'select,insert,update,delete') allowed",
              [role, table],
            )
          ).rows[0].allowed,
          false,
        );
      for (const fn of [
        "production_execution_attachment_version()",
        "production_execution_attachment_reserve(uuid,uuid,uuid,uuid,jsonb)",
      ])
        assert.equal(
          (
            await db.query<any>(
              "select has_function_privilege($1,$2,'execute') allowed",
              [role, fn],
            )
          ).rows[0].allowed,
          false,
        );
    }
    for (const table of [
      "production_execution_attachment_claims",
      "production_execution_attachment_uploads",
    ])
      assert.equal(
        (
          await db.query<any>(
            "select has_table_privilege('service_role',$1,'update,delete') allowed",
            [table],
          )
        ).rows[0].allowed,
        false,
        "Default project grants cannot broaden immutable-claim privileges",
      );
    assert.equal(
      (
        await db.query<any>(
          "select bool_and(not prosecdef) safe from pg_proc where proname like 'production_%execution_attachment%'",
        )
      ).rows[0].safe,
      true,
    );
    assert.equal(
      (
        await db.query<any>(
          "select bool_and(relrowsecurity) safe from pg_class where relname in ('production_execution_attachment_claims','production_execution_attachment_uploads')",
        )
      ).rows[0].safe,
      true,
    );
    assert.equal(
      (await reserve()).status,
      "stored",
      "Completed original upload replay remains stable",
    );
    const manual = {
      ...result.order,
      id: randomUUID(),
      revision: 0,
      reference: "PRD/UNLINKED",
      sourceAllocations: undefined,
      planningVersion: undefined,
      items: [
        {
          ...result.order.items[0],
          id: randomUUID(),
          instructions: {
            text: "Execution only",
            version: 1,
            attachmentIds: [],
            executionAttachments: [descriptor],
          },
        },
      ],
    };
    await assert.rejects(
      db.query("select save_production_order($1,$2,$3,$4,$5,$6,$7)", [
        id(1),
        id(2),
        id(3),
        actor,
        randomUUID(),
        JSON.stringify(manual),
        JSON.stringify(manual),
      ]),
      /requires_source_allocation/,
    );
    await plan([{ ...lines[0], quantity: 19 }], randomUUID());
    assert.equal(
      (await reserve()).status,
      "stored",
      "Completed upload replay survives full demand consumption",
    );
    await assert.rejects(
      reserve({ ...request, id: randomUUID() }),
      /line_not_pending/,
    );
    assert.deepEqual(
      await counts(),
      { ...before, plans: before.plans + 2, claims: 2 },
      "Execution evidence still has no stock, accounting or job effects",
    );
    console.log(
      `PASS ${db.native ? "native PostgreSQL" : "PGlite"} execution media: Production role/exact active SO revision, immutable exact metadata/PRD-item claims, bounded16, cross-actor/line/entity/stale/replay rejection, unchanged SO/stock/accounting/jobs, no source inference, original media_assets IDs separate, RLS/default-deny INVOKER.`,
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
