/**
 * Compare two observations of the same listing taken at different times.
 *
 * Only observed values are compared. A field that was observed once and
 * unknown the other time is reported as "coverage changed", never as a
 * business change: a page that failed to load did not drop its price.
 */
import type { ListingObservation } from "./contracts";

export type ChangeKind = "price" | "mrp" | "discount" | "availability" | "variants" | "photos" | "returns" | "delivery" | "rating" | "promotions" | "coverage";

export type ListingChange = { kind: ChangeKind; before: string; after: string; summary: string };

export type ListingDiff = {
  listing_id: string;
  before_at: string;
  after_at: string;
  hours_apart: number;
  changes: ListingChange[];
};

const DATED = /today|tomorrow|\b\d{1,2}\s*(-|–|to)?\s*\d{0,2}\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;
const known = (f: { status: string }) => f.status !== "unknown";
const j = (v: unknown) => (v == null ? "—" : typeof v === "string" ? v : JSON.stringify(v));

export function diffObservations(before: ListingObservation, after: ListingObservation): ListingDiff {
  if (before.listing_id !== after.listing_id) throw new Error(`Different listings: ${before.listing_id} vs ${after.listing_id}`);
  const changes: ListingChange[] = [];
  const push = (kind: ChangeKind, b: unknown, a: unknown, summary: string) => changes.push({ kind, before: j(b), after: j(a), summary });
  const bf = before.fields;
  const af = after.fields;

  for (const key of Object.keys(bf) as (keyof typeof bf)[]) {
    if (known(bf[key]) !== known(af[key])) push("coverage", bf[key].status, af[key].status, `${key}: ${bf[key].status} → ${af[key].status} (collection changed, not necessarily the listing).`);
  }

  if (known(bf.price) && known(af.price) && bf.price.value !== af.price.value) {
    const d = (af.price.value ?? 0) - (bf.price.value ?? 0);
    push("price", bf.price.value, af.price.value, `Price ${d > 0 ? "rose" : "fell"} ₹${bf.price.value} → ₹${af.price.value} (${d > 0 ? "+" : ""}${Math.round((d / (bf.price.value || 1)) * 100)}%).`);
  }
  if (bf.mrp.value !== af.mrp.value && known(bf.mrp) && known(af.mrp)) push("mrp", bf.mrp.value, af.mrp.value, `Compare-at price ${bf.mrp.value ?? "none"} → ${af.mrp.value ?? "none"}.`);
  if (known(bf.discount_pct) && known(af.discount_pct) && bf.discount_pct.value !== af.discount_pct.value)
    push("discount", bf.discount_pct.value, af.discount_pct.value, `Discount ${bf.discount_pct.value ?? 0}% → ${af.discount_pct.value ?? 0}%.`);

  const ba = bf.availability.value;
  const aa = af.availability.value;
  if (ba && aa && known(bf.availability) && known(af.availability)) {
    const gone = ba.labels_available.filter((l) => !aa.labels_available.includes(l));
    const back = aa.labels_available.filter((l) => !ba.labels_available.includes(l));
    if (ba.available !== aa.available || gone.length || back.length)
      push(
        "availability",
        `${ba.available}/${ba.total}`,
        `${aa.available}/${aa.total}`,
        `Available variants ${ba.available}/${ba.total} → ${aa.available}/${aa.total}${gone.length ? `; sold out: ${gone.join(", ")}` : ""}${back.length ? `; back: ${back.join(", ")}` : ""}.`,
      );
    if (ba.total !== aa.total) push("variants", ba.total, aa.total, `Variant count ${ba.total} → ${aa.total}.`);
  }

  if (bf.photos.value && af.photos.value && bf.photos.value.count !== af.photos.value.count) push("photos", bf.photos.value.count, af.photos.value.count, `Photo count ${bf.photos.value.count} → ${af.photos.value.count}.`);

  const rt = (f: typeof bf.returns) => (f.value ? `${f.value.returns}${f.value.days ? ` ${f.value.days}d` : ""} / exchange ${f.value.exchange}` : f.status);
  if (known(bf.returns) && known(af.returns) && rt(bf.returns) !== rt(af.returns)) push("returns", rt(bf.returns), rt(af.returns), `Returns ${rt(bf.returns)} → ${rt(af.returns)}.`);

  const dl = (f: typeof bf.delivery) => (f.value ? [f.value.promise, f.value.free_above != null ? `free above ₹${f.value.free_above}` : null, f.value.cod !== "unknown" ? `COD ${f.value.cod}` : null].filter(Boolean).join("; ") : f.status);
  if (known(bf.delivery) && known(af.delivery) && dl(bf.delivery) !== dl(af.delivery)) {
    // A dated estimate ("between 14 - 15 Dec", "by tomorrow") depends on the PIN and session; a generic promise does not.
    const dated = (f: typeof bf.delivery) => DATED.test(f.value?.promise ?? "");
    const caveat = dated(bf.delivery) !== dated(af.delivery) ? " One capture shows a dated estimate and the other a generic promise: likely PIN or session state, not a policy change." : "";
    push("delivery", dl(bf.delivery), dl(af.delivery), `Delivery shown changed from "${dl(bf.delivery)}" to "${dl(af.delivery)}".${caveat}`);
  }

  const rc = (f: typeof bf.rating) => f.value?.count ?? null;
  if (known(bf.rating) && known(af.rating) && rc(bf.rating) !== rc(af.rating)) push("rating", rc(bf.rating), rc(af.rating), `Review count ${rc(bf.rating)} → ${rc(af.rating)}.`);

  const pr = (f: typeof bf.promotions) => (f.value ?? []).slice().sort().join(" | ");
  if (pr(bf.promotions) !== pr(af.promotions) && known(bf.promotions) && known(af.promotions)) push("promotions", pr(bf.promotions) || "none", pr(af.promotions) || "none", `Promotions changed: ${(af.promotions.value ?? []).filter((x) => !(bf.promotions.value ?? []).includes(x)).map((x) => `added "${x.slice(0, 80)}"`).concat((bf.promotions.value ?? []).filter((x) => !(af.promotions.value ?? []).includes(x)).map((x) => `removed "${x.slice(0, 80)}"`)).join("; ")}.`);

  return {
    listing_id: before.listing_id,
    before_at: before.captured_at,
    after_at: after.captured_at,
    hours_apart: Math.round(((Date.parse(after.captured_at) - Date.parse(before.captured_at)) / 36e5) * 10) / 10,
    changes,
  };
}
