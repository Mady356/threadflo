import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapConcurrent } from "../lib/async-work";
import {
  withCaptureRequest,
  captureRequestCheck,
} from "../lib/server/capture-request";
import { startInvoiceCapture } from "../lib/server/start-invoice-capture";
import type { OperationalActor } from "../lib/server/operational/authz";
async function main() {
  const actor = {} as OperationalActor,
    other = {};
  let checks = 0;
  const check = async () => {
    checks++;
  };
  await withCaptureRequest(async () => {
    await Promise.all([
      captureRequestCheck(actor, "same", check),
      captureRequestCheck(actor, "same", check),
    ]);
    await captureRequestCheck(other, "same", check);
    await captureRequestCheck(actor, "different", check);
  });
  assert.equal(checks, 3);
  await withCaptureRequest(() => captureRequestCheck(actor, "same", check));
  assert.equal(checks, 4);
  await withCaptureRequest(async () => {
    await assert.rejects(
      captureRequestCheck(actor, "denied", async () => {
        throw Error("denied");
      }),
    );
    await captureRequestCheck(actor, "denied", check);
  });
  assert.equal(checks, 5);
  const target = {
    entity: "entity",
    mode: "invoice" as const,
    targetType: "draft" as const,
    targetId: "invoice",
  };
  let queued = 0,
    wrong = false,
    seen: unknown;
  const io = {
    finish: async () => ({
      mode: "invoice",
      entity_id: wrong ? "other" : "entity",
      target_type: "draft",
      target_id: "invoice",
      line_id: null,
    }),
    selection: async () => ({ revision: 7, manifest: [] }),
    queue: async (_a: unknown, b: unknown) => {
      queued++;
      seen = b;
      return { id: "job" };
    },
  } as unknown as NonNullable<Parameters<typeof startInvoiceCapture>[2]>;
  await startInvoiceCapture(actor, { target, assetIds: ["one"] }, io);
  assert.equal(queued, 1);
  assert.deepEqual(seen, {
    assetIds: ["one"],
    selectionRevision: 7,
    scope: "all",
  });
  wrong = true;
  await assert.rejects(
    startInvoiceCapture(actor, { target, assetIds: ["one"] }, io),
    /this invoice/,
  );
  assert.equal(queued, 1);
  await assert.rejects(
    startInvoiceCapture(actor, { target, assetIds: ["one", "one"] }, io),
    /distinct/,
  );
  wrong = false;
  let active = 0, peak = 0;
  const originalFinish = io.finish;
  io.finish = async (...args) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    try { return await originalFinish(...args); } finally { active--; }
  };
  await startInvoiceCapture(actor, { target, assetIds: ["a", "b", "c", "d", "e", "f", "g", "h"] }, io);
  assert.equal(peak, 2, "large source verification has bounded memory pressure");
  const beforeFailure = queued;
  io.finish = async () => { throw Error("private source denied"); };
  await assert.rejects(startInvoiceCapture(actor, { target, assetIds: ["a", "b"] }, io), /denied/);
  assert.equal(queued, beforeFailure, "failed verification must never enqueue");
  const runSource = readFileSync(new URL("../lib/server/capture-runs.ts", import.meta.url), "utf8");
  assert.match(runSource, /await mapConcurrent\(row.asset_ids as string\[\],4,assetId=>captureAsset\(a,assetId\)\)/);
  await assert.rejects(mapConcurrent(["allowed", "denied"], 4, async id => {
    if (id === "denied") throw Error("forbidden");
    return id;
  }), /forbidden/, "parallel ownership checks fail closed");
  console.log(
    "PASS request-only authorization reuse, actor/target isolation, fresh request revalidation, rejected-check eviction, source target guard and selection revision forwarded to queue CAS.",
  );
}
void main();
