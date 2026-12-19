import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { BudgetClassificationStore } from "../../lib/vision/category/classification-budget-store";
import { requestClassification } from "../../lib/vision/category/classification-provider";
import {
  classificationDigest,
  type ClassificationQuestion,
} from "../../lib/vision/category/classification";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
async function main() {
  const root = resolve(process.argv[2]);
  const all = JSON.parse(
    await readFile(join(root, "requests.frozen.json"), "utf8"),
  );
  const groups = [
    ...new Map(
      all
        .filter((r: any) => r.method === "A" && r.eligibleComparison)
        .map((r: any) => [r.group, r]),
    ).values(),
  ] as any[];
  const questions: ClassificationQuestion[] = [
    {
      id: "cap",
      attribute: "photo.cap_box",
      question: {
        type: "box",
        instructions:
          "In photos[0], tightly bound the most prominent cap including its crown and bill. Ignore the wearer and other products.",
        criteria: {},
      },
    },
  ];
  for (let i = 1; i <= 4; i++) {
    questions.push(
      {
        id: "present_" + i,
        attribute: "cap.decoration.instances",
        option: String(i),
        question: {
          type: "choice",
          instructions: `Is a separate visible decoration number ${i} identifiable on the most prominent cap in photos[0], ordered from left to right by its image centre? Group letters of one wordmark together. Separate detached side/rear emblems, badges or illustrations are separate regions. Do not treat construction seams, eyelets, bill stickers or background text as decorations. Only pixels count.`,
          criteria: {
            visible:
              "The numbered decoration is visibly identifiable as a separate region.",
            no_additional:
              "Fewer than this many separate decorations are visible.",
            insufficient_evidence: "The region cannot be resolved.",
          },
        },
      },
      {
        id: "box_" + i,
        attribute: "cap.decoration.instances",
        option: "box_" + i,
        question: {
          type: "box",
          instructions: `In photos[0], tightly bound separate decoration number ${i} of the most prominent cap, ordering decorations by horizontal centre from left to right. Group one wordmark as one region; ignore bill stickers, seams, eyelets and background.`,
          criteria: {},
        },
      },
    );
  }
  const protocol = {
    schema: "threadflo.decoration-regions.v1.1",
    questionVersion: "cap-regions-1.1.0",
    questions,
    groups: groups.map((r) => ({
      id: r.group,
      product: r.product,
      images: r.images,
    })),
    decision:
      "Use box only if corresponding explicit presence=visible and valid bounds; merge overlaps IoU>=.7 retaining earlier; max4 regions is a bounded proposal, not a complete inventory. No confidence threshold, no human acceptance.",
    scope:
      "separate prespecified localization probe; does not alter frozen A–E inputs or crop recipe",
    heldoutLabelsOpened: false,
  };
  const path = join(root, "instances.protocol.frozen.json");
  try {
    if (
      classificationDigest(JSON.parse(await readFile(path, "utf8"))) !==
      classificationDigest(protocol)
    )
      throw Error("instance_policy_changed");
  } catch (e) {
    if ((e as any).code !== "ENOENT") throw e;
    await writeFile(path, JSON.stringify(protocol, null, 2) + "\n");
  }
  if (process.argv.includes("--freeze")) {
    console.log(groups.length);
    return;
  }
  const key = (
    await readFile(
      process.env.TYPESAFE_API_KEY_FILE ||
        "/private/tmp/threadflo-typesafe-access/api-key",
      "utf8",
    )
  ).trim();
  const store = new BudgetClassificationStore(
    join(root, "budget.sqlite"),
    "visual-v11-20261212",
    5,
    JSON.parse(await readFile(join(root, "protocol.frozen.json"), "utf8"))
      .prepaidSnapshotUsd,
  );
  const results = [];
  try {
    for (const r of groups) {
      const f = r.images[0],
        original = await readFile(join(root, f.file)).catch(() =>
          readFile(f.absolute),
        );
      if (createHash("sha256").update(original).digest("hex") !== f.sha256)
        throw Error("hash_changed");
      const receipt = await requestClassification({
        businessId: "public-photo-classification-pilot",
        entityId: "offline-research",
        profileId: r.product,
        images: [
          {
            assetId: f.sha256,
            original,
            sha256: f.sha256,
            authorizedForExternalProcessing: true,
          },
        ],
        questions,
        store,
        key,
        remainingUsd: 5,
        taxonomy: CAP_TAXONOMY_11,
        questionVersion: "cap-regions-1.1.0",
        maxQuestions: 32,
      });
      await writeFile(
        join(root, "receipts", receipt.key + ".json"),
        JSON.stringify(receipt, null, 2) + "\n",
      );
      results.push({
        product: r.product,
        split: r.split,
        sha256: f.sha256,
        key: receipt.key,
        status: receipt.status,
        answers: receipt.answers,
        requestId: receipt.requestId,
      });
      await writeFile(
        join(root, "instances.results.json"),
        JSON.stringify(results, null, 2) + "\n",
      );
      if (
        receipt.status !== "completed" &&
        !(
          receipt.httpStatus === 200 &&
          receipt.error === "provider_answer_contract"
        )
      )
        break;
      console.log(
        JSON.stringify({ product: r.product, status: receipt.status }),
      );
    }
  } finally {
    await writeFile(
      join(root, "budget-snapshot.json"),
      JSON.stringify(store.snapshot(), null, 2) + "\n",
    );
    store.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
