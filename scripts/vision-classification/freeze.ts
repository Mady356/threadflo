import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  classificationQuestions,
  classificationDigest,
  CLASSIFICATION_MODEL,
  QUESTION_VERSION,
  CLASSIFICATION_PREPROCESS,
} from "../../lib/vision/category/classification";
import { CAP_TAXONOMY } from "../../lib/vision/category/taxonomy";
async function main() {
  const directory = process.argv[2];
  if (!directory) throw Error("Pass the collected evidence directory.");
  const manifest = JSON.parse(
    await readFile(join(directory, "manifest.proposed.json"), "utf8"),
  );
  const excluded = new Map<number, string>();
  for (const id of [
    11, 15, 16, 18, 26, 42, 43, 44, 45, 49, 52, 57, 64, 65, 68, 69, 80, 81, 83,
    84,
  ])
    excluded.set(
      id,
      "AI admission review: group, unrelated scene or cap too small for this product benchmark",
    );
  for (const id of [17, 32, 50])
    excluded.set(
      id,
      "AI admission review: illustration/render rather than independently taken product photograph",
    );
  for (const id of [38, 40, 51, 55, 76, 89])
    excluded.set(
      id,
      "Additional source view of another admitted object; excluded as a separate product. No undocumented same-object merge.",
    );
  const audit = manifest.products.map((p: any) => ({
    sourceCandidateId: p.id,
    source: p.source_url,
    admitted: !excluded.has(Number(p.id.slice(1))),
    reason:
      excluded.get(Number(p.id.slice(1))) ??
      "Actual cap photograph; observed lighting, obstruction and ambiguity retained",
    reviewer: "AI development admission review, not a human attribute label",
  }));
  const products = manifest.products
    .filter((p: any) => !excluded.has(Number(p.id.slice(1))))
    .slice(0, 60);
  // These annotations support development diagnostics only. They are NOT independent ground truth.
  const viewIds: Record<string, number[]> = {
    side: [8, 23, 24, 46, 70, 77],
    top: [28],
    interior: [37],
    detail: [22, 29, 87],
  };
  const colours: Record<string, number[]> = {
    beige: [1, 22, 53, 60],
    navy: [2, 7, 25, 39, 74, 79, 87],
    grey: [3, 30, 31, 37],
    red: [4, 36, 78],
    black: [5, 8, 9, 13, 23, 27, 29, 35, 46, 47, 48, 58, 71, 77, 86],
    brown: [6],
    white: [10, 28, 61, 63, 67, 82, 85],
    purple: [12],
    blue: [14, 21, 54, 59, 66, 72, 75],
    olive: [19, 34],
    ivory: [20],
    teal: [24],
    green: [33, 62, 88],
    yellow: [41],
    multicolour: [70],
    pink: [73],
  };
  const views = Object.fromEntries(
    Object.entries(viewIds).flatMap(([v, ids]) =>
      ids.map((i) => ["P" + String(i).padStart(3, "0"), v]),
    ),
  );
  const colourMap = Object.fromEntries(
    Object.entries(colours).flatMap(([v, ids]) =>
      ids.map((i) => ["P" + String(i).padStart(3, "0"), v]),
    ),
  );
  const previous = await readFile(
    "/Users/maadhavangupta/Downloads/CS/threadflo/benchmarks/results/threadflo-cap-staging-e2e-20261211/frozen-public-gallery-plan.json",
    "utf8",
  );
  const oldSource = await readFile(
    "/private/tmp/threadflo-cap-classification-evidence-20261211/prior-development-attribution.txt",
    "utf8",
  ).catch(() => "");
  await mkdir(join(directory, "blind/images"), { recursive: true });
  let photoNumber = 0;
  for (const p of products) {
    const candidateNumber = Number(p.id.slice(1));
    p.split = [1, 21, 59].includes(candidateNumber)
      ? "calibration"
      : "evaluation";
    p.prior_development_example =
      p.unit === "Wikimedia Commons"
        ? oldSource.includes(
            decodeURIComponent(
              p.source_url.split("/File:")[1] || "",
            ).replaceAll("_", " "),
          ) || oldSource.includes(p.title)
        : previous.includes(p.title) || p.prior_development_example === true;
    p.development_labels = {
      authority:
        "AI development review; non-blind to source captions; not independent ground truth",
      first_photo_view: views[p.id] ?? "front",
      primary_colour: colourMap[p.id] ?? null,
    };
    if (p.reference_attributes["cap.decoration.technique"])
      p.reference_attributes["cap.decoration.technique"].value =
        p.reference_attributes["cap.decoration.technique"].value.map(
          (v: string) =>
            v === "flat_embroidery" ? "embroidery_unspecified" : v,
        );
    // Remove an earlier coarse parser's measurements-as-material artifact before inference.
    if (p.reference_attributes["cap.material.name"]) {
      const valid = p.reference_attributes["cap.material.name"].support.filter(
        (x: any) => /material|medium/i.test(x.label || ""),
      );
      if (!valid.length) delete p.reference_attributes["cap.material.name"];
      else
        p.reference_attributes["cap.material.name"] = {
          ...p.reference_attributes["cap.material.name"],
          value: valid.map((x: any) => x.content).join("; "),
          support: valid,
        };
    }
    for (const photo of p.photos) {
      const bytes = await readFile(join(directory, photo.file));
      if (createHash("sha256").update(bytes).digest("hex") !== photo.sha256)
        throw Error("source_hash_mismatch");
      const path =
        "blind/images/photo-" +
        String(++photoNumber).padStart(4, "0") +
        (photo.file.endsWith(".png") ? ".png" : ".jpg");
      await copyFile(join(directory, photo.file), join(directory, path));
      photo.blind_file = path;
    }
  }
  const requests: any[] = [];
  for (const p of [
    ...products.filter((p: any) => p.split === "calibration"),
    ...products.filter((p: any) => p.split !== "calibration"),
  ]) {
    const groups = [
      ...p.photos.map((photo: any, index: number) => ({
        mode: "single",
        index,
        photos: [photo],
      })),
      ...(p.photos.length > 1
        ? [{ mode: "multi", index: 0, photos: p.photos }]
        : []),
    ];
    for (const group of groups) {
      const questions = classificationQuestions(
        CAP_TAXONOMY,
        group.photos.length,
      );
      const groupId = p.id + "-" + group.mode + "-" + group.index;
      for (let start = 0; start < questions.length; start += 8) {
        requests.push({
          id: "B" + String(requests.length + 1).padStart(4, "0"),
          product: p.id,
          split: p.split,
          mode: group.mode,
          groupId,
          batch: start / 8,
          images: group.photos.map((photo: any) => ({
            file: photo.blind_file,
            sha256: photo.sha256,
          })),
          questions: questions.slice(start, start + 8),
        });
      }
    }
  }
  const protocol = {
    schema: "threadflo.classification-replay.v1",
    model: CLASSIFICATION_MODEL,
    taxonomy: CAP_TAXONOMY.id + "@" + CAP_TAXONOMY.version,
    taxonomySha256: classificationDigest(CAP_TAXONOMY),
    questionVersion: QUESTION_VERSION,
    preprocessing: CLASSIFICATION_PREPROCESS,
    maxQuestionsPerRequest: 8,
    highConfidenceDiagnosticThreshold: 0.8,
    confidenceChangesSelection: false,
    maxCombinedUsd: 5,
    runpodUsd: 0,
    wireRule:
      "Only ordered images, neutral photo references and the frozen questions/options. Product IDs, titles, source text, methods and labels are local bookkeeping, never provider inputs.",
  };
  const frozen = {
    ...manifest,
    products,
    frozen_at: new Date().toISOString(),
    status: "frozen_before_inference",
    admission: audit,
    requested_products: 50,
    admitted_products: products.length,
    photo_count: photoNumber,
    protocol,
    near_duplicate_policy:
      "Exact byte duplicates excluded by collector. Obvious source variants/illustrations/groups excluded in pre-inference AI admission. No claim of an independently audited complete near-duplicate search.",
  };
  await writeFile(
    join(directory, "manifest.frozen.json"),
    JSON.stringify(frozen, null, 2) + "\n",
    { flag: "wx" },
  );
  await writeFile(
    join(directory, "blind/requests.json"),
    JSON.stringify(requests, null, 2) + "\n",
    { flag: "wx" },
  );
  await writeFile(
    join(directory, "protocol.frozen.json"),
    JSON.stringify(protocol, null, 2) + "\n",
    { flag: "wx" },
  );
  await writeFile(
    join(directory, "freeze-receipt.json"),
    JSON.stringify(
      {
        manifestSha256: classificationDigest(frozen),
        requestsSha256: classificationDigest(requests),
        protocolSha256: classificationDigest(protocol),
        products: products.length,
        photos: photoNumber,
        requests: requests.length,
        calibrationProducts: products
          .filter((p: any) => p.split === "calibration")
          .map((p: any) => p.id),
        priorDevelopmentProducts: products.filter(
          (p: any) => p.prior_development_example,
        ).length,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    JSON.stringify({
      products: products.length,
      photos: photoNumber,
      requests: requests.length,
      calibrationRequests: requests.filter((r) => r.split === "calibration")
        .length,
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
