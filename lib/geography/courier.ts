/**
 * Courier delivery and return-to-origin (RTO) outcome importer.
 *
 * Reads a shipment export from a courier or shipping aggregator and reduces it
 * to aggregate outcomes per destination PIN (and courier and payment mode).
 * Only operational columns are read. Columns that can hold personal data
 * (names, phones, emails, street addresses) are never read into memory beyond
 * the CSV parse, are not returned, and are reported by column name only.
 *
 * Replayed and updated rows are expected: exports are often re-downloaded and
 * webhooks repeat. Each shipment counts once, at its latest status.
 */
import { createHash } from "node:crypto";
import { parseCsv } from "../threadflo/csv";
import { normalizePin } from "./india-pin";
import type { PinActivity } from "./investigate";

export type Outcome = "delivered" | "rto" | "lost" | "cancelled" | "in_transit" | "unknown";
export type PaymentMode = "cod" | "prepaid" | "unknown";

/** Accepted header spellings, compared after lower-casing and turning spaces and punctuation into "_". */
const ALIASES: Record<string, string[]> = {
  id: ["awb", "awb_code", "awb_number", "awb_no", "waybill", "waybill_number", "tracking_number", "tracking_id", "shipment_id"],
  pin: ["destination_pincode", "delivery_pincode", "consignee_pincode", "customer_pincode", "pincode", "pin_code", "pin", "destination_pin", "drop_pincode"],
  courier: ["courier", "courier_name", "courier_company", "carrier", "partner", "logistics_partner"],
  payment: ["payment_mode", "payment_method", "payment", "cod", "mode"],
  status: ["status", "current_status", "shipment_status", "status_text"],
  statusAt: ["status_at", "status_date", "status_time", "updated_at", "last_update", "last_updated", "event_time"],
  shippedAt: ["pickup_date", "picked_up_at", "pickedup_date", "shipped_at", "manifested_at"],
  deliveredAt: ["delivered_at", "delivered_date", "delivery_date", "delivered_on"],
  promisedAt: ["edd", "promised_date", "expected_delivery_date", "promised_delivery_date"],
  attempts: ["delivery_attempts", "attempts", "attempt_count", "ndr_attempts"],
};
const headerKey = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Column names that suggest personal data. Matched as whole words. */
const PERSONAL = /\b(name|phone|mobile|email|e-mail|address|addr|landmark|consignee|customer|buyer|contact|gstin|lat|lng|latitude|longitude)\b/i;

const STATUS: [RegExp, Outcome][] = [
  [/\brto\b|return(ed)? to origin|returned|return in transit|rto[_ ]/i, "rto"],
  [/\b(lost|damaged|destroyed|shortage)\b/i, "lost"],
  [/\b(cancel+ed|cancel+ation)\b/i, "cancelled"],
  [/not delivered|undelivered|delivery failed/i, "in_transit"],
  [/^\s*delivered\b|\bdelivered\s*$/i, "delivered"],
  [/transit|picked|pickup|out for delivery|ofd|ndr|undelivered|pending|manifest|shipped|dispatched|reached|attempt/i, "in_transit"],
];

export function normalizeOutcome(status: string): Outcome {
  const s = status.trim();
  if (!s) return "unknown";
  for (const [re, o] of STATUS) if (re.test(s)) return o;
  return "unknown";
}

function payment(v: string | undefined): PaymentMode {
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return "unknown";
  if (/cod|cash/.test(s) || s === "true" || s === "yes" || s === "1") return "cod";
  if (/prepaid|online|paid|upi|card/.test(s) || s === "false" || s === "no" || s === "0") return "prepaid";
  return "unknown";
}

