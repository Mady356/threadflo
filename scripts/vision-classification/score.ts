import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { verifyFrozenReplay } from "./verify";
import {
  CAP_TAXONOMY,
  type TaxonomyAttribute,
} from "../../lib/vision/category/taxonomy";
import {
  classificationDigest,
  interpretClassification,
  unsupportedClassificationFields,
  type ClassificationQuestion,
  type ClassificationAnswer,
} from "../../lib/vision/category/classification";
import type { ClassificationReceipt } from "../../lib/vision/category/classification-provider";
import { decomposeImage } from "../../lib/visual-decomposition/surface-engine";

const csv = (rows: Record<string, unknown>[]) => {
  const keys = [...new Set(rows.flatMap(Object.keys))];
  const quote = (value: unknown) =>
    '"' + String(value ?? "").replaceAll('"', '""') + '"';
  return (
    keys.map(quote).join(",") +
    "\n" +
    rows
      .map((r) =>
        keys
          .map((k) =>
            quote(
              r[k] === null || r[k] === undefined
                ? ""
                : typeof r[k] === "object"
                  ? JSON.stringify(r[k])
                  : String(r[k]),
            ),
          )
          .join(","),
      )
      .join("\n") +
    "\n"
  );
};
const mean = (v: number[]) =>
  v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
const quantile = (v: number[], p: number) =>
  v.length
    ? [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) * p)]
    : null;
