/**
 * External evidence adapters. They read outputs of the existing pipelines and
 * never collect anything themselves:
 *
 * - competitor listings from competitor studies (`runStudy`, PR #109) and any
 *   later re-observations in the same shape (e.g. competitor V4 monitoring);
 * - district evidence and decisions from India geography V3 (PR #97).
 */
import type { StudyResult } from "@/lib/intelligence/competitor/study";
import type { CandidateRole } from "@/lib/intelligence/competitor/contracts";

export type CompetitorListing = {
  listing_id: string;
  label: string;
  url: string;
  study: string;
  /** Role relative to the study anchor; `anchor` is the study's own reference product. */
  role: CandidateRole | "anchor";
  captured_at: string | null;
  method: string;
  price: number | null;
  mrp: number | null;
  discount_pct: number | null;
  in_stock: { available: number; total: number } | null;
  photos: number | null;
  size_chart: string | null;
  returns: string | null;
  promotions: string[];
  flags: string[];
  capture_failure: string | null;
};

export function listingsFromStudy(study: string, r: StudyResult): CompetitorListing[] {
  const all = [{ l: r.anchor, role: "anchor" as const }, ...r.competitors.map((l) => ({ l, role: (l.discovery?.role ?? "adjacent") as CandidateRole }))];
  return all.map(({ l, role }) => {
    const o = l.observation;
    const f = o?.fields;
    return {
      listing_id: l.candidate.listing_id,
      label: l.candidate.label ?? o?.brand ?? l.candidate.listing_id.split("/")[0],
      url: o?.url ?? `https://${l.candidate.listing_id}`,
      study,
      role,
      captured_at: o?.captured_at ?? null,
      method: o ? `competitor study ${r.spec.id}: ${o.provider} capture, normalised by lib/intelligence/competitor/normalize.ts` : "not captured",
      price: f?.price.value ?? null,
      mrp: f?.mrp.value ?? null,
      discount_pct: f?.discount_pct.value ?? null,
      in_stock: f?.availability.value ? { available: f.availability.value.available, total: f.availability.value.total } : null,
      photos: f?.photos.value?.count ?? null,
      size_chart: f?.sizing.value?.size_chart ?? null,
      returns: f?.returns.value?.returns ?? null,
      promotions: f?.promotions.value ?? [],
      flags: o?.flags.map((x) => x.code) ?? [],
      capture_failure: o ? null : l.candidate.capture_failure ?? "listing found but not captured",
    };
  });
}

/** A later re-observation of a listing (e.g. a page re-read today). */
export type ReObservation = {
  listing_id: string;
  url: string;
  observed_at: string;
  method: string;
  price: number | null;
  mrp: number | null;
  discount_pct: number | null;
  in_stock: boolean | null;
  promotions: string[];
  returns_line: string | null;
  delivery_line: string | null;
  extraction: "verbatim" | "model_summary";
};

export function describeListing(l: CompetitorListing) {
  const bits = [
    l.price !== null ? `₹${l.price}` : "price not captured",
    l.mrp ? `MRP ₹${l.mrp}${l.discount_pct ? ` (${l.discount_pct}% off)` : ""}` : null,
    l.in_stock ? `${l.in_stock.available}/${l.in_stock.total} variants in stock` : null,
    l.promotions.length ? `promotions: ${l.promotions.map((p) => `"${p.slice(0, 70)}"`).join("; ")}` : null,
  ].filter(Boolean);
  return `${l.label} (${l.role.replace("_", " ")}): ${bits.join(", ")}`;
}
