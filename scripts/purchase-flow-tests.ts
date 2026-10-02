import assert from "node:assert/strict";
import {
  newPurchaseHref,
  purchaseDraftId,
  savedPurchases,
} from "../lib/threadflo/purchase-drafts";
import { openPurchaseShare } from "../lib/threadflo/purchase-share";
import { queuePurchasePhoto } from "../lib/threadflo/purchase-photo-outbox";

async function main() {
  const first = new URL(newPurchaseHref("photo"), "https://example.invalid"),
    second = new URL(newPurchaseHref("photo"), "https://example.invalid");
  assert.notEqual(
    first.searchParams.get("draft"),
    second.searchParams.get("draft"),
  );
  assert(purchaseDraftId(first.searchParams.get("draft")));
  assert.equal(purchaseDraftId("../other"), null);
  const base = "threadflo:draft:v1:business:user:entity:pe",
    id = first.searchParams.get("draft")!;
  const document = {
    id,
    form: "pe",
    h: { bill_no: "Older invoice" },
    conf: {},
    history: [],
    lines: [],
  };
  const rows = new Map([
    [base, JSON.stringify({ savedAt: 1, doc: document })],
    [`${base}:${id}`, JSON.stringify({ savedAt: 2, doc: document })],
    [
      "threadflo:draft:v1:other:user:entity:pe",
      JSON.stringify({ savedAt: 3, doc: document }),
    ],
  ]);
  const storage = {
    length: rows.size,
    key: (i: number) => Array.from(rows.keys())[i],
    getItem: (k: string) => rows.get(k) || null,
  } as Storage;
  const before = JSON.stringify(Array.from(rows));
  const saved = savedPurchases(storage, base);
  assert.equal(saved.length, 2);
  assert(saved[0].href.includes(id));
  assert.equal(JSON.stringify(Array.from(rows)), before);
  const shared: ShareData[] = [];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      canShare: () => true,
      share: async (data: ShareData) => {
        shared.push(data);
      },
    },
  });
  const invoice = new File(["pdf"], "invoice.pdf", { type: "application/pdf" }),
    photo = new File(["image"], "item.jpg", { type: "image/jpeg" });
  await openPurchaseShare({ invoice, photos: [photo] }, "all");
  assert.deepEqual(shared[0].files, [invoice, photo]);
  assert(!("text" in shared[0]));
  await openPurchaseShare({ invoice, photos: [photo] }, "photos");
  assert.deepEqual(shared[1].files, [photo]);
  assert(!("text" in shared[1]));
  let running = 0,
    max = 0,
    calls = 0;
  const work = async () => {
    calls++;
    running++;
    max = Math.max(max, running);
    await new Promise((r) => setTimeout(r, 10));
    running--;
  };
  await Promise.all([
    queuePurchasePhoto("same", work),
    queuePurchasePhoto("same", work),
    queuePurchasePhoto("second", work),
    queuePurchasePhoto("third", work),
  ]);
  assert.equal(calls, 3);
  assert.equal(max, 2);
  await assert.rejects(
    queuePurchasePhoto("failed", async () => {
      throw Error("offline");
    }),
    /offline/,
  );
  await queuePurchasePhoto("failed", work);
  console.log(
    "PASS fresh unique draft IDs, isolated non-mutating resume list, PDF/photos-only share payload, bounded/deduplicated background queue and retry after failure.",
  );
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
