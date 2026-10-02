import assert from "node:assert/strict";
import { uploadPurchaseInvoice } from "../lib/threadflo/purchase-invoice-upload";
import type { PurchasePhoto } from "../lib/threadflo/purchase-photo-outbox";
async function main() {
  const row: PurchasePhoto = {
    id: "test-invoice",
    scope: "test-scope",
    lineId: "__invoice__",
    createdAt: 1,
    status: "pending",
    target: {
      entity: "test",
      mode: "invoice",
      targetType: "draft",
      targetId: "test",
    },
    invoiceFiles: [
      new File(["first"], "1.png", { type: "image/png" }),
      new File(["second"], "2.png", { type: "image/png" }),
    ],
  };
  let saved = row,
    fail = true,
    firstUploads = 0,
    secondUploads = 0,
    jobs = 0;
  const io = {
    read: async () => [saved],
    store: async (r: PurchasePhoto) => {
      saved = r;
    },
    upload: async (f: File) => {
      if (f.name === "1.png") firstUploads++;
      else {
        secondUploads++;
        if (fail) throw Error("offline");
      }
      return {
        id: f.name,
        url: "/asset/" + f.name,
        pageId: f.name,
        version: 1,
      };
    },
    request: async (url: string) => {
      assert.equal(url, "/api/capture/invoices/start");
      jobs++;
      return { id: "run-1", stage: "queued", revision: 1 };
    },
  };
  await assert.rejects(uploadPurchaseInvoice(row, io), /offline/);
  assert.equal(saved.invoicePages?.length, 1);
  assert.equal(saved.status, "failed");
  assert.equal(saved.invoiceFiles?.length, 2);
  fail = false;
  await Promise.all([
    uploadPurchaseInvoice(saved, io),
    uploadPurchaseInvoice(saved, io),
  ]);
  assert.equal(firstUploads, 1);
  assert.equal(secondUploads, 2);
  assert.equal(jobs, 1);
  assert.equal(saved.status, "stored");
  assert.equal(saved.invoiceRun?.id, "run-1");
  assert.equal(saved.invoiceFiles, undefined);
  await uploadPurchaseInvoice(row, io);
  assert.equal(jobs, 1);
  console.log(
    "PASS invoice retry checkpoints, same-tab duplicate suppression, original retention until enqueue, and completed-run recovery without reupload.",
  );
}
void main();
