import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { readFile } from "node:fs/promises";
import {
  productionMediaType,
  stagePlanMedia,
} from "../lib/server/production-plan-media";
import { closeProductionDB } from "../lib/server/production-workspace";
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
  const seed = JSON.parse(
    await readFile(
      "/private/tmp/threadflo-production-connected-seed.json",
      "utf8",
    ),
  );
  const db = new Client({ connectionString: configured });
  await db.connect();
  try {
    await db.query(
      await readFile(
        "supabase/migrations/20261125035549_production_private_plan_media.sql",
        "utf8",
      ),
    );
    const order = randomUUID(),
      asset = randomUUID(),
      item = randomUUID(),
      other = randomUUID(),
      bytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
        "base64",
      );
    assert.equal(
      productionMediaType(Buffer.from("<script>bad</script>"), "image/png"),
      null,
    );
    assert.equal(
      productionMediaType(
        Buffer.from("0000ftypM4A " + String.fromCharCode(0, 0, 0, 0)),
        "audio/mp4",
      )?.kind,
      "voice",
    );
    assert.equal(
      productionMediaType(Buffer.from("0000ftypisom0000"), "video/mp4")?.kind,
      "video",
    );
    const upload = async (id = asset, body = bytes, entity = seed.entity) => {
      const form = new FormData();
      form.set("id", id);
      form.set(
        "file",
        new File([body], "Private fixture.png", { type: "image/png" }),
      );
      return fetch(
        `${base}/api/production/orders/media?${new URLSearchParams({ entity, order })}`,
        {
          method: "POST",
          headers: {
            "x-production-test-token": token,
            cookie: "satvaseekr_dev_auth=1",
          },
          body: form,
        },
      );
    };
    const first = await upload();
    assert.equal(first.status, 200, await first.clone().text());
    const acknowledged = await first.json();
    assert.equal(acknowledged.id, asset);
    const replay = await upload();
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), acknowledged);
    const changed = await upload(
      asset,
      Buffer.concat([bytes, Buffer.from("changed")]),
    );
    assert.equal(changed.status, 409);
    const rejected = await upload(
      randomUUID(),
      Buffer.from("<html>not an image</html>"),
    );
    assert.equal(rejected.status, 400);
    assert.equal((await fetch(new URL(acknowledged.url, base))).status, 401);
    let download = await fetch(new URL(acknowledged.url, base), {
      headers: {
        "x-production-test-token": token,
        cookie: "satvaseekr_dev_auth=1",
      },
    });
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    const document = {
      id: order,
      entity: seed.entity,
      reference: `PRD/${order.slice(0, 8)}`,
      name: "Fictional private instruction plan",
      workType: "Stitching",
      due: "",
      revision: 0,
      status: "planned",
      items: [
        {
          id: item,
          description: "Fixture cotton panel",
          quantity: 2,
          unit: "pcs",
          instructions: {
            text: "Original scoped instructions",
            version: 1,
            attachmentIds: [asset],
          },
        },
      ],
    };
    const save = async (order: unknown) =>
      fetch(`${base}/api/production/orders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-production-test-token": token,
          cookie: "satvaseekr_dev_auth=1",
        },
        body: JSON.stringify({
          entity: seed.entity,
          operationId: randomUUID(),
          order,
        }),
      });
    const saved = await save(document);
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal(
      (await saved.json()).order.items[0].instructions.attachmentIds[0],
      asset,
    );
    const stolen = await save({ ...document, id: other });
    assert.equal(
      stolen.status,
      403,
      "An asset cannot be attached to another plan",
    );
    download = await fetch(new URL(acknowledged.url, base), {
      headers: {
        "x-production-test-token": token,
        cookie: "satvaseekr_dev_auth=1",
      },
    });
    assert.equal(download.status, 200);
    const actor = {
      userId: seed.user,
      businessId: seed.business,
      businessGroupId: seed.group,
      role: "viewer" as const,
      isDemo: true,
    };
    await assert.rejects(
      () =>
        stagePlanMedia(
          actor,
          seed.entity,
          order,
          randomUUID(),
          new File([bytes], "Fixture.png", { type: "image/png" }),
        ),
      /not permitted/,
    );
    const count = await db.query(
      "select count(*)::int n from media_assets where id=$1",
      [asset],
    );
    assert.equal(count.rows[0].n, 1);
    const policy = await db.query(
      "select qual from pg_policies where schemaname='public' and tablename='media_assets' and policyname='production_plan_media_api_only'",
    );
    assert.match(policy.rows[0].qual, /productionPlan/);
    assert.equal(
      (
        await db.query(
          "select public from storage.buckets where id='threadflo-production-private'",
        )
      ).rows[0].public,
      false,
    );
    console.log(
      "PASS actual local HTTP and PostgreSQL private plan media: signature validation, actor/store scope, private bytes, exact-ID replay, changed payload rejection, no cross-plan attachment, read-only denial, restrictive RLS/private bucket.",
    );
  } finally {
    await db.end();
    await closeProductionDB();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