/** Parses ISO or "YYYY-MM-DD HH:mm[:ss]" / "DD-MM-YYYY[ HH:mm]" times; naive times are India Standard Time. */
export function parseTime(v: string | undefined): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (m) {
    const tz = m[7] ? (m[7] === "Z" ? "Z" : m[7].replace(/(\d{2})(\d{2})$/, "$1:$2")) : "+05:30";
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}${tz}`);
    return Number.isNaN(t) ? null : t;
  }
  m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const t = Date.parse(`${m[3]}-${m[2]}-${m[1]}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}+05:30`);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

type Shipment = {
  pin: string; courier: string; payment: PaymentMode; outcome: Outcome; statusAt: number | null;
  shippedAt: number | null; deliveredAt: number | null; promisedAt: number | null; attempts: number | null;
};

export type OutcomeCounts = {
  shipments: number; delivered: number; rto: number; lost: number; cancelled: number; inTransit: number; unknown: number;
  cod: { final: number; rto: number }; prepaid: { final: number; rto: number };
  firstAttemptDelivered: number; deliveredWithAttempts: number;
  deliveredLate: number; deliveredWithPromise: number;
  /** Days from pickup to delivery, for delivered shipments with both times. */
  deliveryDays: number[];
};

export type CourierImport = {
  report: {
    inputSha256: string; rows: number; shipments: number;
    replayedRows: number; superseded: number; conflictingFinalStatus: number;
    rejected: { row: number; reason: string }[];
    columnsUsed: Record<string, string>;
    /** Column names (never values) that were present and ignored because they may hold personal data. */
    personalColumnsIgnored: string[];
    otherColumnsIgnored: string[];
    unknownStatuses: Record<string, number>;
  };
  byPin: Record<string, OutcomeCounts>;
  byPinCourier: Record<string, OutcomeCounts>;
};

const emptyCounts = (): OutcomeCounts => ({
  shipments: 0, delivered: 0, rto: 0, lost: 0, cancelled: 0, inTransit: 0, unknown: 0,
  cod: { final: 0, rto: 0 }, prepaid: { final: 0, rto: 0 },
  firstAttemptDelivered: 0, deliveredWithAttempts: 0, deliveredLate: 0, deliveredWithPromise: 0, deliveryDays: [],
});

const FINAL: Outcome[] = ["delivered", "rto", "lost"];

export function addShipment(c: OutcomeCounts, s: Shipment) {
  c.shipments++;
  if (s.outcome === "delivered") c.delivered++;
  else if (s.outcome === "rto") c.rto++;
  else if (s.outcome === "lost") c.lost++;
  else if (s.outcome === "cancelled") c.cancelled++;
  else if (s.outcome === "in_transit") c.inTransit++;
  else c.unknown++;
  if (FINAL.includes(s.outcome) && s.payment !== "unknown") {
    const p = c[s.payment];
    p.final++;
    if (s.outcome === "rto") p.rto++;
  }
  if (s.outcome === "delivered") {
    if (s.attempts !== null) { c.deliveredWithAttempts++; if (s.attempts <= 1) c.firstAttemptDelivered++; }
    if (s.promisedAt !== null && s.deliveredAt !== null) {
      c.deliveredWithPromise++;
      // A delivery on the promised calendar day (IST) is on time.
      const day = (t: number) => Math.floor((t + 5.5 * 3600e3) / 86400e3);
      if (day(s.deliveredAt) > day(s.promisedAt)) c.deliveredLate++;
    }
    if (s.shippedAt !== null && s.deliveredAt !== null && s.deliveredAt >= s.shippedAt) c.deliveryDays.push(Math.round(((s.deliveredAt - s.shippedAt) / 86400e3) * 10) / 10);
  }
}

export function importCourierOutcomes(csv: string): CourierImport {
  const rows = parseCsv(csv);
  const header = rows.length ? Object.keys(rows[0]) : [];
  const columnsUsed: Record<string, string> = {};
  for (const [field, names] of Object.entries(ALIASES)) {
    const hit = header.find((h) => names.includes(headerKey(h)));
    if (hit) columnsUsed[field] = hit;
  }
  const used = new Set(Object.values(columnsUsed));
  const personalColumnsIgnored = header.filter((h) => !used.has(h) && PERSONAL.test(h.replace(/_/g, " ")));
  const otherColumnsIgnored = header.filter((h) => !used.has(h) && !personalColumnsIgnored.includes(h));
  if (!columnsUsed.id || !columnsUsed.pin || !columnsUsed.status) {
    throw new Error("Courier export needs a shipment id (AWB/waybill), a destination PIN and a status column.");
  }
  const get = (r: Record<string, string>, f: string) => (columnsUsed[f] ? r[columnsUsed[f]] : undefined);

  const rejected: { row: number; reason: string }[] = [];
  const unknownStatuses: Record<string, number> = {};
  const latest = new Map<string, { s: Shipment; fp: string }>();
  let replayedRows = 0, superseded = 0, conflictingFinalStatus = 0;
  rows.forEach((r, i) => {
    const id = String(get(r, "id") ?? "").trim();
    const pin = normalizePin(get(r, "pin"));
    if (!id) { rejected.push({ row: i + 2, reason: "no shipment id, so replays cannot be detected" }); return; }
    if (!pin) { rejected.push({ row: i + 2, reason: "missing or invalid destination PIN" }); return; }
    const status = String(get(r, "status") ?? "");
    const outcome = normalizeOutcome(status);
    if (outcome === "unknown") unknownStatuses[status.trim() || "(blank)"] = (unknownStatuses[status.trim() || "(blank)"] ?? 0) + 1;
    const attempts = Number(get(r, "attempts"));
    const s: Shipment = {
      pin, courier: String(get(r, "courier") ?? "").trim().toUpperCase() || "UNKNOWN", payment: payment(get(r, "payment")), outcome,
      statusAt: parseTime(get(r, "statusAt")), shippedAt: parseTime(get(r, "shippedAt")),
      deliveredAt: parseTime(get(r, "deliveredAt")), promisedAt: parseTime(get(r, "promisedAt")),
      attempts: get(r, "attempts") && Number.isFinite(attempts) && attempts >= 0 ? attempts : null,
    };
    const fp = JSON.stringify(s);
    const key = id.toUpperCase();
    const prev = latest.get(key);
    if (!prev) { latest.set(key, { s, fp }); return; }
    if (prev.fp === fp) { replayedRows++; return; }
    superseded++;
    const a = prev.s;
    // Later status wins; with no or equal times, a final status beats a non-final one.
    const newer = (s.statusAt ?? -Infinity) > (a.statusAt ?? -Infinity)
      || ((s.statusAt ?? -Infinity) === (a.statusAt ?? -Infinity) && FINAL.includes(s.outcome) && !FINAL.includes(a.outcome));
    if (FINAL.includes(a.outcome) && FINAL.includes(s.outcome) && a.outcome !== s.outcome) conflictingFinalStatus++;
    if (newer) latest.set(key, { s, fp });
  });

  const byPin: Record<string, OutcomeCounts> = {}, byPinCourier: Record<string, OutcomeCounts> = {};
  for (const { s } of latest.values()) {
    addShipment(byPin[s.pin] ??= emptyCounts(), s);
    addShipment(byPinCourier[`${s.pin}|${s.courier}`] ??= emptyCounts(), s);
  }
  return {
    report: {
      inputSha256: createHash("sha256").update(csv).digest("hex"), rows: rows.length, shipments: latest.size,
      replayedRows, superseded, conflictingFinalStatus, rejected, columnsUsed, personalColumnsIgnored, otherColumnsIgnored, unknownStatuses,
    },
    byPin, byPinCourier,
  };
}

/** Sum outcome counts (e.g. all PINs of a district). */
export function mergeCounts(list: OutcomeCounts[]): OutcomeCounts {
  const t = emptyCounts();
  for (const c of list) {
    for (const k of ["shipments", "delivered", "rto", "lost", "cancelled", "inTransit", "unknown", "firstAttemptDelivered", "deliveredWithAttempts", "deliveredLate", "deliveredWithPromise"] as const) t[k] += c[k];
    t.cod.final += c.cod.final; t.cod.rto += c.cod.rto; t.prepaid.final += c.prepaid.final; t.prepaid.rto += c.prepaid.rto;
    t.deliveryDays.push(...c.deliveryDays);
  }
  return t;
}

export function quantile(xs: number[], q: number) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round((s[lo] + (s[hi] - s[lo]) * (i - lo)) * 10) / 10;
}

/** Feed courier outcomes into the area investigations: shipped = final outcomes, returnedToOrigin = RTO. */
export function toPinActivity(imp: CourierImport, orders?: Record<string, number>): PinActivity[] {
  return Object.entries(imp.byPin).map(([pin, c]) => ({
    pin, orders: orders?.[pin] ?? c.shipments, shipped: c.delivered + c.rto + c.lost, returnedToOrigin: c.rto,
  }));
}
