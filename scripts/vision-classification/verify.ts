import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { CAP_TAXONOMY } from "../../lib/vision/category/taxonomy";
import {
  CLASSIFICATION_MODEL,
  CLASSIFICATION_PREPROCESS,
  classificationDigest,
  classificationKey,
} from "../../lib/vision/category/classification";
import { prepareClassificationImages } from "../../lib/vision/category/classification-provider";
import { stableJSON } from "../../lib/smart-capture/views";

/** Offline integrity check before scoring or reusing paid receipts. Never dispatches an API request. */
export async function verifyFrozenReplay(directory: string) {
  const json = async (f: string) =>
    JSON.parse(await readFile(join(directory, f), "utf8"));
  const manifest = await json("manifest.frozen.json"),
    requests = await json("blind/requests.json"),
    freeze = await json("freeze-receipt.json"),
    protocol = await json("protocol.frozen.json");
  if (
    classificationDigest(manifest) !== freeze.manifestSha256 ||
    classificationDigest(requests) !== freeze.requestsSha256 ||
    classificationDigest(protocol) !== freeze.protocolSha256 ||
    stableJSON(protocol) !== stableJSON(manifest.protocol) ||
    classificationDigest(CAP_TAXONOMY) !== manifest.protocol.taxonomySha256
  )
    throw Error("frozen_input_changed");
  const prepared = new Map<string, { hash: string; bytes: number }>();
  for (const p of manifest.products)
    for (const photo of p.photos) {
      const original = await readFile(join(directory, photo.file)),
        blind = await readFile(join(directory, photo.blind_file));
      const digest = (b: Buffer) =>
        createHash("sha256").update(b).digest("hex");
      if (digest(original) !== photo.sha256 || digest(blind) !== photo.sha256)
        throw Error("frozen_image_changed:" + p.id);
      const [image] = await prepareClassificationImages([
        {
          assetId: photo.sha256,
          original,
          sha256: photo.sha256,
          authorizedForExternalProcessing: true,
        },
      ]);
      prepared.set(photo.sha256, { hash: digest(image), bytes: image.length });
    }
  const results = await json("request-results.json").catch((e: any) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  if (new Set(results.map((r: any) => r.id)).size !== results.length)
    throw Error("duplicate_result_id");
  let completed = 0;
  for (const r of results) {
    const q = requests.find((q: any) => q.id === r.id);
    if (
      !q ||
      !/^[a-f0-9]{64}$/.test(r.key) ||
      r.rawFile !== "receipts/" + r.key + ".json"
    )
      throw Error("unbound_receipt");
    const receipt = await json(r.rawFile),
      images = q.images.map((i: any) => {
        const p = prepared.get(i.sha256);
        if (!p) throw Error("unfrozen_image");
        return { sha256: i.sha256, preparedSha256: p.hash, bytes: p.bytes };
      });
    const key = classificationKey({
      businessId: "public-photo-classification-pilot",
      entityId: "offline-research",
      profileId: q.product,
      orderedImageHashes: images.map((i: any) => i.sha256),
      preparedImageHashes: images.map((i: any) => i.preparedSha256),
      questions: q.questions,
    });
    if (
      receipt.key !== key ||
      r.key !== key ||
      receipt.status !== r.status ||
      receipt.modelRequested !== CLASSIFICATION_MODEL ||
      receipt.request.preprocessing !== CLASSIFICATION_PREPROCESS ||
      stableJSON(receipt.request.images) !== stableJSON(images) ||
      stableJSON(receipt.request.questions) !==
        stableJSON(
          Object.fromEntries(q.questions.map((x: any) => [x.id, x.question])),
        )
    )
      throw Error("receipt_contract_mismatch:" + q.id);
    if (receipt.status === "completed") {
      const raw = JSON.parse(receipt.raw);
      if (
        receipt.modelReported !== CLASSIFICATION_MODEL ||
        raw.model !== CLASSIFICATION_MODEL ||
        stableJSON(raw.answers) !== stableJSON(receipt.answers) ||
        raw.usage.input_tokens !== receipt.inputTokens ||
        raw.usage.output_tokens !== receipt.outputTokens ||
        !receipt.requestId ||
        receipt.requestId !== r.requestId
      )
        throw Error("raw_receipt_mismatch:" + q.id);
      completed++;
    }
  }
  return {
    products: manifest.products.length,
    photos: prepared.size,
    requests: requests.length,
    completed,
    checkedReceipts: results.length,
  };
}
