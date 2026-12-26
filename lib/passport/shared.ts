import type {
  ClothingProfile,
  Observation,
  Target,
} from "@/lib/smart-capture/generated/clothing-profile";
import { currentViews } from "@/lib/smart-capture/views";

export const detailKey = (target: Target, attribute: string) =>
  JSON.stringify([target.component_id, target.region_id, attribute]);
export const label = (value: unknown): string =>
  Array.isArray(value)
    ? value.map(label).join(" · ")
    : typeof value === "string"
      ? value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase())
      : value == null
        ? "Not set"
        : typeof value === "object"
          ? Object.entries(value)
              .map(([k, v]) => `${label(k)}: ${label(v)}`)
              .join(" · ")
          : String(value);
/** Replay append-only selections to show changes without editing history. */
export function passportHistory(profile: ClothingProfile) {
  const selected = new Map<string, Observation>();
  return profile.review_events
    .map((event) => {
      const key = detailKey(event.target, event.attribute_key);
      const before = selected.get(key);
      const observation = profile.observations.find(
        (o) => o.observation_id === event.observation_id,
      );
      if (event.action === "accept" && observation)
        selected.set(key, observation);
      if (event.action === "clear") selected.delete(key);
      return { event, observation, before, after: selected.get(key) };
    })
    .reverse();
}
export function agreedSuggestion(suggestions: readonly Observation[]) {
  const values = new Set(suggestions.map(o => JSON.stringify([
    o.availability, Array.isArray(o.value) ? [...o.value].sort() : o.value,
  ])));
  return values.size === 1 ? suggestions.at(-1) ?? null : null;
}
/** Browser-safe projection; no validator/model bundle and no inferred acceptance. */
export function passportDetails(profile: ClothingProfile) {
  const selected = new Map<string, Observation>(),
    rejected = new Set<string>(),
    cleared = new Set<string>();
  const byId = new Map(profile.observations.map((o) => [o.observation_id, o]));
  for (const e of profile.review_events) {
    const key = detailKey(e.target, e.attribute_key);
    if (e.action === "accept") {
      const o = byId.get(e.observation_id!);
      if (o) selected.set(key, o);
      cleared.delete(key);
    }
    if (e.action === "reject") rejected.add(e.observation_id!);
    if (e.action === "clear") {
      const old = selected.get(key);
      if (old) rejected.add(old.observation_id);
      selected.delete(key);
      cleared.add(key);
    }
  }
  const live = new Set(currentViews(profile).map((a) => a.asset_id));
  const pending = new Map<string, Observation[]>();
  for (const o of profile.observations) {
    const key = detailKey(o.target, o.attribute_key);
    if (
      rejected.has(o.observation_id) ||
      profile.review_events.some(e=>e.observation_id===o.observation_id) ||
      selected.get(key)?.observation_id === o.observation_id
    )
      continue;
    if (
      profile.review_events.some(
        (e) =>
          e.action === "clear" &&
          detailKey(e.target, e.attribute_key) === key &&
          e.at >= o.created_at,
      )
    )
      continue;
    if (
      o.evidence_ids.some((id) => {
        const e = profile.evidence.find((x) => x.evidence_id === id);
        return e && "asset_id" in e && e.asset_id && !live.has(e.asset_id);
      })
    )
      continue;
    const rows = pending.get(key) ?? [];
    rows.push(o);
    pending.set(key, rows);
  }
  const suggestions = new Map<string, Observation>(), disagreements = new Map<string, Observation[]>();
  for (const [key, rows] of pending) {
    const agreed = agreedSuggestion(rows);
    if (agreed) suggestions.set(key, agreed);
    else disagreements.set(key, rows);
  }
  return { selected, suggestions, disagreements };
}
export type PassportData = {
  product: {
    id: string;
    title: string;
    code: string;
    category: string;
    entity: string;
    location: string | null;
    legacyColour: string | null;
    /** What staff chose or typed when they first bought the item. */
    savedDetails?: { label: string; value: string }[];
  };
  canEdit: boolean;
  canInspect?:boolean;
  profiles: {
    id: string;
    scope: string;
    variant: string | null;
    lot: string | null;
    piece: string | null;
  }[];
  profile: ClothingProfile | null;
  profileLineId?: string;
  photoLinks?: {expiresAt:number;urls:Record<string,{original:string;thumbnail:string}>};
  profileError?: string;
  knowledge?: import('./resolved').ProductKnowledge;
  gallery?: import('./media').ProductMedia[];
  analysis?: {id:string;status:string;revision:number}|null;
};
export type StockUnit = {
  quantity: number;
  status: string;
  location_id: string;
  metadata?: Record<string, unknown> | null;
};
export function stockBuckets(units: StockUnit[]) {
  let onHand = 0,
    available = 0,
    reserved = 0,
    held = 0,
    overlap = 0,
    unavailable = 0;
  for (const u of units) {
    if (!["in_stock", "reserved"].includes(u.status)) continue;
    const n = Math.max(0, Number(u.quantity) || 0),
      m = u.metadata || {};
    const r =
        u.status === "reserved" ||
        Boolean(m.reservation) ||
        Boolean(m.salesLine),
      h = Boolean(m.condition);
    onHand += n;
    if (r) reserved += n;
    if (h) held += n;
    if (r && h) overlap += n;
    if (!r && !h && !m.rework && !m.customerOwned && !m.customer_owned)
      available += n;
    else if (!r && !h) unavailable += n;
  }
  return {
    onHand,
    available,
    reserved,
    held,
    overlap,
    unavailable,
    additive: overlap === 0 && unavailable === 0,
  };
}
export type PassportStock = {
  at: string;
  locations: ({ id: string; name: string; here: boolean } & ReturnType<
    typeof stockBuckets
  >)[];
  custody: {
    location: string;
    quantity: number;
    jobId: string | null;
    unit: string;
  }[];
};
