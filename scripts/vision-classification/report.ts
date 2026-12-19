import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { CAP_TAXONOMY } from "../../lib/vision/category/taxonomy";
import { appendClassification } from "../../lib/vision/category/classification-profile";
import type { ClothingProfile } from "../../lib/smart-capture/generated/clothing-profile";
import base from "../../lib/smart-capture/contracts/examples/basic.no-photos.json";
import { cosineSimilarity } from "../../lib/visual-decomposition/engine";

const h = (s: unknown) =>
  String(typeof s === "object" ? JSON.stringify(s) : (s ?? "Unknown")).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const table = (cols: string[], rows: unknown[][]) =>
  '<div class="scroll"><table><thead><tr>' +
  cols.map((c) => "<th>" + h(c) + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows
    .map(
      (r) => "<tr>" + r.map((c) => "<td>" + h(c) + "</td>").join("") + "</tr>",
    )
    .join("") +
  "</tbody></table></div>";
async function main() {
  const dir = process.argv[2];
  if (!dir) throw Error("Pass scored evidence directory");
  const load = async (f: string) =>
    JSON.parse(await readFile(join(dir, f), "utf8"));
  const manifest = await load("manifest.frozen.json"),
    summary = await load("summary.json"),
    groups = await load("group-results.json"),
    cpu = await load("cpu-results.json"),
    results = await load("request-results.json");
  const selected = (id: string) =>
    groups.find(
      (g: any) => g.product === id && g.mode === "single" && g.photoIndex === 0,
    );
  await mkdir(join(dir, "enriched-products"), { recursive: true });
  const exampleProfiles = [];
  for (const id of ["P002", "P005", "P007"]) {
    const product = manifest.products.find((p: any) => p.id === id);
    if (!product) continue;
    let profile = structuredClone(base) as unknown as ClothingProfile;
    profile.profile_id = "public-fixture-" + id;
    profile.subject = {
      ...profile.subject,
      organisation_id: "synthetic-demo-only",
      item_id: "synthetic-item-" + id,
      variant_id: "synthetic-variant-" + id,
    };
    profile.catalogue_kind = "cap";
    profile.components = [
      {
        component_id: "cap",
        role: "primary",
        category: "cap",
        label: "Cap",
        region_slots: [],
      },
    ];
    profile.assets = product.photos.map((p: any, i: number) => ({
      asset_id: p.sha256,
      asset_version: "1",
      kind: "image",
      origin: "store_upload",
      roles: [i === 0 ? "front" : "detail"],
      component_ids: ["cap"],
    }));
    profile.photo_selection = {
      active_ids: profile.assets.map((a) => a.asset_id),
      main_id: profile.assets[0].asset_id,
    };
    const gs = groups.filter(
      (g: any) =>
        g.product === id && (g.mode === "multi" || g.photoIndex === 0),
    );
    for (const [n, g] of gs.entries()) {
      const receipts = await Promise.all(
        g.rawFiles.map((f: string) => load(f)),
      );
      profile = appendClassification(profile, {
        runId: "public-evidence-" + g.id,
        model: "jev-1.14.0",
        at: receipts.at(-1).finishedAt,
        images: g.images.map((i: any) => ({
          assetId: i.sha256,
          sha256: i.sha256,
          viewVerified: false,
        })),
        attributes: g.attributes,
        receipts,
      });
    }
    const record = {
      notice:
        "Public-photo engineering example. Merchant/product/variant identities are synthetic; observations are live Jev outputs. No merchant row was created. No suggestion is human-confirmed.",
      profile,
      catalogueSource: product.source_url,
      catalogueInputFacts: product.reference_attributes,
    };
    await writeFile(
      join(dir, "enriched-products", id + ".json"),
      JSON.stringify(record, null, 2) + "\n",
    );
    exampleProfiles.push(record);
  }
  // Independent seeded business events, never observations of the pictured objects' actual sales.
  let seed = 20261211;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const events: any[] = [],
    products: any[] = [];
  for (const p of manifest.products) {
    const g = selected(p.id),
      attrs = Object.fromEntries(
        g.attributes
          .filter((a: any) => a.status === "proposed")
          .map((a: any) => [a.key, a.value]),
      );
    let stock = 8 + Math.floor(random() * 20),
      received = stock;
    const age = 25 + Math.floor(random() * 66),
      price = 600 + Math.floor(random() * 900),
      cost = price * (0.35 + random() * 0.2),
      intensity = random();
    for (let day = 90 - age; day < 90; day++) {
      const date = new Date(Date.UTC(2026, 8, 13 + day))
          .toISOString()
          .slice(0, 10),
        replenished = random() < 0.035 ? 5 + Math.floor(random() * 12) : 0;
      stock += replenished;
      received += replenished;
      const opening = stock,
        discount = random() < 0.25 ? 0.1 + Math.floor(random() * 3) * 0.05 : 0,
        impressions = Math.floor(random() * 2500 * intensity),
        sold = Math.min(stock, Math.floor(random() * (1 + impressions / 600))),
        returned = Math.min(sold, random() < 0.09 ? 1 : 0);
      stock -= sold;
      stock += returned;
      events.push({
        product: p.id,
        date,
        ageDays: day - (90 - age),
        opening,
        replenished,
        inStock: opening > 0,
        sold,
        returned,
        discount,
        impressions,
        revenue:
          sold * price * (1 - discount) - returned * price * (1 - discount),
        cogs: (sold - returned) * cost,
        closing: stock,
      });
    }
    products.push({
      id: p.id,
      ageDays: age,
      received,
      closing: stock,
      attrs,
      attributeAuthority:
        "unreviewed live AI suggestions; catalogue inputs separate",
      price,
      cost,
    });
  }
  const aggregate = (ps: any[]) => {
    const rows = events.filter((e) => ps.some((p) => p.id === e.product));
    const sum = (k: string) => rows.reduce((a, e) => a + e[k], 0),
      sold = sum("sold"),
      returned = sum("returned"),
      revenue = sum("revenue"),
      cogs = sum("cogs"),
      received = ps.reduce((a, p) => a + p.received, 0);
    return {
      products: ps.length,
      netUnits: sold - returned,
      received,
      sellThrough: received ? (sold - returned) / received : null,
      inStockDays: rows.filter((r) => r.inStock).length,
      observedProductDays: rows.length,
      unitsPerInStockDay: rows.filter((r) => r.inStock).length
        ? (sold - returned) / rows.filter((r) => r.inStock).length
        : null,
      averageAgeDays: ps.length
        ? ps.reduce((n, p) => n + p.ageDays, 0) / ps.length
        : null,
      discountWeightedByUnits: sold
        ? rows.reduce((a, r) => a + r.discount * r.sold, 0) / sold
        : null,
      adImpressions: sum("impressions"),
      returnRate: sold ? returned / sold : null,
      revenue,
      grossMargin: revenue - cogs,
      grossMarginRate: revenue ? (revenue - cogs) / revenue : null,
    };
  };
  const groupBy = (keys: string[]) => {
    const values = new Map<string, any[]>();
    for (const p of products) {
      const vals = keys.map((k) => p.attrs[k]);
      if (vals.some((v) => v === undefined)) continue;
      const label = vals
        .map((v) => (Array.isArray(v) ? v.join("+") : v))
        .join(" / ");
      values.set(label, [...(values.get(label) || []), p]);
    }
    return [...values].map(([value, ps]) => ({ value, ...aggregate(ps) }));
  };
  const style = groupBy(["cap.style"]),
    technique = groupBy(["cap.decoration.technique"]),
    density = groupBy(["cap.aesthetic.density"]),
    returns = groupBy(["cap.colour.primary", "cap.aesthetic.density"]);
  const slow = products.filter((p) => {
    const a = aggregate([p]);
    return a.sellThrough !== null && a.sellThrough < 0.3;
  });
  const periods = [
    ["early", "2026-10-01", "2026-10-31"],
    ["late", "2026-11-01", "2026-12-11"],
  ];
  const colours = groupBy(["cap.colour.primary"]).map((g) => ({
    colour: g.value,
    periods: periods.map(([period, start, end]) => {
      const ids = products
        .filter((p) => p.attrs["cap.colour.primary"] === g.value)
        .map((p) => p.id);
      const es = events.filter(
        (e) => ids.includes(e.product) && e.date >= start && e.date <= end,
      );
      return {
        period,
        netUnits: es.reduce((n, e) => n + e.sold - e.returned, 0),
        inStockDays: es.filter((e) => e.inStock).length,
        adImpressions: es.reduce((n, e) => n + e.impressions, 0),
        note: "Different calendar lengths and exposure: compare rates; no causal trend claim.",
      };
    }),
  }));
  const similarities = cpu
    .filter((c: any) => c.embedding?.vector)
    .map((c: any) => ({
      product: c.product,
      nearest: cpu
        .filter((d: any) => d.product !== c.product && d.embedding?.vector)
        .map((d: any) => ({
          product: d.product,
          cosine: cosineSimilarity(c.embedding.vector, d.embedding.vector),
        }))
        .sort((a: any, b: any) => b.cosine - a.cosine)
        .slice(0, 3),
    }));
  const competitor = [
    {
      id: "synthetic-competitor-1",
      attrs: {
        "cap.style": ["five_panel"],
        "cap.finish": ["reflective_effect"],
      },
    },
    {
      id: "synthetic-competitor-2",
      attrs: { "cap.decoration.technique": ["applique"] },
    },
  ];
  const gaps = competitor.flatMap((c) =>
    Object.entries(c.attrs).flatMap(([attribute, values]) =>
      (values as string[])
        .filter(
          (value) =>
            !products.some(
              (p) =>
                Array.isArray(p.attrs[attribute]) &&
                p.attrs[attribute].includes(value),
            ),
        )
        .map((value) => ({
          competitor: c.id,
          attribute,
          value,
          status:
            "not_observed_in_incomplete_AI_coverage; not a confirmed assortment gap",
        })),
    ),
  );
  const business = {
    schema: "threadflo.synthetic-visual-business-demo.v1",
    synthetic: true,
    seed: 20261211,
    warning:
      "Every sale, return, cost, stock position, ad exposure, competitor and commercial price is synthetic. No causal or actual market claim. AI suggestions are unreviewed and coverage is selective.",
    products,
    events,
    queryCoverage: Object.fromEntries(
      [
        ["style", ["cap.style"]],
        ["technique", ["cap.decoration.technique"]],
        ["density", ["cap.aesthetic.density"]],
        ["colour", ["cap.colour.primary"]],
        ["colourAndDensity", ["cap.colour.primary", "cap.aesthetic.density"]],
      ].map(([name, keys]) => {
        const included = products.filter((p) =>
          (keys as string[]).every((k) => p.attrs[k] !== undefined),
        ).length;
        return [
          name,
          {
            totalProducts: products.length,
            includedProducts: included,
            unknownOrUnsupportedProducts: products.length - included,
            humanConfirmedProducts: 0,
            authority: "unreviewed live AI suggestions",
          },
        ];
      }),
    ),
    queries: {
      styleSellThrough: style,
      techniqueGrossMargin: technique,
      minimalVersusDense: density,
      colourPeriods: colours,
      combinationReturns: returns,
      slowStock: {
        count: slow.length,
        attributes: slow.map((p) => ({
          product: p.id,
          attrs: p.attrs,
          ...aggregate([p]),
        })),
      },
      similarity: {
        model:
          "threadflo.explicit-visual-64; existing CPU descriptor, not DINO",
        rankings: similarities,
      },
      competitorGaps: gaps,
    },
    adjustment:
      "Each aggregate exposes age, availability, unit-weighted discount and ad impressions. No fitted causal adjustment; small groups and missing attributes preclude fair performance rankings. Zero-stock days are unobservable demand.",
    reviewEffort: {
      pendingFirstPhotoValues: summary.proposedEvaluationFirstPhoto,
      secondsPerValueScenario: [5, 15],
      estimatedMinutesScenario: [
        (summary.proposedEvaluationFirstPhoto * 5) / 60,
        (summary.proposedEvaluationFirstPhoto * 15) / 60,
      ],
      measured: false,
    },
  };
  await writeFile(
    join(dir, "synthetic-business-demo.json"),
    JSON.stringify(business, null, 2) + "\n",
  );
  const comparisonCsv = await readFile(
    join(dir, "label-comparisons.csv"),
    "utf8",
  );
  const productCards = manifest.products
    .map((p: any) => {
      const g = selected(p.id),
        multi = groups.find(
          (g: any) => g.product === p.id && g.mode === "multi",
        );
      const attrs = g.attributes;
      return `<article id="${h(p.id)}"><div class="heading"><h2>${h(p.id)} · ${h(p.title)}</h2><span>${h(p.split)}${p.prior_development_example ? " · prior development object" : ""}</span></div><div class="photos">${p.photos.map((photo: any) => `<figure><img loading="lazy" src="${h(photo.blind_file)}" alt="${h(p.id)} public cap view"><figcaption><a href="${h(photo.source_url)}">Original image</a> · <a href="${h(photo.license_url ?? "https://creativecommons.org/publicdomain/zero/1.0/")}">${h(photo.license)}</a><br>${h(photo.creator ?? photo.artist ?? photo.license_evidence?.Artist ?? (p.unit === "NMAAHC" ? "Smithsonian NMAAHC · see source record" : "Creator/credit in frozen manifest"))}</figcaption></figure>`).join("")}</div><p><a href="${h(p.source_url)}">Source record and attribution</a> · Human visual ground truth: none. First-photo view: ${h(g.views[0].view)} (AI, unverified).</p>${table(
        [
          "Attribute",
          "First photo: guarded proposal",
          "Status / reason",
          "Multi-view proposal",
          "Reference / authority",
        ],
        attrs.map((a: any) => [
          a.key,
          a.value,
          a.status + (a.reason ? " / " + a.reason : ""),
          multi
            ? (() => {
                const m = multi.attributes.find((x: any) => x.key === a.key);
                return m
                  ? m.status +
                      ": " +
                      (m.value === null ? "unknown" : JSON.stringify(m.value)) +
                      " / " +
                      (m.reason ?? "")
                  : "Unsupported";
              })()
            : "Not evaluated",
          p.reference_attributes[a.key]
            ? {
                value: p.reference_attributes[a.key].value,
                authority: p.reference_attributes[a.key].authority,
              }
            : a.key === "cap.colour.primary"
              ? p.development_labels
              : "No independent label",
        ]),
      )}<details><summary>Raw answers and visibility suppression (${g.guardedClaims.length})</summary><p>${g.rawFiles.map((f: string) => `<a href="${h(f)}">${h(f.split("/").at(-1))}</a>`).join(" · ")}</p><pre>${h({ rawAnswers: g.answers, withheld: g.guardedClaims })}</pre></details></article>`;
    })
    .join("");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Threadflo · cap visual enrichment evidence</title><style>body{font:15px/1.55 system-ui,sans-serif;background:#f5f4f1;color:#232934;margin:0}main{max-width:1250px;margin:auto;padding:32px}h1{font-size:36px;line-height:1.15}h2{font-size:21px}a{color:#34598d}article,section{background:white;padding:24px;margin:24px 0;border-radius:14px;border:1px solid #deded8}.notice{background:#fff4cf;padding:18px;border-radius:10px}.stats{display:flex;gap:30px;flex-wrap:wrap}.stats strong{display:block;font-size:26px}.photos{display:flex;gap:16px;flex-wrap:wrap}figure{margin:0;max-width:285px}img{width:270px;height:220px;object-fit:contain;background:#eee}figcaption{font-size:12px;max-height:100px;overflow:auto}table{border-collapse:collapse;width:100%;font-size:12px}td,th{padding:9px;text-align:left;border-bottom:1px solid #ddd;vertical-align:top;min-width:100px;max-width:260px;overflow-wrap:anywhere}th{background:#f0f1f4}.scroll{overflow:auto}pre{white-space:pre-wrap;font-size:11px;overflow-wrap:anywhere}.heading{display:flex;justify-content:space-between;gap:16px}nav{display:flex;gap:12px;flex-wrap:wrap}summary{cursor:pointer}code{overflow-wrap:anywhere}@media(max-width:600px){main{padding:14px}article,section{padding:15px}h1{font-size:28px}.heading{display:block}}</style><main><p>THREADFLO · ENGINEERING EVALUATION · 11 DECEMBER 2026</p><h1>Photos enrich products.<br>Identity stays with verified records.</h1><p class="notice">Public-photo pilot. No human attribute ground truth, no Palitu accuracy measurement and no automatic acceptance. Museum catalogue facts, Commons categories and non-blind AI development labels are reported separately. This is not the matching experiment.</p><div class="stats"><div><strong>60 / 74</strong>products / unique photos</div><div><strong>243 / 243</strong>live TypeSafe batches completed</div><div><strong>13 / 58</strong>Jev-tested attribute groups / taxonomy</div><div><strong>$${summary.estimatedJevUsd.toFixed(5)}</strong>estimated Jev; RunPod $0</div></div><section><h2>What the evidence supports</h2><p>First-photo headwear type agrees with 4/5 answered museum specifications and 45/46 answered Commons category labels (3 abstentions). First-photo colour agrees with 43/53 answered AI development labels (3 abstentions among 56 labelled). Those development colour labels are non-blind and are not independent ground truth. The unchanged CPU surface method agrees on 16/56 colour labels; largest-surface selection can include background.</p><p>Six evaluation objects have multiple views. Additional views add proposals, but do not establish accuracy gains: the two answered museum brim-shape comparisons choose short_bill against frozen curved/flat references. This question mixes bill length with curvature, so those mismatches do not prove incompatible physical construction; split these axes in the next taxonomy version. Coverage is not correctness. Exact panel count, closure and decoration technique remain mostly withheld. A confident museum headwear mismatch persists with more photos; inspect P005 below.</p><p>${summary.guardedRawClaims} raw claims were withheld by the view policy across all 81 photo groups. View classification itself comes from Jev; it is not an independent safeguard. Region-level decoration instances, OCR, modern fitted/five-panel coverage and human labels remain incomplete.</p><nav><a href="per-attribute.csv">All 58 attributes × four modes</a><a href="per-product.csv">Per-product CSV</a><a href="label-comparisons.csv">Every scored label comparison</a><a href="manifest.frozen.json">Frozen manifest and licences</a><a href="blind/requests.json">Frozen questions</a><a href="summary.json">Usage / latency</a><a href="synthetic-business-demo.json">Synthetic business demo</a></nav></section><section><h2>Latency, cost and review workload</h2>${table(
    ["Measure", "Observed / scenario"],
    [
      [
        "Input / output tokens",
        summary.inputTokens + " / " + summary.outputTokens,
      ],
      [
        "API batch latency median / p95",
        summary.batchLatencyMs.median +
          " / " +
          summary.batchLatencyMs.p95 +
          " ms",
      ],
      [
        "API latency sum (excluding preparation, disk and inter-call overhead)",
        summary.batchLatencyMs.sum + " ms",
      ],
      [
        "CPU surface extraction, 60 first photos",
        summary.cpuMs.toFixed(0) + " ms",
      ],
      [
        "Jev cost / unique image; / product",
        "$" +
          summary.costPerUniqueImageUsd.toFixed(6) +
          "; $" +
          summary.costPerProductUsd.toFixed(6),
      ],
      [
        "Review workload",
        summary.proposedEvaluationFirstPhoto +
          " proposed values; 26–79 minutes at 5–15 seconds/value (scenario, not measured)",
      ],
      [
        "Billing evidence",
        "Prepaid access verified privately. Dashboard statistics may be delayed; account-wide rounded billing is not settled per-run billing.",
      ],
    ],
  )}<p>No cloud compute was rented. No training. SAM/DINO retain their existing roles in the disabled-by-default worker integration; this benchmark did not rerun or score them.</p></section><section><h2>Business questions · synthetic demonstration only</h2><p>Seeded sales and inventory events use the actual unreviewed attribute suggestions. Prices, margins, returns, stock, discounts, age, exposure and competitor rows are invented for a reproducible demonstration. Missing attributes are excluded with coverage counts. No claim that a visual feature causes performance.</p>${table(
    ["Question", "Demonstration output / limitation"],
    [
      [
        "Style sell-through",
        style.length +
          " observed style groups; net units / receipts, in-stock days, age, discounts and impressions exposed",
      ],
      [
        "Artwork gross margin",
        technique.length +
          " technique groups; sparse unreviewed coverage precludes a commercial conclusion",
      ],
      [
        "Minimal versus dense",
        density.length +
          " density groups; descriptive aggregates, no matched causal comparison",
      ],
      [
        "Colour popularity",
        "Two windows with units, availability and exposure; normalize unequal windows before interpretation",
      ],
      [
        "Returns by combinations",
        returns.length +
          " observed colour/density combinations; small denominators retained",
      ],
      [
        "Slow stock",
        slow.length +
          " synthetic products below 30% sell-through; availability and age shown",
      ],
      [
        "Visual recommendation",
        "CPU explicit 64-dimensional descriptor; three nearest products each; not DINO or identity matching",
      ],
      [
        "Competitor gaps",
        "Synthetic competitor attributes absent from incomplete suggestions; not proven assortment gaps",
      ],
    ],
  )}<p><a href="synthetic-business-demo.json">All source events, denominator coverage and query outputs</a></p></section><section><h2>Application and design evidence</h2><p>Existing background queue and Passport review/correction are extended. Classification and comparison are opt-in, separate configurations. No production deployment or hosted data mutation. Public-image allowlisting and server-side credentials are required.</p><p><a href="https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3045-63">Four proposed Figma panels</a> · <a href="figma-proposed.png">Design preview</a> · <a href="app-cap-details-mobile.jpg">Implemented shared editor, mobile fixture</a> · <a href="app-cap-details-reloaded.jpg">Correction after reload</a> · proposals require design review, not approved workflow.</p></section><h2>Actual photos, extracted values and frozen reference answers</h2><p>Full product roster, including calibration and prior development examples, follows. Unreviewed suggestions remain suggestions.</p>${productCards}<section><h2>Reproduce without another paid call</h2><pre>node --import tsx scripts/vision-classification/score.ts EVIDENCE_DIRECTORY\nnode --import tsx scripts/vision-classification/report.ts EVIDENCE_DIRECTORY</pre><p>Replay reads exact receipts first. Use --complete only to resume missing live requests after verifying the budget. Never delete an intent to retry an ambiguous dispatch. The private key is server-side TYPESAFE_API_KEY or the private local key file; it is not bundled.</p><p>Recommended next milestone: human-label representative, authorized Palitu photos across views and decorations; verify per-attribute precision before expanding suggestions. Keep panel counts, technique, aesthetic interpretation and hidden surfaces experimental. No automatic commercial promotion.</p></section></main></html>`;
  await writeFile(join(dir, "report.html"), html);
  console.log(
    JSON.stringify({
      report: join(dir, "report.html"),
      examples: exampleProfiles.length,
      businessProducts: products.length,
      businessEvents: events.length,
    }),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
