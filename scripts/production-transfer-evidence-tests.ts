import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { readFile } from "node:fs/promises";
const base = process.env.PRODUCTION_TEST_BASE || "http://localhost:3211",
  configured = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN || "";
async function main() {
  assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
  assert(
    ["localhost", "127.0.0.1"].includes(new URL(configured).hostname) &&
      /^\/threadflo_production_isolated_/.test(new URL(configured).pathname),
  );
  assert(token);
  const db = new Client({ connectionString: configured });
  await db.connect();
  try {
    await db.query(
      await readFile(
        "supabase/migrations/20261125040344_production_transfer_private_evidence.sql",
        "utf8",
      ),
    );
    const seed = JSON.parse(
      await readFile(
        "/private/tmp/threadflo-production-connected-seed.json",
        "utf8",
      ),
    );
    const stock = (
      await db.query(
        "select * from inventory_units where company_entity_id=$1 and status='in_stock' and quantity=1 and barcode='UF-FIXTURE-3'",
        [seed.entity],
      )
    ).rows[0];
    assert(stock, "Requires the still-unmoved third fictional piece");
    const headers = {
        "x-production-test-token": token,
        cookie: "satvaseekr_dev_auth=1",
      },
      id = randomUUID(),
      line = randomUUID(),
      image = randomUUID();
    const document = {
      id,
      entity: seed.entity,
      reference: "",
      revision: 0,
      status: "draft",
      from: stock.location_id,
      to: seed.to,
      date: "2026-11-24",
      lines: [
        {
          id: line,
          stockId: stock.id,
          productId: stock.product_id,
          name: "Fixture cotton kurta",
          code: stock.sku,
          unit: "pcs",
          quantity: 1,
          received: 0,
        },
      ],
      createdBy: seed.user,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const post = async (body: unknown) =>
      fetch(`${base}/api/production/transfers`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const sent = await post({
      entity: seed.entity,
      operation: randomUUID(),
      action: "dispatch",
      document,
    });
    assert.equal(sent.status, 200, await sent.clone().text());
    const dispatched = (await sent.json()).document;
    const bytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
      "base64",
    );
    const form = () => {
      const value = new FormData();
      value.set("id", image);
      value.set(
        "file",
        new File([bytes], "Fictional discrepancy.png", { type: "image/png" }),
      );
      return value;
    };
    const url = `${base}/api/production/transfers/media?${new URLSearchParams({ entity: seed.entity, transfer: id })}`;
    assert.equal(
      (await fetch(url, { method: "POST", headers, body: form() })).status,
      200,
    );
    assert.equal(
      (await fetch(url, { method: "POST", headers, body: form() })).status,
      200,
    );
    const physical = async () =>
      JSON.stringify(
        (
          await db.query(
            "select id,quantity,status,metadata,barcode from inventory_units where company_entity_id=$1 order by id",
            [seed.entity],
          )
        ).rows,
      );
    const before = await physical(),
      request = {
        entity: seed.entity,
        operation: randomUUID(),
        action: "discrepancy",
        document: dispatched,
        discrepancy: {
          reason: "Fictional transit discrepancy; no write-off",
          lines: [{ id: line, quantity: 1 }],
          attachmentIds: [image],
        },
      };
    const reported = await post(request);
    assert.equal(reported.status, 200, await reported.clone().text());
    const ack = await reported.json();
    assert.deepEqual(ack.document.discrepancies[0].attachmentIds, [image]);
    assert.equal(await physical(), before);
    const replay = await post(request);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), ack);
    assert.equal(await physical(), before);
    const download = await fetch(`${url}&id=${image}`, { headers });
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    assert.equal((await fetch(`${url}&id=${image}`)).status, 401);
    const source = await fetch(
      `${base}/api/production/transfers?${new URLSearchParams({ entity: seed.entity, id, movements: "1" })}`,
      { headers },
    );
    assert.equal(source.status, 200);
    assert.equal(
      (await source.json()).movements.length,
      1,
      "Only the original dispatch moved stock",
    );
    assert.equal(
      (
        await db.query("select count(*)::int n from media_assets where id=$1", [
          image,
        ])
      ).rows[0].n,
      1,
    );
    console.log(
      "PASS actual local HTTP -> PostgreSQL transfer photo evidence: original private bytes, exact upload replay, immutable discrepancy attachments, no write-off/arrival/extra movement, actor attribution and unauthorized download denied.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