async function main() {
  const dir = process.argv[2];
  if (!dir) throw Error("Pass frozen evidence directory");
  await verifyFrozenReplay(dir);
  const load = async (f: string) =>
    JSON.parse(await readFile(join(dir, f), "utf8"));
  const manifest = await load("manifest.frozen.json"),
    freeze = await load("freeze-receipt.json"),
    requests = await load("blind/requests.json"),
    results = await load("request-results.json");
  if (
    classificationDigest(manifest) !== freeze.manifestSha256 ||
    classificationDigest(requests) !== freeze.requestsSha256 ||
    classificationDigest(CAP_TAXONOMY) !== manifest.protocol.taxonomySha256
  )
    throw Error("freeze_changed");
  const receipts = new Map<string, ClassificationReceipt>();
  for (const r of results) receipts.set(r.id, await load(r.rawFile));
  const grouped = new Map<string, any[]>();
  for (const r of requests)
    grouped.set(r.groupId, [...(grouped.get(r.groupId) || []), r]);
  const groups = [...grouped].map(([id, rs]) => {
    const answers: Record<string, ClassificationAnswer> = {};
    for (const r of rs)
      Object.assign(answers, receipts.get(r.id)?.answers || {});
    const qs: ClassificationQuestion[] = rs.flatMap((r) => r.questions),
      failed = rs.some((r) => receipts.get(r.id)?.status !== "completed");
    const views = rs[0].images.map((i: any, n: number) => ({
      view:
        answers[qs.find((q) => q.attribute === "photo.view." + n)!.id]
          ?.choice ?? "unknown",
      sha256: i.sha256,
      viewVerified: false,
      usable: true,
    }));
    const attributes = interpretClassification(qs, answers, views, failed);
    const rawPositiveClaims = qs.filter(
      (q) =>
        !q.attribute.startsWith("photo.") &&
        answers[q.id] &&
        (q.option
          ? answers[q.id].choice === "yes"
          : !["insufficient_evidence", "not_applicable"].includes(
              answers[q.id].choice,
            )),
    );
    const guardedClaims = rawPositiveClaims.filter(
      (q) =>
        attributes.find((a) => a.key === q.attribute)?.reason ===
        "insufficient_image_evidence",
    );
    return {
      id,
      product: rs[0].product,
      split: rs[0].split,
      mode: rs[0].mode,
      photoIndex: Number(id.split("-").at(-1)),
      images: rs[0].images,
      views,
      questions: qs,
      answers,
      attributes,
      failed,
      requestIds: rs.map((r) => r.id),
      rawFiles: rs.map((r) => results.find((x: any) => x.id === r.id)?.rawFile),
      guardedClaims: guardedClaims.map((q) => ({
        question: q.id,
        attribute: q.attribute,
        raw: answers[q.id],
      })),
    };
  });
  // Existing category-independent CPU surfaces, unchanged. Largest candidate is a benchmark selection rule,
  // not a verified cap segmentation. Background/skin may win; retain those errors.
  await mkdir(join(dir, "cpu"), { recursive: true });
  const cpu: any[] = [];
  for (const p of manifest.products) {
    const photo = p.photos[0],
      file = join(dir, "cpu", photo.sha256 + ".json");
    let row;
    try {
      row = JSON.parse(await readFile(file, "utf8"));
    } catch {
      const start = performance.now();
      const d = await decomposeImage(await readFile(join(dir, photo.file)), {
        name: "Public product photograph",
        mime: photo.file.endsWith(".png") ? "image/png" : "image/jpeg",
      });
      const s = [...(d.surfaceAnalysis?.surfaces || [])].sort(
        (a, b) => b.coverage - a.coverage,
      )[0];
      const raw = s?.observedPhotoColor.dominantVisualFamily;
      row = {
        product: p.id,
        sha256: photo.sha256,
        pipeline: d.pipelineRun.version,
        elapsedMs: performance.now() - start,
        primaryColour: raw === "silver_tone" ? "grey" : (raw ?? null),
        selection:
          "largest unverified surface by coverage; silver_tone mapped to grey before comparison",
        surfaces: d.surfaceAnalysis?.surfaces.map((s) => ({
          id: s.id,
          coverage: s.coverage,
          colour: s.observedPhotoColor,
          quality: s.quality,
        })),
        embedding: d.embeddings.find(
          (e) => e.subjectType === "image" && e.level === "whole",
        ),
        limitations: d.surfaceAnalysis?.limitations,
      };
      await writeFile(file, JSON.stringify(row, null, 2) + "\n");
    }
    cpu.push(row);
  }
  const comparisons: any[] = [];
  function compare(
    p: any,
    g: any,
    key: string,
    expected: any,
    authority: string,
  ) {
    const a = g.attributes.find((a: any) => a.key === key);
    const supported = a?.status === "proposed";
    let correct: boolean | null = null,
      rule = "exact value";
    if (supported) {
      if (
        key === "cap.decoration.technique" &&
        expected.includes("embroidery_unspecified")
      ) {
        correct = a.value.some((v: string) =>
          ["flat_embroidery", "raised_embroidery"].includes(v),
        );
        rule = "coarse embroidery presence only; no subtype ground truth";
      } else
        correct = Array.isArray(expected)
          ? expected.every((v: string) => a.value.includes(v))
          : a.value === expected;
    }
    comparisons.push({
      product: p.id,
      group: g.id,
      mode: g.mode,
      attribute: key,
      expected,
      predicted: a?.value ?? null,
      status: a?.status ?? "unsupported",
      correct,
      confidence: a?.confidence ?? null,
      incorrectConfident: correct === false && a.confidence >= 0.8,
      authority,
      comparisonRule: rule,
      priorDevelopment: p.prior_development_example,
    });
  }
  for (const p of manifest.products.filter(
    (p: any) => p.split === "evaluation",
  ))
    for (const g of groups.filter(
      (g) => g.product === p.id && (g.mode === "multi" || g.photoIndex === 0),
    )) {
      for (const [key, ref] of Object.entries(p.reference_attributes) as [
        string,
        any,
      ][]) {
        if (key !== "cap.material.name")
          compare(p, g, key, ref.value, ref.authority);
      }
      if (p.development_labels.primary_colour)
        compare(
          p,
          g,
          "cap.colour.primary",
          p.development_labels.primary_colour,
          "AI_development_label_non_blind",
        );
    }
  // Preserve less-specific catalogue wording without inventing a more-specific enum value.
  const mappable = (a: TaxonomyAttribute, ref: any) =>
    Boolean(ref) &&
    (Array.isArray(a.permitted_values)
      ? a.selection === "multiple"
        ? Array.isArray(ref.value) &&
          ref.value.every((v: string) =>
            (a.permitted_values as string[]).includes(v),
          )
        : typeof ref.value === "string" &&
          a.permitted_values.includes(ref.value)
      : true);
  const metrics: any[] = [];
  for (const mode of [
    "deterministic",
    "single",
    "multi",
    "visual_plus_catalogue",
  ])
    for (const a of CAP_TAXONOMY.attributes) {
      const ps = manifest.products.filter(
        (p: any) =>
          p.split === "evaluation" && (mode !== "multi" || p.photos.length > 1),
      );
      const gs = ps.map((p: any) =>
        groups.find(
          (g) =>
            g.product === p.id &&
            g.mode === (mode === "multi" ? "multi" : "single") &&
            g.photoIndex === 0,
        ),
      );
      const tested =
        mode === "deterministic"
          ? a.id === "cap.colour.primary"
          : gs.some((g: any) => g?.attributes.some((x: any) => x.key === a.id));
      const supplied =
        mode === "visual_plus_catalogue"
          ? ps.filter((p: any) => mappable(a, p.reference_attributes[a.id]))
              .length
          : 0;
      const proposed =
        mode === "deterministic"
          ? a.id === "cap.colour.primary"
            ? ps.filter(
                (p: any) => cpu.find((c) => c.product === p.id)?.primaryColour,
              ).length
            : 0
          : gs.filter(
              (g: any) =>
                g?.attributes.find((x: any) => x.key === a.id)?.status ===
                "proposed",
            ).length;
      const refs =
        mode === "deterministic"
          ? ps
              .filter(
                (p: any) =>
                  a.id === "cap.colour.primary" &&
                  p.development_labels.primary_colour,
              )
              .map((p: any) => ({
                authority: "AI_development_label_non_blind",
                correct:
                  cpu.find((c) => c.product === p.id)?.primaryColour ===
                  p.development_labels.primary_colour,
                status: cpu.find((c) => c.product === p.id)?.primaryColour
                  ? "proposed"
                  : "abstained",
                incorrectConfident: false,
              }))
          : mode === "visual_plus_catalogue"
            ? []
            : comparisons.filter(
                (c) => c.mode === mode && c.attribute === a.id,
              );
      const covered =
        mode === "visual_plus_catalogue"
          ? ps.filter(
              (p: any, i: number) =>
                mappable(a, p.reference_attributes[a.id]) ||
                gs[i]?.attributes.find((x: any) => x.key === a.id)?.status ===
                  "proposed",
            ).length
          : proposed;
      const strata = [...new Set(refs.map((r: any) => r.authority))];
      if (!strata.length) strata.push("none");
      for (const authority of strata) {
        const rr = refs.filter((r: any) => r.authority === authority),
          answered = rr.filter((r: any) => r.correct !== null);
        metrics.push({
          mode,
          attribute: a.id,
          name: a.name,
          productDenominator: ps.length,
          tested,
          proposed: covered,
          abstainedOrUnsupported: ps.length - covered,
          referenceAuthority: authority,
          labelled: rr.length,
          answeredLabelled: answered.length,
          correct: answered.filter((r: any) => r.correct).length,
          accuracyAmongAnswered: answered.length
            ? answered.filter((r: any) => r.correct).length / answered.length
            : null,
          incorrectConfident: rr.filter((r: any) => r.incorrectConfident)
            .length,
          suppliedCoverage: supplied,
          coverageRate: ps.length ? covered / ps.length : null,
          abstentionOrUnsupportedRate: ps.length
            ? 1 - covered / ps.length
            : null,
          precision:
            a.selection === "single" && answered.length
              ? answered.filter((r: any) => r.correct).length / answered.length
              : null,
          recall:
            a.selection === "single" && rr.length
              ? answered.filter((r: any) => r.correct).length / rr.length
              : null,
          precisionRecallNote:
            a.selection === "single" && rr.length
              ? "Closed-set micro average on this labelled subset; abstentions count as missed labels. This measures source concordance / AI-label agreement, not independently verified accuracy."
              : "Not identifiable without complete positive and negative labels.",
          metricNote:
            mode === "visual_plus_catalogue"
              ? "Catalogue facts supplied as inputs; copied values excluded from predictive accuracy."
              : a.selection === "multiple"
                ? "Positive-only/incomplete labels: precision and recall not identifiable."
                : rr.length
                  ? "Catalogue concordance or AI-label agreement, not human merchant accuracy."
                  : "No independent reference labels: accuracy not measured.",
        });
      }
    }
  const productRows = manifest.products.map((p: any) => {
    const s = groups.find(
        (g) => g.product === p.id && g.mode === "single" && g.photoIndex === 0,
      )!,
      m = groups.find((g) => g.product === p.id && g.mode === "multi");
    return {
      product: p.id,
      title: p.title,
      source: p.source_url,
      split: p.split,
      priorDevelopment: p.prior_development_example,
      photos: p.photos.length,
      cpuColour: cpu.find((c) => c.product === p.id)?.primaryColour,
      singleProposals: s.attributes.filter((a: any) => a.status === "proposed")
        .length,
      multiProposals:
        m?.attributes.filter((a: any) => a.status === "proposed").length ??
        null,
      singleAttributes: Object.fromEntries(
        s.attributes.map((a: any) => [
          a.key,
          { value: a.value, status: a.status, reason: a.reason },
        ]),
      ),
      multiAttributes: m
        ? Object.fromEntries(
            m.attributes.map((a: any) => [
              a.key,
              { value: a.value, status: a.status, reason: a.reason },
            ]),
          )
        : null,
      combinedAttributes: Object.fromEntries(
        CAP_TAXONOMY.attributes.map((a) => {
          const ref = p.reference_attributes[a.id],
            v = s.attributes.find((v: any) => v.key === a.id);
          return [
            a.id,
            mappable(a, ref)
              ? {
                  value: ref.value,
                  authority: ref.authority,
                  source: p.source_url,
                  predictiveMetricEligible: false,
                }
              : ref
                ? {
                    value: v?.status === "proposed" ? v.value : null,
                    status: "source_fact_not_mappable",
                    sourceFact: ref,
                    source: p.source_url,
                    predictiveMetricEligible: false,
                  }
                : v
                  ? {
                      value: v.value,
                      status: v.status,
                      authority: "unreviewed_visual_suggestion",
                    }
                  : { value: null, status: "unsupported" },
          ];
        }),
      ),
      catalogue: p.reference_attributes,
      developmentLabels: p.development_labels,
    };
  });
  const paired = manifest.products
    .filter((p: any) => p.split === "evaluation" && p.photos.length > 1)
    .map((p: any) => {
      const s = groups.find(
          (g) =>
            g.product === p.id && g.mode === "single" && g.photoIndex === 0,
        )!,
        m = groups.find((g) => g.product === p.id && g.mode === "multi")!;
      return {
        product: p.id,
        singleProposals: s.attributes.filter((a) => a.status === "proposed")
          .length,
        multiProposals: m.attributes.filter((a) => a.status === "proposed")
          .length,
        newlyProposed: m.attributes
          .filter(
            (a) =>
              a.status === "proposed" &&
              s.attributes.find((b) => b.key === a.key)?.status !== "proposed",
          )
          .map((a) => a.key),
        changedValues: m.attributes
          .filter(
            (a) =>
              a.status === "proposed" &&
              s.attributes.find((b) => b.key === a.key)?.status ===
                "proposed" &&
              JSON.stringify(a.value) !==
                JSON.stringify(
                  s.attributes.find((b) => b.key === a.key)?.value,
                ),
          )
          .map((a) => a.key),
      };
    });
  const rr = [...receipts.values()],
    elapsed = rr.map(
      (r) => Date.parse(r.finishedAt!) - Date.parse(r.startedAt),
    );
  const totalUsd = rr.reduce((a, r) => a + (r.costUsd || 0), 0);
  const evaluationGroups = groups.filter(
    (g) =>
      g.split === "evaluation" && g.mode === "single" && g.photoIndex === 0,
  );
  const summary = {
    products: manifest.products.length,
    photos: manifest.photo_count,
    evaluationProducts: evaluationGroups.length,
    calibrationProducts: manifest.products.filter(
      (p: any) => p.split === "calibration",
    ).length,
    multiEvaluationProducts: paired.length,
    requests: requests.length,
    completed: rr.filter((r) => r.status === "completed").length,
    errors: rr.filter((r) => r.status !== "completed").length,
    inputTokens: rr.reduce((a, r) => a + (r.inputTokens || 0), 0),
    outputTokens: rr.reduce((a, r) => a + (r.outputTokens || 0), 0),
    estimatedJevUsd: totalUsd,
    runpodUsd: 0,
    costPerUniqueImageUsd: totalUsd / manifest.photo_count,
    costPerProductUsd: totalUsd / manifest.products.length,
    batchLatencyMs: {
      mean: mean(elapsed),
      median: quantile(elapsed, 0.5),
      p95: quantile(elapsed, 0.95),
      sum: elapsed.reduce((a, b) => a + b, 0),
    },
    cpuMs: cpu.reduce((a, c) => a + c.elapsedMs, 0),
    guardedRawClaims: groups.reduce((a, g) => a + g.guardedClaims.length, 0),
    guardedGroups: groups.filter((g) => g.guardedClaims.length).length,
    proposedEvaluationFirstPhoto: evaluationGroups.reduce(
      (n, g) => n + g.attributes.filter((a) => a.status === "proposed").length,
      0,
    ),
    abstainedEvaluationFirstPhoto: evaluationGroups.reduce(
      (n, g) => n + g.attributes.filter((a) => a.status === "abstained").length,
      0,
    ),
    evaluatedAttributeGroups: evaluationGroups[0]?.attributes.length ?? 0,
    taxonomyAttributes: CAP_TAXONOMY.attributes.length,
    humanGroundTruthLabels: 0,
    paired,
    limitations: [
      "No human attribute ground truth; source categories/captions may be noisy.",
      "Only 13/58 taxonomy attribute groups tested with Jev; no evidence supports automatic acceptance.",
      "View labels are inferred by the same model, not independently verified visibility. Guard suppression is a policy diagnostic, not measured hallucination rate.",
      "Multiview evaluation covers six museum objects, not a randomized modern catalogue.",
      "No calibrated confidence, physical colour, exact fit, composition or authenticity inference.",
      "CPU largest surface may be background; SAM/DINO retained in worker but not rerun or evaluated by this classification benchmark.",
      "No merchant photos or merchant matching accuracy.",
      "No precision/recall without exhaustive positive and negative attribute labels.",
    ],
  };
  await writeFile(
    join(dir, "group-results.json"),
    JSON.stringify(groups, null, 2) + "\n",
  );
  await writeFile(
    join(dir, "cpu-results.json"),
    JSON.stringify(cpu, null, 2) + "\n",
  );
  await writeFile(join(dir, "per-product.csv"), csv(productRows));
  await writeFile(join(dir, "per-attribute.csv"), csv(metrics));
  await writeFile(join(dir, "label-comparisons.csv"), csv(comparisons));
  await writeFile(
    join(dir, "attribute-observations.jsonl"),
    groups
      .flatMap((g) =>
        g.attributes.map((a) =>
          JSON.stringify({
            group: g.id,
            product: g.product,
            mode: g.mode,
            ...a,
          }),
        ),
      )
      .join("\n") + "\n",
  );
  await writeFile(
    join(dir, "unsupported-fields.json"),
    JSON.stringify(unsupportedClassificationFields(), null, 2) + "\n",
  );
  await writeFile(
    join(dir, "summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
  );
  console.log(JSON.stringify(summary, null, 2));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
