import assert from "node:assert/strict";
import { uploadProductPhoto } from "../lib/passport/photo-upload";
import type { PurchasePhoto } from "../lib/threadflo/purchase-photo-outbox";
import fixture from "../lib/smart-capture/contracts/examples/saree.partial-profile.json";
import type { ClothingProfile } from "../lib/smart-capture/generated/clothing-profile";
async function main() {
  let profile = structuredClone(fixture) as ClothingProfile,
    attachments = 0,
    uploads = 0,
    enqueues = 0,
    fail = true;
  let row: PurchasePhoto = {
    id: "local-photo",
    scope: "isolated",
    createdAt: 1,
    lineId: "main",
    status: "pending",
    file: new File(["photo"], "photo.png", { type: "image/png" }),
    target: {
      entity: "entity",
      mode: "product",
      targetType: "product",
      targetId: "product",
      lineId: "main",
    },
    productPhoto: {
      profileId: profile.profile_id,
      category: "saree",
      role: "front",
      makeMain: false,
    },
  };
  const io = {
    queue: async (_id: string, work: () => Promise<void>) => work(),
    store: async (r: PurchasePhoto) => {
      row = structuredClone(r);
    },
    read: async () => [row],
    upload: async () => {
      uploads++;
      return { id: "new", pageId: "page", version: 1, url: "/private/new" };
    },
    request: async (url: string, input?: unknown) => {
      const body = input as Record<string, unknown> | undefined;
      assert.equal(url, "/api/capture/assets/new/finalize");
      assert.equal(body?.operationId, row.id);
      if (!attachments) {
        attachments++;
        enqueues++;
      }
      // Transaction succeeded but its HTTP response was lost.
      if (fail) throw Error("Response lost");
      return {
        status: "attached",
        profileId: profile.profile_id,
        runId: "run",
      };
    },
  };
  const staleCaller = structuredClone(row);
  await assert.rejects(uploadProductPhoto(row, io), /Response lost/);
  assert.equal(row.status, "failed");
  assert(row.file);
  assert.equal(row.productPhoto?.attached, undefined);
  assert.equal(uploads, 1);
  assert.equal(attachments, 1);
  fail = false;
  await uploadProductPhoto(staleCaller, io);
  assert.equal(row.status, "stored");
  assert.equal(row.file, undefined);
  assert.equal(row.productPhoto?.runId, "run");
  assert.equal(uploads, 1);
  assert.equal(attachments, 1);
  assert.equal(enqueues, 1);
  await uploadProductPhoto(row, io);
  assert.equal(enqueues, 1);
  assert.equal(attachments, 1);
  console.log(
    "PASS mocked durable recovery: lost finalization response retains original, replay does not reupload/reattach/enqueue, and completed recovery is inert.",
  );
}
void main();
