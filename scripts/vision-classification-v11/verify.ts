import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import {
  classificationKey,
  classificationDigest,
} from "../../lib/vision/category/classification";
import { prepareClassificationImages } from "../../lib/vision/category/classification-provider";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
import { QUESTION_VERSION_11 } from "../../lib/vision/category/classification-v11";
async function main() {
  const root = resolve(process.argv[2]),
    read = async (f: string) =>
      JSON.parse(await readFile(join(root, f), "utf8"));
  const freeze = await read("freeze-receipt.json"),
    requests = await read("requests.frozen.json"),
    policy = await read("protocol.frozen.json"),
    products = await read("products.prepared.json"),
    rows = await read("request-results.json");
  if (
    classificationDigest(requests) !== freeze.requestsSha256 ||
    classificationDigest(policy) !== freeze.policySha256 ||
    classificationDigest(products) !== freeze.productsSha256
  )
    throw Error("frozen_inputs_changed");
  const byId = new Map(rows.map((r: any) => [r.id, r]));
  const preparedCache = new Map<
      string,
      { original: string[]; prepared: string[] }
    >(),
    keys = new Set();
  for (const r of requests) {
    let images = preparedCache.get(r.group);
    if (!images) {
      const input = [];
      for (const f of r.images) {
        const original = await readFile(join(root, f.file));
        if (createHash("sha256").update(original).digest("hex") !== f.sha256)
          throw Error("image_bytes_changed");
        input.push({
          assetId: f.sha256,
          original,
          sha256: f.sha256,
          authorizedForExternalProcessing: true,
        });
      }
      const ready = await prepareClassificationImages(input);
      images = {
        original: r.images.map((f: any) => f.sha256),
        prepared: ready.map((b) =>
          createHash("sha256").update(b).digest("hex"),
        ),
      };
      preparedCache.set(r.group, images);
    }
    const key = classificationKey({
      businessId: "public-photo-classification-pilot",
      entityId: "offline-research",
      profileId: r.product,
      orderedImageHashes: images.original,
      preparedImageHashes: images.prepared,
      questions: r.questions,
      taxonomy: CAP_TAXONOMY_11,
      questionVersion: QUESTION_VERSION_11,
    });
    const row: any = byId.get(r.id);
    if (row?.key !== key) throw Error("slot_key_changed");
    const receipt = await read("receipts/" + key + ".json");
    if (
      receipt.status !== "completed" ||
      receipt.modelReported !== "jev-1.14.0" ||
      !receipt.requestId ||
      !receipt.raw
    )
      throw Error("completed_provider_receipt_required");
    const questions = Object.fromEntries(
      r.questions.map((q: any) => [q.id, q.question]),
    );
    if (JSON.stringify(questions) !== JSON.stringify(receipt.request.questions))
      throw Error("question_changed");
    if (
      JSON.stringify(images.prepared) !==
      JSON.stringify(receipt.request.images.map((i: any) => i.preparedSha256))
    )
      throw Error("prepared_payload_changed");
    keys.add(key);
  }
  const result = {
    status: "passed",
    classificationSlots: requests.length,
    uniquePaidClassificationReceipts: keys.size,
    identicalSlotsReused: requests.length - keys.size,
    allOrderedOriginalAndPreparedHashesVerified: true,
    allExactQuestionsAndModelVerified: true,
    networkRequests: 0,
  };
  await writeFile(
    join(root, "verification.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
