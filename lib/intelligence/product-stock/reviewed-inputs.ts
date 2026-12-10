import type { Day } from "./forecast";
import type { Ref, Supply } from "./profile";

const recordId = /^[A-Za-z0-9][A-Za-z0-9:/_.-]{0,179}$/;
const isoDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const id = (value: unknown): value is string => typeof value === "string" && recordId.test(value);

/** Owner-reviewed, pre-existing evidence references; the browser has no write path. */
export function reviewedInputs(value: unknown, unit: string, asOf: string, allowSupply: boolean) {
  const input = object(value);
  const salesComplete = input?.salesComplete === true;
  const refs: Ref[] = [];
  const supplierEvidence: Ref[] = [];
  const history: Day[] = [];
  let incoming: Supply[] | null = null;
  if (!input || input.unit !== unit) return { history, incoming, refs, supplierEvidence, salesComplete };
  if (Array.isArray(input.days) && input.days.length <= 180) {
    const observations: { day: Day; ref: Ref }[] = [];
    for (const item of input.days) {
      const row = object(item);
      if (!row || !isoDay(row.date) || !id(row.recordId) || typeof row.knownAt !== "string" ||
          !Number.isFinite(Date.parse(row.knownAt)) || Date.parse(row.knownAt) > Date.parse(asOf) ||
          Date.parse(row.knownAt) < Date.parse(row.date) + 86_400_000 ||
          !["available", "unavailable", "partial", "unknown"].includes(String(row.availability)) ||
          (row.sold !== null && !whole(row.sold))) continue;
      observations.push({
        day: { date: row.date, sold: row.sold, knownAt: row.knownAt, availability: row.availability as Day["availability"],
          openingAvailable: whole(row.openingAvailable) ? row.openingAvailable : undefined },
        ref: { system: "reviewed", kind: "availability_observation", id: row.recordId, at: row.date },
      });
    }
    history.push(...observations.map(observation => observation.day));
    refs.push(...observations.map(observation => observation.ref));
  }
  if (allowSupply && input.incomingComplete === true && Array.isArray(input.incoming) && input.incoming.length <= 30) {
    const lots: Supply[] = [];
    const ids = new Set<string>();
    for (const item of input.incoming) {
      const row = object(item);
      if (!row || !id(row.recordId) || ids.has(row.recordId) || !whole(row.quantity) || row.quantity < 1 ||
          (row.arrivesOn !== null && !isoDay(row.arrivesOn))) return { history, incoming, refs, supplierEvidence, salesComplete };
      ids.add(row.recordId);
      lots.push({ id: row.recordId, unit, quantity: row.quantity, arrivesOn: row.arrivesOn,
        latestOn: isoDay(row.latestOn) && (!row.arrivesOn || row.latestOn >= row.arrivesOn) ? row.latestOn : null,
        originalPromiseOn: isoDay(row.originalPromiseOn) ? row.originalPromiseOn : undefined,
        committedOn: isoDay(row.committedOn) ? row.committedOn : undefined,
        certainty: row.certainty === "expected" || row.certainty === "planned" || row.certainty === "cancelled" ? row.certainty : "confirmed" });
    }
    incoming = lots;
    supplierEvidence.push(...lots.map(lot => ({ system: "reviewed" as const, kind: "purchase_commitment", id: lot.id, at: lot.arrivesOn ?? undefined })));
    refs.push(...supplierEvidence);
  }
  return { history, incoming, refs, supplierEvidence, salesComplete };
}
