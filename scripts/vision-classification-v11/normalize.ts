import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { interpretClassification11 } from "../../lib/vision/category/classification-v11";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
async function main() {
  const root = resolve(process.argv[2]),
    requests = JSON.parse(
      await readFile(join(root, "requests.frozen.json"), "utf8"),
    ),
    rows = JSON.parse(
      await readFile(join(root, "request-results.json"), "utf8"),
    );
  const index = new Map(rows.map((r: any) => [r.id, r]));
  const map = new Map<string, any>();
  for (const r of requests) {
    let g = map.get(r.group);
    if (!g) {
      g = {
        id: r.group,
        product: r.product,
        split: r.split,
        method: r.method,
        photoIndex: r.photoIndex,
        eligibleComparison: r.eligibleComparison,
        images: r.images.map((i: any) => i.sha256),
        questions: [],
        answers: {},
        receiptKeys: [],
        timings: [],
      };
      map.set(r.group, g);
    }
    g.questions.push(...r.questions);
    const row: any = index.get(r.id);
    if (!row) continue;
    const receipt = JSON.parse(
      await readFile(join(root, "receipts", row.key + ".json"), "utf8"),
    );
    g.receiptKeys.push(row.key);
    g.timings.push(row.timings);
    if (receipt.status === "completed")
      Object.assign(g.answers, receipt.answers);
  }
  const groups = [...map.values()];
  for (const g of groups)
    g.attributes = interpretClassification11(g.questions, g.answers);
  const products = JSON.parse(
    await readFile(join(root, "products.prepared.json"), "utf8"),
  );
  for (const p of products) {
    const sp = JSON.parse(
      await readFile(
        join(root, "specialists", p.photos[0].sha256 + ".json"),
        "utf8",
      ),
    );
    const a = groups.find(
        (g) => g.product === p.id && g.method === "A" && g.photoIndex === 0,
      ),
      b = groups.find((g) => g.product === p.id && g.method === "B"),
      c = groups.find((g) => g.product === p.id && g.method === "C");
    const d = {
      id: p.id + "-D",
      product: p.id,
      split: p.split,
      method: "D",
      photoIndex: 0,
      eligibleComparison: Boolean(c),
      images: [p.photos[0].sha256],
      attributes: CAP_TAXONOMY_11.attributes.map((attr) => {
        let value =
          sp.measurements[attr.id] ??
          (attr.id === "cap.decoration.visible_text" ? sp.ocr.text : null);
        return {
          key: attr.id,
          value,
          status: value !== null ? "proposed" : "unsupported",
          reason:
            value !== null
              ? "unverified_automatic_surface; photo measurement/OCR proposal"
              : "specialist_not_suitable_or_no_usable_region",
          sourceMethod: "D",
        };
      }),
    };
    groups.push(d);
    const e = {
      id: p.id + "-E",
      product: p.id,
      split: p.split,
      method: "E",
      photoIndex: 0,
      eligibleComparison: Boolean(c),
      images: [p.photos[0].sha256],
      attributes: CAP_TAXONOMY_11.attributes.map((attr) => {
        const measured = d.attributes.find((x) => x.key === attr.id);
        if (measured?.status === "proposed")
          return { ...measured, sourceMethod: "D", sourceImages: d.images };
        if (b) {
          const v = b.attributes.find((x: any) => x.key === attr.id);
          if (v) return { ...v, sourceMethod: "B", sourceImages: b.images };
        }
        const av = a?.attributes.find((x: any) => x.key === attr.id),
          cv = c?.attributes.find((x: any) => x.key === attr.id);
        if (
          av?.status === "proposed" &&
          cv?.status === "proposed" &&
          JSON.stringify(av.value) !== JSON.stringify(cv.value)
        )
          return {
            key: attr.id,
            status: "abstained",
            value: null,
            reason: "A_C_conflict",
            sourceMethod: "A+C",
            sourceImages: a.images,
          };
        if (av?.status === "proposed")
          return { ...av, sourceMethod: "A", sourceImages: a.images };
        if (cv?.status === "proposed")
          return { ...cv, sourceMethod: "C", sourceImages: c.images };
        return (
          av ?? {
            key: attr.id,
            value: null,
            status: "unsupported",
            reason:
              attr.knowledge_kind === "supplied"
                ? "requires_supplied_fact"
                : "no_supported_executor",
          }
        );
      }),
    };
    groups.push(e);
  }
  await writeFile(
    join(root, "groups.normalized.json"),
    JSON.stringify(groups, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      groups: groups.length,
      completedSlots: rows.filter((r: any) => r.status === "completed").length,
    }),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
