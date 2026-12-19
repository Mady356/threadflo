import { readFile, writeFile, readdir, open, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { verifyFrozenReplay } from "./verify";
import {
  classificationDigest,
  CLASSIFICATION_MODEL,
} from "../../lib/vision/category/classification";
import {
  requestClassification,
  MAX_REQUEST_RESERVATION_USD,
  type ClassificationReceipt,
} from "../../lib/vision/category/classification-provider";
import { FileClassificationStore } from "../../lib/vision/category/classification-store";

async function main() {
  const directory = resolve(process.argv[2] || ""),
    calibration = process.argv.includes("--calibration");
  if (!process.argv[2])
    throw Error(
      "Pass frozen evidence directory. Use --calibration for the first small batch.",
    );
  const verified = await verifyFrozenReplay(directory);
  if (verified.completed === verified.requests) {
    console.log(
      JSON.stringify({
        ...verified,
        status: "all_completed_reused",
        newCalls: 0,
      }),
    );
    return;
  }
  const manifest = JSON.parse(
    await readFile(join(directory, "manifest.frozen.json"), "utf8"),
  );
  const requests = JSON.parse(
    await readFile(join(directory, "blind/requests.json"), "utf8"),
  );
  const freeze = JSON.parse(
    await readFile(join(directory, "freeze-receipt.json"), "utf8"),
  );
  if (
    classificationDigest(manifest) !== freeze.manifestSha256 ||
    classificationDigest(requests) !== freeze.requestsSha256
  )
    throw Error("frozen_input_changed");
  if (!calibration && !process.argv.includes("--complete"))
    throw Error(
      "Choose --calibration first, then --complete after reviewing its cost and execution.",
    );
  if (!calibration) {
    const check = JSON.parse(
      await readFile(join(directory, "calibration-check.json"), "utf8"),
    );
    if (
      check.status !== "passed" ||
      check.frozenManifest !== freeze.manifestSha256
    )
      throw Error("calibration_not_verified");
  }
  const key =
    process.env.TYPESAFE_API_KEY ||
    (await readFile(
      process.env.TYPESAFE_API_KEY_FILE ||
        "/private/tmp/threadflo-typesafe-access/api-key",
      "utf8",
    )
      .then((s) => s.trim())
      .catch(() => ""));
  if (!key)
    throw Error("Missing private TYPESAFE_API_KEY or TYPESAFE_API_KEY_FILE.");
  const ledger = join(directory, "receipts");
  await mkdir(ledger, { recursive: true, mode: 0o700 });
  const lock = await open(join(ledger, "replay.lock"), "wx", 0o600).catch(
    () => {
      throw Error(
        "Another replay owns the budget lock; reconcile before clearing a stale lock.",
      );
    },
  );
  const store = new FileClassificationStore(ledger);
  const previous: any[] = JSON.parse(
    await readFile(join(directory, "request-results.json"), "utf8").catch(
      () => "[]",
    ),
  );
  const byId = new Map(previous.map((r) => [r.id, r]));
  try {
    for (const request of requests) {
      if (calibration && request.split !== "calibration") continue;
      if (byId.get(request.id)?.status === "completed") continue;
      let spent = 0,
        reserved = 0;
      for (const file of (await readdir(ledger)).filter((f) =>
        f.endsWith(".json"),
      )) {
        const r: ClassificationReceipt = JSON.parse(
          await readFile(join(ledger, file), "utf8"),
        );
        spent += r.costUsd ?? 0;
        if (["intent", "unknown_dispatch"].includes(r.status))
          reserved += MAX_REQUEST_RESERVATION_USD;
      }
      const images = [];
      for (const photo of request.images) {
        const bytes = await readFile(join(directory, photo.file));
        const { createHash } = await import("node:crypto");
        if (createHash("sha256").update(bytes).digest("hex") !== photo.sha256)
          throw Error("image_hash_changed");
        images.push({
          assetId: photo.sha256,
          original: bytes,
          sha256: photo.sha256,
          authorizedForExternalProcessing: true,
        });
      }
      const receipt = await requestClassification({
        businessId: "public-photo-classification-pilot",
        entityId: "offline-research",
        profileId: request.product,
        images,
        questions: request.questions,
        store,
        key,
        remainingUsd:
          Math.min(5, manifest.protocol.maxCombinedUsd) - spent - reserved,
      });
      const result = {
        id: request.id,
        groupId: request.groupId,
        product: request.product,
        mode: request.mode,
        batch: request.batch,
        status: receipt.status,
        key: receipt.key,
        rawFile: "receipts/" + receipt.key + ".json",
        model: receipt.modelReported ?? null,
        inputTokens: receipt.inputTokens ?? null,
        outputTokens: receipt.outputTokens ?? null,
        costUsd: receipt.costUsd ?? null,
        httpStatus: receipt.httpStatus ?? null,
        requestId: receipt.requestId ?? null,
      };
      byId.set(request.id, result);
      await writeFile(
        join(directory, "request-results.json"),
        JSON.stringify([...byId.values()], null, 2) + "\n",
      );
      console.log(JSON.stringify(result));
      if (
        receipt.status !== "completed" ||
        receipt.modelReported !== CLASSIFICATION_MODEL
      ) {
        await writeFile(
          join(directory, "execution-blocker.json"),
          JSON.stringify(
            {
              request: request.id,
              ...result,
              action:
                "Saved receipt; no automatic retry. Reconcile authentication, billing or uncertain dispatch before resubmitting.",
            },
            null,
            2,
          ),
        );
        break;
      }
    }
  } finally {
    await lock.close();
    const { unlink } = await import("node:fs/promises");
    await unlink(join(ledger, "replay.lock"));
  }
  const all = [...byId.values()];
  console.log(
    JSON.stringify({
      completed: all.filter((r) => r.status === "completed").length,
      required: requests.length,
      estimatedSpendUsd: all.reduce((n, r) => n + (r.costUsd || 0), 0),
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
