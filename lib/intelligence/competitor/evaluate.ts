/**
 * Evaluation harness (V4).
 *
 * Runs the pipeline on held-out anchors and records, per anchor, everything an
 * independent evaluator needs to judge the result without seeing the
 * pipeline's own verdicts:
 *
 * - the competitors it selected;
 * - the matches it rejected;
 * - a sample of same-category products it scored but did not select (the
 *   "pool"), so a recall can be estimated against what the evaluator says
 *   should have been chosen. This is pooled recall: products the pipeline never
 *   read cannot be counted.
 *
 * It also records extraction checks that need no judge: whether the product
 * JSON price agrees with the page's structured offer, data-quality flags, and
 * attribute confidence.
 */
import type { PoolEntry, StoreRegistry } from "./pipeline";
import { runPipeline } from "./pipeline";
import { normalizeCapture } from "./normalize";
import type { SourceEnv } from "./shopify-source";

export const EVAL_SCHEMA = "threadflo.competitor-eval/v4" as const;

export type EvalItem = {
  /** Stable id: host/products/handle. */
  id: string;
  store: string;
  title: string;
  price: number;
  url: string;
  /** What the pipeline did with it. Hidden from the evaluator's sheet. */
  pipeline: "selected" | "rejected" | "pool";
  role?: string;
  score?: number;
  reasons?: string[];
};

export type EvalRecord = {
  anchor: { id: string; store: string; title: string; price: number; url: string; category: string; audience: string; attributes: string[]; escalated: string[] };
  items: EvalItem[];
  extraction: { listing: string; price_json: number | null; price_offer: number | null; agree: boolean | null; flags: string[] }[];
  review_items: number;
  metrics: { seconds: number; requests: number; stores_read: number; products_scored: number; competitors: number };
  error?: string;
};

export type EvalRun = { schema: typeof EVAL_SCHEMA; pipeline_version: string; started_at: string; split: "calibration" | "evaluation"; records: EvalRecord[] };

const url = (id: string) => `https://${id}`;

