/** Actual local HTTP / native PostgreSQL; fictional generated image only.
 * Does not apply migrations, reset databases or contact hosted services. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import sharp from "sharp";
const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(connection),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN,
  old = process.argv.includes("--old-schema");
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(token && ["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    const bytes = await sharp({
        create: { width: 8, height: 8, channels: 3, background: "#ffffff" },
      })
        .png()
        .toBuffer(),
      source = randomUUID(),
      line = randomUUID(),
      descriptor = {
        id: randomUUID(),
        kind: "measurement",
        mime: "image/png",
        name: "fictional-execution-measurements.png",
        size: bytes.length,
      },
      document = {
        id: source,
        entity: id(4),
        revision: 0,
        customer: { id: id(6), name: "Fictional execution customer" },
        neededBy: "",
        lines: [
          {
            id: line,
            kind: "custom",
            name: "Fictional execution kurta",
            code: "EXEC-HTTP",
            quantity: 10,
            unit: "pcs",
            estimatedRate: 1050,
            fulfilment: "Make",
            instructions: "Retained original customer instructions",
          },
        ],
      };
    await db.query("select sales_order_command($1,$2,$3,$4,$5,'save',$6)", [
      id(2),
      id(3),
      id(1),
      id(4),
      randomUUID(),
      JSON.stringify(document),
    ]);
    const headers = {
      "Content-Type": "application/json",
      "x-production-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const http = async (
      path: string,
      payload?: unknown,
      authenticated = true,
    ) => {
      const r = await fetch(base + path, {
        method: payload === undefined ? "GET" : "POST",
        headers: authenticated
          ? headers
          : { "Content-Type": "application/json" },
        ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
      });
      return { status: r.status, body: await r.json() };
    };
    const body = {
        ...descriptor,
        entity: id(4),
        order: source,
        line,
        revision: 1,
        productionDemand: true,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        action: "reserve",
      },
      plan = {
        entity: id(4),
        operationId: randomUUID(),
        name: "Fictional execution only plan",
        workType: "Stitching",
        due: "",
        planLines: [
          {
            orderId: source,
            lineId: line,
            revision: 1,
            quantity: 1,
            executionAttachments: [descriptor],
          },
        ],
      },
      cap = `/api/sales/order-attachments?${new URLSearchParams({ entity: id(4), productionDemand: "1", view: "capability" })}`;
    const counts = async () =>
      (
        await db.query(
          "select(select count(*) from inventory_movements)::int stock,(select count(*) from accounting_transactions)::int money,(select count(*) from production_jobs)::int jobs,(select count(*) from production_orders)::int plans,(select count(*) from sales_order_attachments)::int attachments",
        )
      ).rows[0];
    const before = await counts(),
      original = (
        await db.query("select document from sales_orders where id=$1", [
          source,
        ])
      ).rows[0].document;
    assert.equal((await http(cap, undefined, false)).status, 401);
    if (old) {
      assert.equal(
        (
          await db.query(
            "select to_regprocedure('public.production_execution_attachment_version()') installed",
          )
        ).rows[0].installed,
        null,
      );
      for (const response of [
        await http(cap),
        await http("/api/sales/order-attachments", body),
        await http("/api/production/orders", plan),
      ])
        assert.equal(response.status, 503, JSON.stringify(response));
      assert.deepEqual(await counts(), before);
      console.log(
        "PASS old-schema actual HTTP execution-media capability/upload/plan all fail closed503; zero uploads/plans/stock/jobs/accounting writes.",
      );
      return;
    }
    assert.deepEqual(await http(cap), {
      status: 200,
      body: { version: 1, executionAttachmentVersion: 1 },
    });
    assert.equal((await http(cap.replace(id(4), randomUUID()))).status, 403);
    const reserved = await http("/api/sales/order-attachments", body);
    assert.equal(reserved.status, 200, JSON.stringify(reserved));
    assert.equal(reserved.body.status, "uploading");
    assert.match(reserved.body.localUploadUrl, /productionDemand=1/);
    assert.equal((await http(reserved.body.localUploadUrl)).status, 409);
    const bad = await fetch(base + reserved.body.localUploadUrl, {
      method: "PUT",
      headers,
      body: "wrong original",
    });
    assert.equal(bad.status, 409);
    const uploaded = await fetch(base + reserved.body.localUploadUrl, {
      method: "PUT",
      headers,
      body: new Uint8Array(bytes),
    });
    assert.equal(uploaded.status, 200, await uploaded.text());
    assert.equal(
      (
        await http("/api/sales/order-attachments", {
          ...body,
          action: "finish",
        })
      ).body.status,
      "stored",
    );
    const preview = await fetch(base + reserved.body.localUploadUrl, {
      headers,
    });
    assert.equal(preview.status, 200);
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), bytes);
    assert.equal(preview.headers.get("cache-control"), "private, no-store");
    assert.equal(
      (await http("/api/sales/order-attachments", { ...body, revision: 2 }))
        .status,
      409,
    );
    assert.equal(
      (
        await http("/api/sales/order-attachments", {
          ...body,
          id: randomUUID(),
          revision: 2,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await http("/api/sales/order-attachments", {
          ...body,
          id: randomUUID(),
          line: randomUUID(),
        })
      ).status,
      409,
    );
    const forged = await http("/api/production/orders", {
      ...plan,
      operationId: randomUUID(),
      planLines: [
        {
          ...plan.planLines[0],
          executionAttachments: [{ ...descriptor, name: "not-original.png" }],
        },
      ],
    });
    assert.equal(forged.status, 409, JSON.stringify(forged));
    const first = await http("/api/production/orders", plan);
    assert.equal(first.status, 200, JSON.stringify(first));
    assert.deepEqual(
      first.body.order.items[0].instructions.executionAttachments,
      [descriptor],
    );
    assert.deepEqual(first.body.order.items[0].instructions.attachmentIds, []);
    assert.deepEqual(
      await http("/api/production/orders", plan),
      first,
      "Lost-response retry retains actual original operation, PRD, item and claim",
    );
    const changed = await http("/api/production/orders", {
      ...plan,
      planLines: [{ ...plan.planLines[0], executionAttachments: [] }],
    });
    assert.notEqual(changed.status, 200);
    const item = first.body.order.items[0].id,
      order = first.body.order.id,
      path = `/api/production/orders/media?${new URLSearchParams({ entity: id(4), order, item, id: descriptor.id })}`;
    const media = await fetch(base + path, { headers });
    assert.equal(media.status, 200, await media.clone().text());
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), bytes);
    assert.equal(media.headers.get("x-content-type-options"), "nosniff");
    assert.equal(media.headers.get("cache-control"), "private, no-store");
    assert.equal((await fetch(base + path, { headers: {} })).status, 401);
    for (const badPath of [
      path.replace(item, randomUUID()),
      path.replace(order, randomUUID()),
      path.replace(descriptor.id, randomUUID()),
    ])
      assert.equal((await fetch(base + badPath, { headers })).status, 404);
    assert.equal(
      (await fetch(base + path.replace(id(4), randomUUID()), { headers }))
        .status,
      403,
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from production_execution_attachment_claims where production_order_id=$1",
          [order],
        )
      ).rows[0].n,
      1,
    );
    assert.deepEqual(
      (
        await db.query("select document from sales_orders where id=$1", [
          source,
        ])
      ).rows[0].document,
      original,
    );
    assert.deepEqual(await counts(), {
      ...before,
      plans: before.plans + 1,
      attachments: before.attachments + 1,
    });
    console.log(
      "PASS actual HTTP execution media: capability, original generated image reserve/hash/PUT/finish/read, exact PRD-item immutable claim, byte-identical scoped media GET, replay once/changed payload denied, stale/foreign/malformed guards, original SO unchanged and zero stock/money/jobs writes.",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
