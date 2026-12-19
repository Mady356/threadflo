import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { BudgetClassificationStore } from "../../lib/vision/category/classification-budget-store";
import { requestClassification } from "../../lib/vision/category/classification-provider";
import sharp from "sharp";
async function main() {
  const dir = mkdtempSync(join(tmpdir(), "threadflo-budget-"));
  const file = join(dir, "ledger.sqlite");
  const s = new BudgetClassificationStore(file, "race", 0.01102, 10);
  async function child(k: string) {
    return new Promise<string>((resolve, reject) => {
      const p = spawn(
        process.execPath,
        [
          "--import",
          "tsx",
          "scripts/vision-classification-v11/budget-child.ts",
          file,
          "race",
          k,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let out = "";
      p.stdout.on("data", (b) => (out += b));
      p.on("error", reject);
      p.on("exit", (c) =>
        c ? reject(Error("child failed")) : resolve(out.trim()),
      );
    });
  }
  const races = await Promise.all(
    Array.from({ length: 16 }, (_, i) =>
      child(i < 8 ? "duplicate" : String(i)),
    ),
  );
  assert.equal(races.filter((x) => x === "reserved").length, 4);
  assert.equal(s.snapshot().calls, 4);
  assert(s.snapshot().heldMicros <= s.snapshot().limitMicros);
  s.close();
  const reopened = new BudgetClassificationStore(file, "race", 0.01102, 10);
  assert.equal(reopened.snapshot().calls, 4);
  assert.equal((await reopened.get("duplicate"))!.status, "intent");
  reopened.close();
  const t = new BudgetClassificationStore(
    join(dir, "adapter.sqlite"),
    "adapter",
    0.02,
    10,
  );
  const image = await sharp({
    create: { width: 320, height: 320, channels: 3, background: "blue" },
  })
    .jpeg()
    .toBuffer();
  const crypto = await import("node:crypto");
  let sent = 0;
  const input = {
    businessId: "public",
    entityId: "offline",
    profileId: "one",
    images: [
      {
        assetId: "one",
        original: image,
        sha256: crypto.createHash("sha256").update(image).digest("hex"),
        authorizedForExternalProcessing: true,
      },
    ],
    questions: [
      {
        id: "q",
        attribute: "test",
        question: {
          type: "choice" as const,
          instructions: "test",
          criteria: { yes: "yes" },
        },
      },
    ],
    store: t,
    key: "mock-only",
    remainingUsd: 0.02,
  };
  const result = await requestClassification({
    ...input,
    send: async () => {
      sent++;
      return new Response(
        JSON.stringify({
          model: "jev-1.14.0",
          usage: { input_tokens: 1000, output_tokens: 5 },
          answers: { q: { type: "choice", choice: "yes", confidence: 0.9 } },
        }),
        { headers: { "x-request-id": "test-receipt" } },
      );
    },
  });
  assert.equal(result.status, "completed");
  await requestClassification({
    ...input,
    send: async () => {
      throw Error("must not send");
    },
  });
  assert.equal(sent, 1);
  assert.equal(t.snapshot().spentMicros, 42);
  assert.equal(t.snapshot().heldMicros, 0);
  const crash = await requestClassification({
    ...input,
    profileId: "timeout",
    send: async () => {
      throw Error("simulated unknown dispatch");
    },
  });
  assert.equal(crash.status, "unknown_dispatch");
  assert(t.snapshot().heldMicros > 0);
  await requestClassification({
    ...input,
    profileId: "timeout",
    send: async () => {
      throw Error("no retry");
    },
  });
  assert.equal(t.snapshot().calls, 2);
  const error = await requestClassification({
    ...input,
    profileId: "402",
    send: async () =>
      new Response("not funded", {
        status: 402,
        headers: { "x-request-id": "declined-402" },
      }),
  });
  assert.equal(error.status, "http_error");
  assert(t.snapshot().heldMicros > 0);
  t.reconcile(error.key, {
    providerRequestId: "declined-402",
    chargedMicros: 0,
    explanation: "Provider billing confirms zero charge for declined request",
  });
  assert.throws(() =>
    t.reconcile(error.key, {
      providerRequestId: "declined-402",
      chargedMicros: 0,
      explanation: "Repeat reconciliation is forbidden",
    }),
  );
  assert.throws(
    () => new BudgetClassificationStore(join(dir, "bad.sqlite"), "bad", 5, 1),
  );
  t.close();
  console.log(
    JSON.stringify(
      {
        status: "passed",
        concurrentProcesses: 16,
        atomicReservations: 4,
        checks: [
          "duplicates",
          "cross-job ceiling",
          "crash restart",
          "cache reuse",
          "raw checkpoint",
          "usage settlement",
          "uncertain holds",
          "402 holds",
          "evidence-backed reconciliation",
          "immutable funding",
        ],
      },
      null,
      2,
    ),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