export async function evaluateAnchor(env: SourceEnv, registry: StoreRegistry, anchor: { host: string; handle: string }, opts: { poolSample?: number } = {}): Promise<EvalRecord> {
  const id = `${anchor.host}/products/${anchor.handle}`;
  try {
    const r = await runPipeline({ anchor, registry, env, cataloguePages: 2 });
    const selectedIds = new Set(r.study.competitors.map((c) => c.candidate.listing_id));
    const items: EvalItem[] = [];
    for (const c of r.study.competitors) {
      const cap = r.captures[c.candidate.listing_id];
      items.push({ id: c.candidate.listing_id, store: c.candidate.label ?? c.candidate.listing_id.split("/")[0], title: cap?.shopify?.title ?? cap?.title ?? c.candidate.listing_id, price: c.candidate.descriptor.price, url: url(c.candidate.listing_id), pipeline: "selected", role: c.discovery?.role, score: c.discovery?.score, reasons: c.discovery?.reasons });
    }
    for (const c of r.study.rejected) {
      const cap = r.captures[c.candidate.listing_id];
      items.push({ id: c.candidate.listing_id, store: c.candidate.label ?? c.candidate.listing_id.split("/")[0], title: cap?.shopify?.title ?? cap?.title ?? c.candidate.listing_id, price: c.candidate.descriptor.price, url: url(c.candidate.listing_id), pipeline: "rejected", role: c.discovery?.role, score: c.discovery?.score, reasons: c.discovery?.misleading });
    }
    for (const m of r.spec.rejected_matches) {
      if (!m.url) continue;
      const rid = m.url.replace(/^https:\/\//, "");
      if (selectedIds.has(rid) || items.some((i) => i.id === rid)) continue;
      const p = r.pool.find((x) => `${x.host}/products/${x.handle}` === rid);
      items.push({ id: rid, store: p?.label ?? rid.split("/")[0], title: p?.title ?? m.label, price: p?.price ?? 0, url: m.url, pipeline: "rejected", reasons: [m.reason] });
    }
    // Pool sample: same-category products scored but neither selected nor listed as rejected, one per store first.
    const listed = new Set(items.map((i) => i.id));
    const rest = r.pool.filter((p: PoolEntry) => !listed.has(`${p.host}/products/${p.handle}`)).sort((a, b) => b.score - a.score);
    const byStore = new Map<string, PoolEntry>();
    for (const p of rest) if (!byStore.has(p.host)) byStore.set(p.host, p);
    const sample = [...byStore.values(), ...rest.filter((p) => byStore.get(p.host) !== p)].slice(0, opts.poolSample ?? 4);
    for (const p of sample) items.push({ id: `${p.host}/products/${p.handle}`, store: p.label, title: p.title, price: p.price, url: url(`${p.host}/products/${p.handle}`), pipeline: "pool", score: p.score, reasons: [...p.reasons, ...p.misleading] });

    const extraction = Object.entries(r.captures).map(([lid, cap]) => {
      const offer = cap.jsonld.flatMap((j) => j.offers).find((o) => o.price != null && o.price > 0)?.price ?? null;
      const pj = cap.shopify?.price ?? null;
      const variants = cap.shopify?.variants.map((v) => v.price) ?? [];
      const agree = offer == null || pj == null ? null : Math.abs(offer - pj) <= Math.max(1, pj * 0.01) || variants.some((v) => Math.abs(offer - v) <= Math.max(1, v * 0.01));
      return { listing: lid, price_json: pj, price_offer: offer, agree, flags: normalizeCapture(cap, { provider: "shopify-public" }).flags.map((f) => f.code) };
    });
    const anchorCap = r.captures[r.spec.anchor.listing_id]; // listing ids drop a leading www.
    return {
      anchor: {
        id,
        store: anchor.host,
        title: anchorCap?.shopify?.title ?? anchorCap?.title ?? id,
        price: r.anchor.descriptor.price,
        url: url(id),
        category: r.anchor.descriptor.category,
        audience: r.anchor.descriptor.audience,
        attributes: r.anchor.descriptor.attributes,
        escalated: r.anchor.review,
      },
      items,
      extraction,
      review_items: r.review.length,
      metrics: { seconds: r.metrics.seconds, requests: r.metrics.requests, stores_read: r.metrics.stores_read, products_scored: r.metrics.products_scored, competitors: r.metrics.competitors },
    };
  } catch (e) {
    return {
      anchor: { id, store: anchor.host, title: id, price: 0, url: url(id), category: "unknown", audience: "unknown", attributes: [], escalated: [] },
      items: [],
      extraction: [],
      review_items: 0,
      metrics: { seconds: 0, requests: 0, stores_read: 0, products_scored: 0, competitors: 0 },
      error: String((e as Error)?.message ?? e).slice(0, 200),
    };
  }
}

/** Blind sheet for an evaluator: no pipeline verdicts, items shuffled with a fixed seed. */
export function blindSheet(run: EvalRun, seed = 7) {
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  return run.records
    .filter((r) => !r.error)
    .map((r) => ({
      anchor: { id: r.anchor.id, title: r.anchor.title, price: r.anchor.price, store: r.anchor.store },
      candidates: r.items
        .map((i) => ({ id: i.id, title: i.title, price: i.price, store: i.store, k: rand() }))
        .sort((a, b) => a.k - b.k)
        .map(({ k: _k, ...c }) => c),
    }));
}

export type Label = { anchor: string; id: string; label: "yes" | "borderline" | "no"; reason?: string };

/**
 * Metrics against one evaluator's labels.
 * - precision: share of selected competitors labelled yes (strict) or yes/borderline (lenient);
 * - pooled recall: of all items the evaluator calls yes, the share the pipeline selected;
 * - false positives: selected items labelled no;
 * - rejection accuracy: rejected items labelled no.
 */
export function scoreRun(run: EvalRun, labels: Label[]) {
  const L = new Map(labels.map((l) => [`${l.anchor}|${l.id}`, l.label]));
  const tally = { selected: 0, sel_yes: 0, sel_border: 0, sel_no: 0, rejected: 0, rej_no: 0, rej_yes: 0, pool: 0, pool_yes: 0, all_yes: 0, unlabelled: 0 };
  const perCategory: Record<string, { selected: number; yes: number; border: number }> = {};
  const fps: { anchor: string; id: string; title: string }[] = [];
  for (const r of run.records) {
    if (r.error) continue;
    const pc = (perCategory[r.anchor.category] ??= { selected: 0, yes: 0, border: 0 });
    for (const i of r.items) {
      const l = L.get(`${r.anchor.id}|${i.id}`);
      if (!l) {
        tally.unlabelled++;
        continue;
      }
      if (l === "yes") tally.all_yes++;
      if (i.pipeline === "selected") {
        tally.selected++;
        pc.selected++;
        if (l === "yes") (tally.sel_yes++, pc.yes++);
        else if (l === "borderline") (tally.sel_border++, pc.border++);
        else (tally.sel_no++, fps.push({ anchor: r.anchor.id, id: i.id, title: i.title }));
      } else if (i.pipeline === "rejected") {
        tally.rejected++;
        if (l === "no") tally.rej_no++;
        if (l === "yes") tally.rej_yes++;
      } else {
        tally.pool++;
        if (l === "yes") tally.pool_yes++;
      }
    }
  }
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return {
    tally,
    precision_strict: pct(tally.sel_yes, tally.selected),
    precision_lenient: pct(tally.sel_yes + tally.sel_border, tally.selected),
    pooled_recall: pct(tally.sel_yes, tally.all_yes),
    rejection_accuracy: pct(tally.rej_no, tally.rejected),
    false_positives: fps,
    per_category: Object.fromEntries(Object.entries(perCategory).map(([c, v]) => [c, { ...v, precision_strict: pct(v.yes, v.selected), precision_lenient: pct(v.yes + v.border, v.selected) }])),
  };
}

/** Cohen's kappa between two evaluators on the items both labelled. */
export function agreement(a: Label[], b: Label[]) {
  const B = new Map(b.map((l) => [`${l.anchor}|${l.id}`, l.label]));
  const pairs = a.map((l) => [l.label, B.get(`${l.anchor}|${l.id}`)] as const).filter(([, y]) => y);
  const n = pairs.length;
  if (!n) return { n: 0, observed: null, kappa: null };
  const cats = ["yes", "borderline", "no"] as const;
  const po = pairs.filter(([x, y]) => x === y).length / n;
  const pe = cats.reduce((s, c) => s + (pairs.filter(([x]) => x === c).length / n) * (pairs.filter(([, y]) => y === c).length / n), 0);
  return { n, observed: Math.round(po * 1000) / 10, kappa: pe === 1 ? 1 : Math.round(((po - pe) / (1 - pe)) * 100) / 100 };
}
