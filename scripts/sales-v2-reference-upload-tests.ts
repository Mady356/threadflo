import assert from "node:assert/strict";
import sharp from "sharp";
import { salesReferenceUpload } from "../lib/server/sales-reference-uploads";
import type { OperationalActor } from "../lib/server/operational/authz";
import { id } from "./retail-test-fixture";

// Isolated storage-protocol test: in-memory bytes and a fake private bucket.
// No cloud credentials, customer originals, storage URLs or inference requests.
async function main() {
  const actor = {
    businessId: id(1),
    businessGroupId: id(2),
    userId: id(9),
    role: "sales",
  } as OperationalActor;
  const bytes = await sharp({
    create: { width: 8, height: 8, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer();
  const target = {
    entity: id(3),
    order: id(1500),
    line: id(1501),
    asset: id(1502),
    size: bytes.length,
    mime: "image/png",
    action: "reserve" as "reserve" | "finish",
  };
  let row: any = null,
    uploaded: Buffer | null = null,
    reservations = 0,
    signed = 0,
    writes = 0,
    quota = true;
  const client = {
    from(table: string) {
      assert.equal(table, "capture_assets");
      let patch: Record<string, unknown> | null = null;
      const query: any = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: row, error: null }),
        update: (value: Record<string, unknown>) => {
          patch = value;
          return query;
        },
        then(resolve: any) {
          if (patch) {
            row = { ...row, ...patch };
            writes++;
          }
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return query;
    },
    async rpc(name: string, { p_record }: any) {
      assert.equal(name, "reserve_capture_asset");
      assert.equal(p_record.target_type, "sales_order_reference");
      reservations++;
      if (quota)
        row = {
          ...p_record,
          status: "uploading",
          created_at: "2026-11-23T00:00:00.000Z",
        };
      return { data: quota, error: null };
    },
    storage: {
      from(bucket: string) {
        assert.ok(bucket);
        return {
          async createSignedUploadUrl(path: string, options: any) {
            assert.equal(
              path,
              `business/${id(1)}/capture/${id(1502)}/original`,
            );
            assert.equal(options.upsert, false);
            signed++;
            return { data: { token: "fictional-private-token" }, error: null };
          },
          async download() {
            return uploaded
              ? { data: new Blob([new Uint8Array(uploaded)]), error: null }
              : { data: null, error: { message: "missing" } };
          },
        };
      },
    },
  } as unknown as Parameters<typeof salesReferenceUpload>[2];
  const reserved = await salesReferenceUpload(actor, target, client);
  assert.equal(reserved.status, "uploading");
  assert.equal(reservations, 1);
  assert.equal(signed, 1);
  assert.equal(
    (await salesReferenceUpload(actor, target, client)).id,
    target.asset,
  );
  assert.equal(reservations, 1, "Uncertain reserve keeps original id");
  await assert.rejects(
    salesReferenceUpload(actor, { ...target, line: id(1599) }, client),
    /different contents or access/,
  );
  await assert.rejects(
    salesReferenceUpload({ ...actor, userId: id(1598) }, { ...target }, client),
    /different contents or access/,
  );
  await assert.rejects(
    salesReferenceUpload(actor, { ...target, action: "finish" }, client),
    /has not reached storage/,
  );
  uploaded = Buffer.from("not an image");
  await assert.rejects(
    salesReferenceUpload(actor, { ...target, action: "finish" }, client),
    /declared type or size/,
  );
  assert.equal(writes, 0);
  uploaded = bytes;
  const saved = await salesReferenceUpload(
    actor,
    { ...target, action: "finish" },
    client,
  );
  assert.equal(saved.status, "stored");
  assert.equal(writes, 1);
  assert.equal(row.metadata.original.width_px, 8);
  assert.equal(row.metadata.original.byte_size, bytes.length);
  assert.match(row.metadata.original.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(row.metadata.derivatives, []);
  assert.deepEqual(row.metadata.quality_findings, []);
  assert.deepEqual(
    await salesReferenceUpload(actor, { ...target, action: "finish" }, client),
    saved,
  );
  assert.equal(
    writes,
    1,
    "Lost finish response does not duplicate stored-original finalization",
  );
  assert.equal(
    (await salesReferenceUpload(actor, target, client)).status,
    "stored",
  );
  assert.equal(
    signed,
    2,
    "Stored original does not issue a replacement upload token",
  );
  row = null;
  quota = false;
  await assert.rejects(
    salesReferenceUpload(actor, target, client),
    /storage limit/,
  );
  console.log(
    "PASS Sales reference original-upload protocol: private target/creator binding, same-id reserve/finish recovery, no overwrite, physical bytes/type/hash verification, quota, no derivatives or inference. Storage is mocked, not a hosted upload test.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
