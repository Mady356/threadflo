/** Real HTTP -> loopback native Postgres. Generated fictional bytes only;
 * this test never contacts hosted Supabase or sends merchant documents. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { Pool } from "pg";
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3200",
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
    const headers = {
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    const bytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const doc = {
      id: randomUUID(),
      entity: id(4),
      revision: 0,
      reference: "",
      status: "open",
      customer: { id: id(6), name: "Fictional customer", phone: "9999991234" },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional garment",
          code: "REF-FIXTURE",
          colour: "Maroon",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 8000,
          fulfilment: "Make",
          instructions: "Full sleeves",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const descriptor = {
      id: randomUUID(),
      kind: "measurement",
      name: "fictional-measurements.png",
      mime: "image/png",
      size: bytes.length,
    };
    const body = {
      ...descriptor,
      entity: id(4),
      order: doc.id,
      line: doc.lines[0].id,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    const command = async (
      path: string,
      payload: unknown,
      authenticated = true,
    ) => {
      const r = await fetch(base + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authenticated ? headers : {}),
        },
        body: JSON.stringify(payload),
      });
      return { status: r.status, body: await r.json() };
    };
    const reserve = await command("/api/sales/order-attachments", {
      ...body,
      action: "reserve",
    });
    assert.equal(reserve.status, 200, JSON.stringify(reserve));
    assert.equal(
      (
        await command(
          "/api/sales/order-attachments",
          { ...body, action: "reserve" },
          false,
        )
      ).status,
      401,
    );
    assert.equal(
      (
        await command("/api/sales/order-attachments", {
          ...body,
          action: "finish",
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await command("/api/sales/order-attachments", {
          ...body,
          action: "reserve",
          sha256: "f".repeat(64),
        })
      ).status,
      409,
    );
    const address = reserve.body.localUploadUrl;
    assert.equal((await fetch(base + address, { headers })).status, 409);
    assert.equal(
      (
        await fetch(base + address, {
          method: "PUT",
          headers,
          body: "not the original",
        })
      ).status,
      409,
    );
    const uploaded = await fetch(base + address, {
      method: "PUT",
      headers,
      body: new Uint8Array(bytes),
    });
    assert.equal(uploaded.status, 200, await uploaded.text());
    const read = await fetch(base + address, { headers });
    assert.equal(read.status, 200);
    assert.equal(read.headers.get("cache-control"), "private, no-store");
    assert.equal(read.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await read.arrayBuffer()), bytes);
    assert.equal(
      (
        await command("/api/sales/order-attachments", {
          ...body,
          action: "finish",
        })
      ).body.status,
      "stored",
    );
    assert.equal(
      (await fetch(base + address.replace(id(4), id(999)), { headers })).status,
      404,
    );
    const save = {
      entity: id(4),
      operation: randomUUID(),
      action: "save",
      order: {
        ...doc,
        lines: [{ ...doc.lines[0], attachments: [descriptor] }],
      },
    };
    const first = await command("/api/sales/orders", save);
    assert.equal(first.status, 200, JSON.stringify(first));
    assert.deepEqual(first.body.order.lines[0].attachments, [descriptor]);
    assert.deepEqual(await command("/api/sales/orders", save), first);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_order_attachment_claims where order_id=$1",
          [doc.id],
        )
      ).rows[0].n,
      1,
    );
    const foreign = {
      ...doc,
      id: randomUUID(),
      lines: [{ ...doc.lines[0], attachments: [descriptor] }],
    };
    assert.notEqual(
      (
        await command("/api/sales/orders", {
          entity: id(4),
          operation: randomUUID(),
          action: "save",
          order: foreign,
        })
      ).status,
      200,
    );
    const productionToken = process.env.THREADFLO_PRODUCTION_TEST_TOKEN;
    if (productionToken) {
      const prodHeaders = {
        "Content-Type": "application/json",
        "x-production-test-token": productionToken,
        cookie: "satvaseekr_dev_auth=1",
      };
      const demandAddress = base + address + "&productionDemand=1";
      const demandRead = await fetch(demandAddress, { headers: prodHeaders });
      assert.equal(demandRead.status, 200, await demandRead.clone().text());
      assert.deepEqual(Buffer.from(await demandRead.arrayBuffer()), bytes);
      assert.equal(
        (
          await fetch(demandAddress.replace(id(4), id(999)), {
            headers: prodHeaders,
          })
        ).status,
        403,
        "Production entity grant does not include another store",
      );
      assert.equal(
        (
          await fetch(base + `/api/sales/orders?entity=${id(4)}&id=${doc.id}`, {
            headers: prodHeaders,
          })
        ).status,
        401,
        "Production credentials do not authorise the general Sales API",
      );
      assert.equal(
        (
          await fetch(base + "/api/sales/order-attachments", {
            method: "POST",
            headers: prodHeaders,
            body: JSON.stringify({ ...body, action: "reserve" }),
          })
        ).status,
        401,
        "Production evidence read authority grants no upload authority",
      );
      assert.equal(
        (
          await fetch(demandAddress.replace(doc.lines[0].id, randomUUID()), {
            headers: prodHeaders,
          })
        ).status,
        404,
      );
      const before = (
        await db.query("select count(*)::int n from inventory_movements")
      ).rows[0].n;
      const response = await fetch(base + "/api/production/orders", {
          method: "POST",
          headers: prodHeaders,
          body: JSON.stringify({
            entity: id(4),
            operationId: randomUUID(),
            name: "Fictional private reference plan",
            workType: "Stitching",
            due: "",
            planLines: [
              {
                orderId: doc.id,
                lineId: doc.lines[0].id,
                revision: 1,
                quantity: 1,
                instructions: "Fictional reviewed execution only",
                description: "Fictional planned garment",
              },
            ],
          }),
        }),
        planned = await response.json();
      assert.equal(response.status, 200, JSON.stringify(planned));
      assert.equal(
        (await fetch(demandAddress, { headers: prodHeaders })).status,
        404,
        "Fully planned demand is no longer a pre-plan evidence-read authority",
      );
      const plan = planned.order,
        productionAddress =
          base +
          address +
          `&productionOrder=${plan.id}&productionItem=${plan.items[0].id}`;
      assert.equal(
        plan.items[0].instructions.text,
        "Fictional reviewed execution only",
      );
      assert.equal(
        plan.items[0].instructions.sourceSnapshot.instructions,
        doc.lines[0].instructions,
      );
      assert.equal(plan.items[0].description, "Fictional planned garment");
      assert.equal(
        (
          await db.query(
            "select created_by from production_orders where id=$1",
            [plan.id],
          )
        ).rows[0].created_by,
        process.env.THREADFLO_PRODUCTION_TEST_ROLE === "production"
          ? id(900001)
          : id(1),
        "The actual scoped command uses the configured Production employee, not an owner impersonation",
      );
      const opened = await fetch(productionAddress, { headers: prodHeaders });
      assert.equal(opened.status, 200, await opened.clone().text());
      assert.deepEqual(Buffer.from(await opened.arrayBuffer()), bytes);
      assert.equal(
        (
          await fetch(
            productionAddress.replace(plan.items[0].id, randomUUID()),
            { headers: prodHeaders },
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(productionAddress.replace(plan.id, randomUUID()), {
            headers: prodHeaders,
          })
        ).status,
        404,
      );
      const listing = await fetch(
          base + `/api/production/orders?entity=${id(4)}&sourceOrder=${doc.id}`,
          { headers: prodHeaders },
        ),
        list = await listing.json();
      assert.equal(listing.status, 200, JSON.stringify(list));
      assert.deepEqual(
        list.orders.map((o: any) => o.id),
        [plan.id],
      );
      const changed = {
        ...first.body.order,
        lines: [{ ...first.body.order.lines[0], attachments: [] }],
      };
      const preview = await command("/api/sales/orders", {
        entity: id(4),
        operation: randomUUID(),
        action: "preview",
        order: changed,
      });
      assert.equal(preview.status, 200, JSON.stringify(preview));
      assert.equal(preview.body.impacts.length, 1);
      const revised = await command("/api/sales/orders", {
        entity: id(4),
        operation: randomUUID(),
        action: "save",
        order: {
          ...changed,
          productionImpactReview: {
            revision: 1,
            allocationIds: preview.body.impacts.map((a: any) => a.allocationId),
          },
        },
      });
      assert.equal(revised.status, 200, JSON.stringify(revised));
      assert.deepEqual(revised.body.order.lines[0].attachments, []);
      assert.equal(
        (await fetch(productionAddress, { headers: prodHeaders })).status,
        200,
        "The old Production allocation retains its actual original attachment after the SO is revised",
      );
      const originalPlan = (
        await db.query("select document from production_orders where id=$1", [
          plan.id,
        ])
      ).rows[0].document;
      assert.deepEqual(
        originalPlan.items[0].instructions.sourceSnapshot.attachments,
        [descriptor],
      );
      assert.equal(
        (await db.query("select count(*)::int n from inventory_movements"))
          .rows[0].n,
        before,
      );
      console.log(
        "PASS actual cross-module HTTP/native PG: SO attachment -> real PRD allocation -> Production-only authenticated original read, wrong plan/item denied, source-filtered plan list, explicit changed-SO review, unchanged original PRD/media and no stock movement.",
      );
    }
    console.log(
      "PASS actual attachment HTTP/native Postgres: authentication, entity scope, pending state, changed hash, corrupted bytes, verified original read, stable reserve/finish and order retry, immutable claim and cross-order rejection.",
    );
  } finally {
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
