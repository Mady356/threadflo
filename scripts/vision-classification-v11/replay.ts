import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import {
  classificationQuestions11,
  QUESTION_VERSION_11,
} from "../../lib/vision/category/classification-v11";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
import { classificationDigest } from "../../lib/vision/category/classification";
import { BudgetClassificationStore } from "../../lib/vision/category/classification-budget-store";
import {
  requestClassification,
  type ClassificationReceipt,
} from "../../lib/vision/category/classification-provider";
async function main() {
  const root = resolve(process.argv[2] || ""),
    calibration = process.argv.includes("--calibration"),
    freeze = process.argv.includes("--freeze");
  const products = JSON.parse(
    await readFile(join(root, "products.prepared.json"), "utf8"),
  );
  const frozenFunding = await readFile(
    join(root, "protocol.frozen.json"),
    "utf8",
  )
    .then(JSON.parse)
    .catch(() => null);
  const prepaidSnapshotUsd =
    frozenFunding?.prepaidSnapshotUsd ??
    Number(process.env.THREADFLO_CLASSIFICATION_PREPAID_SNAPSHOT_USD);
  if (!Number.isFinite(prepaidSnapshotUsd) || prepaidSnapshotUsd < 5)
    throw Error(
      "Verify prepaid balance and set private THREADFLO_CLASSIFICATION_PREPAID_SNAPSHOT_USD before first freeze",
    );
  const qs = classificationQuestions11();
  const policy = {
    schema: "threadflo.classification-controlled.v1.1",
    taxonomy: CAP_TAXONOMY_11,
    questionVersion: QUESTION_VERSION_11,
    questions: qs,
    batchSize: 32,
    maxCombinedUsd: 5,
    prepaidSnapshotUsd,
    runpodUsd: 0,
    baseline: "immutable 1.0.0 243 receipts; no changed baseline",
    split:
      "all original60 development, all new48 source groups heldout; no asserted SKU/disjoint designs",
    methods: {
      A: "whole original photograph, all126 photos",
      B: "up to4 source-documented distinct photos per product; only actual multiview groups",
      C: "original primary plus automatic SAM surface and one existing decorative crop, frozen cohort only",
      D: "same eligible originals, masked photo Lab measures and Tesseract; DINO for similarity not classifier",
      E: "static specialist responsibility: D for measured Lab/OCR; B enums if real multiview else C when A abstains and C proposes, otherwise A. Conflicting A/C proposals remain unresolved; no label-tuned threshold.",
    },
    cohort:
      "C: each5th development roster entry, each4th heldout roster entry, plus every multiview group. A/C/D/E comparisons restricted to same chosen photos; B only true multiview cohort.",
    decision:
      "explicit visible feature AND supported permitted value; no confidence cutoff or autoaccept; all-negative multi answers abstain; no single-view gate; incompatible A/C values conflict",
    missing:
      "unsupported structured and supplied fields explicit; API failure distinct from abstention",
    review:
      "two independent AI reviewers, not human accuracy; heldout labels unopened until this policy and requests frozen",
  };
  const policyFile = join(root, "protocol.frozen.json");
  let existing: any;
  try {
    existing = JSON.parse(await readFile(policyFile, "utf8"));
  } catch {}
  if (
    existing &&
    classificationDigest(existing) !== classificationDigest(policy)
  )
    throw Error("policy_changed");
  if (!existing)
    await writeFile(policyFile, JSON.stringify(policy, null, 2) + "\n");
  const groups: any[] = [];
  for (const [index, p] of products.entries()) {
    const selected =
      p.photos.length > 1 ||
      (p.split === "development" ? index % 5 === 0 : (index - 60) % 4 === 0);
    p.photos.forEach((f: any, i: number) =>
      groups.push({
        id: p.id + "-A-" + i,
        product: p.id,
        split: p.split,
        method: "A",
        photoIndex: i,
        eligibleComparison: selected && i === 0,
        images: [f],
      }),
    );
    if (p.photos.length > 1)
      groups.push({
        id: p.id + "-B",
        product: p.id,
        split: p.split,
        method: "B",
        photoIndex: 0,
        eligibleComparison: true,
        images: p.photos.slice(0, 4),
      });
    if (selected && !calibration) {
      const sp = JSON.parse(
        await readFile(
          join(root, "specialists", p.photos[0].sha256 + ".json"),
          "utf8",
        ),
      );
      groups.push({
        id: p.id + "-C",
        product: p.id,
        split: p.split,
        method: "C",
        photoIndex: 0,
        eligibleComparison: true,
        images: [
          p.photos[0],
          ...sp.crops
            .slice(0, 2)
            .map((f: any) => ({ ...f, absolute: join(root, f.file) })),
        ],
        cropState: sp.crops.length
          ? "automatic_unverified_region"
          : "no_usable_crop",
      });
    }
  }
  const requests = groups.flatMap((g) =>
    Array.from({ length: Math.ceil(qs.length / 32) }, (_, i) => ({
      ...g,
      id: g.id + "-q" + i,
      group: g.id,
      questions: qs.slice(i * 32, (i + 1) * 32),
    })),
  );
  if (freeze) {
    await writeFile(
      join(root, "requests.frozen.json"),
      JSON.stringify(requests, null, 2) + "\n",
    );
    await writeFile(
      join(root, "freeze-receipt.json"),
      JSON.stringify(
        {
          at: new Date().toISOString(),
          policySha256: classificationDigest(policy),
          requestsSha256: classificationDigest(requests),
          productsSha256: classificationDigest(products),
          heldoutLabelsOpened: false,
          requestCount: requests.length,
          questionCount: qs.length,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      JSON.stringify({
        groups: groups.length,
        requests: requests.length,
        questions: qs.length,
      }),
    );
    return;
  }
  let selected = requests.filter((r) =>
    calibration ? ["P001-A-0", "P004-A-0", "P005-A-0"].includes(r.group) : true,
  );
  if (!calibration) {
    const frozen = JSON.parse(
        await readFile(join(root, "requests.frozen.json"), "utf8"),
      ),
      receipt = JSON.parse(
        await readFile(join(root, "freeze-receipt.json"), "utf8"),
      );
    if (
      classificationDigest(frozen) !== receipt.requestsSha256 ||
      classificationDigest(products) !== receipt.productsSha256 ||
      classificationDigest(policy) !== receipt.policySha256
    )
      throw Error("frozen_requests_changed");
    selected = frozen;
    const check = JSON.parse(
      await readFile(join(root, "calibration-check.json"), "utf8"),
    );
    if (check.status !== "passed") throw Error("calibration_required");
  }
  const key = (
    process.env.TYPESAFE_API_KEY ||
    (await readFile(
      process.env.TYPESAFE_API_KEY_FILE ||
        "/private/tmp/threadflo-typesafe-access/api-key",
      "utf8",
    ))
  ).trim();
  if (!key) throw Error("TYPESAFE_API_KEY_FILE required");
  await mkdir(join(root, "receipts"), { recursive: true, mode: 0o700 });
  const store = new BudgetClassificationStore(
    join(root, "budget.sqlite"),
    "visual-v11-20261212",
    5,
    prepaidSnapshotUsd,
  );
  let cursor = 0,
    stop = false;
  const results: any[] = JSON.parse(
    await readFile(join(root, "request-results.json"), "utf8").catch(
      () => "[]",
    ),
  );
  const byId = new Map(results.map((r) => [r.id, r]));
  let progressWrite = Promise.resolve();
  // Four workers share the same atomic ledger. Each raw response is checkpointed before interpretation.
  async function worker() {
    while (!stop && cursor < selected.length) {
      const r = selected[cursor++];
      const images = [];
      for (const f of r.images) {
        const original = await readFile(join(root, f.file)).catch(() =>
          readFile(f.absolute),
        );
        if (createHash("sha256").update(original).digest("hex") !== f.sha256)
          throw Error("image_hash_changed");
        images.push({
          assetId: f.sha256,
          original,
          sha256: f.sha256,
          authorizedForExternalProcessing: true,
        });
      }
      const stages: any = {};
      const receipt = await requestClassification({
        businessId: "public-photo-classification-pilot",
        entityId: "offline-research",
        profileId: r.product,
        images,
        questions: r.questions,
        store,
        key,
        remainingUsd: 5,
        taxonomy: CAP_TAXONOMY_11,
        questionVersion: QUESTION_VERSION_11,
        maxQuestions: 32,
        onTiming: (s, ms) => (stages[s] = ms),
      });
      await writeFile(
        join(root, "receipts", receipt.key + ".json"),
        JSON.stringify(receipt, null, 2) + "\n",
      );
      const row = {
        id: r.id,
        group: r.group,
        product: r.product,
        split: r.split,
        method: r.method,
        photoIndex: r.photoIndex,
        eligibleComparison: r.eligibleComparison,
        status: receipt.status,
        key: receipt.key,
        requestId: receipt.requestId,
        model: receipt.modelReported,
        inputTokens: receipt.inputTokens,
        outputTokens: receipt.outputTokens,
        costUsd: receipt.costUsd,
        timings:
          stages.inference_round_trip !== undefined
            ? stages
            : (byId.get(r.id)?.timings ?? stages),
        cachePreprocessingMs:
          stages.inference_round_trip === undefined
            ? stages.preprocessing
            : undefined,
      };
      byId.set(r.id, row);
      progressWrite = progressWrite.then(() =>
        writeFile(
          join(root, "request-results.json"),
          JSON.stringify([...byId.values()], null, 2) + "\n",
        ),
      );
      await progressWrite;
      console.log(JSON.stringify(row));
      if (receipt.status !== "completed" && receipt.status !== "intent") {
        stop = true;
        await writeFile(
          join(root, "execution-blocker.json"),
          JSON.stringify(
            {
              request: r.id,
              status: receipt.status,
              httpStatus: receipt.httpStatus,
              key: receipt.key,
              action:
                "No automatic retry. Reconcile receipt and billing before recovery.",
            },
            null,
            2,
          ),
        );
      }
    }
  }
  try {
    const outcomes = await Promise.allSettled(
      Array.from({ length: calibration ? 1 : 4 }, () =>
        worker().catch((error) => {
          stop = true;
          throw error;
        }),
      ),
    );
    const failure = outcomes.find(
      (o): o is PromiseRejectedResult => o.status === "rejected",
    );
    if (failure) throw failure.reason;
    for (const row of byId.values()) {
      const final = await store.get(row.key);
      if (final && final.status !== row.status) {
        Object.assign(row, {
          status: final.status,
          requestId: final.requestId,
          model: final.modelReported,
          inputTokens: final.inputTokens,
          outputTokens: final.outputTokens,
          costUsd: final.costUsd,
        });
        await writeFile(
          join(root, "receipts", final.key + ".json"),
          JSON.stringify(final, null, 2) + "\n",
        );
      }
    }
  } finally {
    await writeFile(
      join(root, "request-results.json"),
      JSON.stringify([...byId.values()], null, 2) + "\n",
    );
    await writeFile(
      join(root, "budget-snapshot.json"),
      JSON.stringify(store.snapshot(), null, 2) + "\n",
    );
    store.close();
  }
  console.log(
    JSON.stringify({
      completed: [...byId.values()].filter((r) => r.status === "completed")
        .length,
      required: selected.length,
      stopped: stop,
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
