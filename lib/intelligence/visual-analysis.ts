import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { visualAttributeIntelligence } from "./visual-attributes";
export function qualifiedVisualFacts(
  profile: ClothingProfile,
  asOf: string,
  allowProposals = false,
) {
  const projection = visualAttributeIntelligence(profile, asOf),
    groups = new Map<string, typeof projection.observations>();
  for (const r of projection.observations) {
    if (
      r.availability !== "value" ||
      r.reviewStatus === "rejected" ||
      (r.reviewStatus === "suggested" && !r.sourceCurrentlyActive)
    )
      continue;
    const key = JSON.stringify([r.target, r.attribute]);
    groups.set(key, [...(groups.get(key) || []), r]);
  }
  const facts = [];
  const missing = [];
  for (const rows of groups.values()) {
    const confirmed = rows.find((r) => r.reviewStatus === "human_confirmed");
    const proposals = rows.filter(
      (r) => r.reviewStatus === "suggested" && !r.conflictsWithConfirmed,
    );
    const unique = new Set(proposals.map((r) => JSON.stringify(r.value)));
    const selected =
      confirmed ??
      (allowProposals && unique.size === 1 ? proposals.at(-1) : null);
    if (!selected) {
      missing.push({
        attribute: rows[0].attribute,
        reason:
          unique.size > 1
            ? "conflicting_unreviewed_observations"
            : "no_reviewed_fact",
      });
      continue;
    }
    facts.push({
      attribute: selected.attribute,
      value: selected.value,
      observationId: selected.id,
      target: selected.target,
      authority: confirmed ? "staff_reviewed" : "unreviewed_visual_hypothesis",
      evidence: selected.sourceAssets,
      provenance: selected.provenance,
      recordedAt: selected.recordedAt,
    });
  }
  return {
    schema: "threadflo.qualified-visual-facts.v1",
    profileId: profile.profile_id,
    asOf,
    facts,
    missing,
    limitations: projection.limitations,
    sourceAvailabilityAsOf: projection.sourceAvailabilityAsOf,
  };
}
export type VisualCommerceRow = {
  id: string;
  productId: string;
  at: string;
  received: number;
  sold: number;
  returned: number;
  revenue: number;
  cogs: number;
};
export type VisualAnalysisProduct = {
  id: string;
  profile: ClothingProfile;
  cohort: "shop" | "competitor";
  embedding?: {
    vector: number[];
    model: string;
    checkpointSha256: string;
    preprocessing: string;
    sourceSha256: string;
  };
};
/** Shared Product & Stock / Advertising consumer. Pure read, exact product joins; no learning or commercial writes. */
export function analyzeVisualCommerce(input: {
  businessId: string;
  products: VisualAnalysisProduct[];
  rows: VisualCommerceRow[];
  asOf: string;
  allowProposals: boolean;
  synthetic: boolean;
}) {
  if (
    input.products.some(
      (p) =>
        p.profile.subject.organisation_id !== input.businessId ||
        p.profile.subject.item_id !== p.id,
    )
  )
    throw Error("visual_commerce_scope_mismatch");
  if (new Set(input.rows.map((r) => r.id)).size !== input.rows.length)
    throw Error("duplicate_commercial_row");
  if (!Number.isFinite(Date.parse(input.asOf))) throw Error("invalid_as_of");
  const profiles = new Map(
    input.products.map((p) => [
      p.id,
      qualifiedVisualFacts(p.profile, input.asOf, input.allowProposals),
    ]),
  );
  if (profiles.size !== input.products.length)
    throw Error("duplicate_product_scope");
  const ledger = input.rows.filter(
    (r) => Date.parse(r.at) <= Date.parse(input.asOf),
  );
  if (ledger.some((r) => !profiles.has(r.productId)))
    throw Error("commercial_row_missing_exact_product");
  function grouped(attribute: string) {
    const groups = new Map<
      string,
      {
        value: string;
        productIds: string[];
        received: number;
        sold: number;
        returned: number;
        netRevenue: number;
        cogs: number;
        rowIds: string[];
        facts: unknown[];
      }
    >();
    for (const p of input.products.filter((p) => p.cohort === "shop")) {
      const fact = profiles
        .get(p.id)!
        .facts.find((f) => f.attribute === attribute);
      if (!fact) continue;
      const values = Array.isArray(fact.value) ? fact.value : [fact.value];
      for (const v of values) {
        const value = String(v);
        let g = groups.get(value);
        if (!g) {
          g = {
            value,
            productIds: [],
            received: 0,
            sold: 0,
            returned: 0,
            netRevenue: 0,
            cogs: 0,
            rowIds: [],
            facts: [],
          };
          groups.set(value, g);
        }
        g.productIds.push(p.id);
        g.facts.push(fact);
        for (const r of ledger.filter((r) => r.productId === p.id)) {
          g.received += r.received;
          g.sold += r.sold;
          g.returned += r.returned;
          g.netRevenue += r.revenue;
          g.cogs += r.cogs;
          g.rowIds.push(r.id);
        }
      }
    }
    return {
      attribute,
      totalShopProducts: input.products.filter((p) => p.cohort === "shop")
        .length,
      coveredProducts: new Set(
        [...groups.values()].flatMap((g) => g.productIds),
      ).size,
      groups: [...groups.values()].map((g) => ({
        ...g,
        n: g.productIds.length,
        sellThrough: g.received ? (g.sold - g.returned) / g.received : null,
        returnRate: g.sold ? g.returned / g.sold : null,
        grossMargin: g.netRevenue - g.cogs,
        grossMarginRate: g.netRevenue
          ? (g.netRevenue - g.cogs) / g.netRevenue
          : null,
      })),
      uncertainty:
        "descriptive association; no causal claim; multi-label products may appear in more than one group",
    };
  }
  function trends(attribute: string) {
    const windows = new Map<string, VisualCommerceRow[]>();
    for (const r of ledger) {
      const month = r.at.slice(0, 7);
      windows.set(month, [...(windows.get(month) || []), r]);
    }
    return [...windows].map(([period, rows]) => ({
      period,
      attribute,
      groups: [
        ...new Set(
          input.products.flatMap((p) =>
            profiles
              .get(p.id)!
              .facts.filter((f) => f.attribute === attribute)
              .flatMap((f) => (Array.isArray(f.value) ? f.value : [f.value])),
          ),
        ),
      ].map((v) => ({
        value: v,
        units: rows
          .filter((r) => {
            const f = profiles
              .get(r.productId)
              ?.facts.find((f) => f.attribute === attribute);
            return Array.isArray(f?.value)
              ? f.value.includes(v)
              : f?.value === v;
          })
          .reduce((s, r) => s + r.sold - r.returned, 0),
      })),
      note: "retrospective grouping by observations available at asOf, not reconstructed historical catalogue state",
    }));
  }
  const embedded = input.products.filter((p) => p.embedding);
  function cosine(a: VisualAnalysisProduct, b: VisualAnalysisProduct) {
    const x = a.embedding!,
      y = b.embedding!;
    if (
      x.model !== y.model ||
      x.checkpointSha256 !== y.checkpointSha256 ||
      x.preprocessing !== y.preprocessing ||
      x.vector.length !== 384 ||
      y.vector.length !== 384
    )
      return null;
    let dot = 0,
      xx = 0,
      yy = 0;
    for (let i = 0; i < x.vector.length; i++) {
      dot += x.vector[i] * y.vector[i];
      xx += x.vector[i] ** 2;
      yy += y.vector[i] ** 2;
    }
    return xx && yy ? dot / Math.sqrt(xx * yy) : null;
  }
  const similarity = embedded.map((p) => ({
    productId: p.id,
    candidates: embedded
      .filter((q) => q.id !== p.id)
      .map((q) => ({
        productId: q.id,
        cosine: cosine(p, q),
        sourceSha256: q.embedding!.sourceSha256,
      }))
      .filter((q) => q.cosine !== null)
      .sort((a, b) => b.cosine! - a.cosine!)
      .slice(0, 3),
    interpretation:
      "appearance neighbours only; no design identity, variant identity or availability claim",
    provenance: p.embedding && {
      model: p.embedding.model,
      checkpoint: p.embedding.checkpointSha256,
      preprocessing: p.embedding.preprocessing,
      source: p.embedding.sourceSha256,
    },
  }));
  // Exploratory components in the actual DINO space, independent of predefined attribute labels.
  const pending = new Set(embedded.map((p) => p.id)),
    clusters = [];
  while (pending.size) {
    const first = [...pending][0],
      members = [first];
    pending.delete(first);
    for (let i = 0; i < members.length; i++) {
      const p = embedded.find((p) => p.id === members[i])!;
      for (const q of embedded) {
        if (pending.has(q.id) && (cosine(p, q) ?? -1) >= 0.65) {
          pending.delete(q.id);
          members.push(q.id);
        }
      }
    }
    clusters.push({
      id: "exploratory-" + (clusters.length + 1),
      members,
      n: members.length,
      rule: "connected DINO cosine>=0.65; fixed demo rule, not a learned taxonomy",
      meaning: "unlabelled visual neighbourhood; human interpretation required",
    });
  }
  const assortment = (cohort: string) =>
    input.products
      .filter((p) => p.cohort === cohort)
      .flatMap((p) =>
        profiles
          .get(p.id)!
          .facts.filter((f) => f.attribute === "cap.colour.primary")
          .map((f) => ({
            value: f.value,
            productId: p.id,
            authority: f.authority,
          })),
      );
  const shop = assortment("shop"),
    competitor = assortment("competitor");
  const gaps = competitor.filter(
    (c) =>
      !shop.some((s) => JSON.stringify(s.value) === JSON.stringify(c.value)),
  );
  const creatives = input.products
    .filter((p) => p.cohort === "shop")
    .map((p) => ({
      productId: p.id,
      facts: profiles
        .get(p.id)!
        .facts.filter((f) =>
          [
            "cap.colour.primary",
            "cap.decoration.type",
            "cap.aesthetic.styles",
          ].includes(f.attribute),
        ),
      proposalOnly: true,
      clearance:
        "public photo processing license does not establish advertising, trademark or model-release clearance",
    }));
  return {
    schema: "threadflo.visual-commerce-analysis.v1",
    synthetic: input.synthetic,
    asOf: input.asOf,
    policy: input.allowProposals
      ? "reviewed facts preferred; qualified visual hypotheses explicitly labelled"
      : "reviewed facts only",
    sample: {
      products: input.products.length,
      shop: input.products.filter((p) => p.cohort === "shop").length,
      ledgerRows: ledger.length,
      omittedFutureRows: input.rows.length - ledger.length,
    },
    salesByColour: grouped("cap.colour.primary"),
    returnsByStyle: grouped("cap.style"),
    returnsByConstruction: grouped("cap.crown.structure"),
    marginByTechnique: grouped("cap.decoration.technique"),
    demandByColour: trends("cap.colour.primary"),
    demandByAesthetic: trends("cap.aesthetic.styles"),
    similarity,
    creativeSelection: creatives,
    competitorComparison: {
      shop,
      competitor,
      gaps,
      interpretation:
        "coverage in supplied synthetic assortment only; no market-wide claim",
    },
    emergingClusters: clusters,
    missing: [...profiles].map(([id, p]) => ({
      productId: id,
      missing: p.missing,
    })),
    effects:
      "none; no catalogue, price, stock, campaign or verified fact mutation",
  };
}
