/**
 * India PIN code geography: import a bounded slice of the India Post
 * "All India Pincode Directory" (OGD Platform India schema) and resolve
 * merchant-observed order PINs to the coarsest level the source supports.
 *
 * Merchant observations (order counts) and public attributes (offices,
 * district, state) are kept in separate fields. Nothing here estimates
 * demand, population or purchasing power.
 */
import { createHash } from "node:crypto";
import { parseCsv } from "../threadflo/csv";

export const PIN_DIRECTORY_COLUMNS = [
  "circlename", "regionname", "divisionname", "officename", "pincode",
  "officetype", "delivery", "district", "statename", "latitude", "longitude",
] as const;

/** official: downloaded from the publisher. mirror: a third-party copy (e.g. Kaggle) whose terms and freshness are the uploader's claims. */
export type SourceProvenance = "official" | "mirror" | "synthetic";

/** Header spellings seen in third-party mirrors, mapped to the OGD column names. */
const HEADER_ALIASES: Record<string, (typeof PIN_DIRECTORY_COLUMNS)[number]> = {
  circle_name: "circlename", region_name: "regionname", division_name: "divisionname", office_name: "officename",
  pin_code: "pincode", office_type: "officetype", delivery_status: "delivery", state_name: "statename",
};

export type PinSource = {
  provenance: SourceProvenance;
  title: string;
  publisher?: string;
  schemaSourceUrl?: string;
  sourceUrl?: string;
  licence: string;
  version: string;
  retrievedAt: string | null;
  notes?: string;
};

export type PostOffice = {
  name: string;
  type: "HO" | "SO" | "BO" | "PO" | "OTHER";
  delivery: boolean;
  division: string;
  region: string;
  circle: string;
  district: string;
  state: string;
  /** Point location of the post office building. Never the delivery address. */
  point: { lat: number; lon: number } | null;
};

export type ImportCoverage = { pinPrefixes: string[]; states: string[] };

export type ImportReport = {
  inputSha256: string;
  rowsRead: number;
  rowsKept: number;
  rowsOutsideSample: number;
  duplicateRowsDropped: number;
  rejected: { row: number; reason: string }[];
  officesWithoutPoint: number;
  /** Offices whose district or state is a placeholder such as "NA". Kept as localities, never used as a place. */
  officesWithoutPlace: number;
  pins: number;
  pinsWithSeveralOffices: number;
  pinsSpanningDistricts: number;
  pinsSpanningStates: number;
};

export type PinDirectory = {
  source: PinSource;
  coverage: ImportCoverage;
  report: ImportReport;
  pins: Record<string, PostOffice[]>;
};

const PIN = /^[1-9][0-9]{5}$/;

/** Accepts common merchant formatting ("400 001", "400-001"). Returns null if not a valid 6-digit PIN. */
export function normalizePin(value: unknown): string | null {
  const compact = String(value ?? "").trim().replace(/[\s-]/g, "");
  return PIN.test(compact) ? compact : null;
}

/** Uppercase, collapse whitespace, treat "&" as AND, drop punctuation and a leading "THE". */
export function normalizePlace(value: unknown): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[.,()'/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^THE /, "");
}

const STATE_ALIASES: Record<string, string> = {
  AN: "ANDAMAN AND NICOBAR ISLANDS", AP: "ANDHRA PRADESH", AR: "ARUNACHAL PRADESH", AS: "ASSAM",
  BR: "BIHAR", CH: "CHANDIGARH", CG: "CHHATTISGARH", CT: "CHHATTISGARH",
  DN: "DADRA AND NAGAR HAVELI AND DAMAN AND DIU", DD: "DADRA AND NAGAR HAVELI AND DAMAN AND DIU",
  DL: "DELHI", "NCT OF DELHI": "DELHI", "NEW DELHI": "DELHI", GA: "GOA", GJ: "GUJARAT", HR: "HARYANA",
  HP: "HIMACHAL PRADESH", JK: "JAMMU AND KASHMIR", JH: "JHARKHAND", KA: "KARNATAKA", KL: "KERALA",
  LA: "LADAKH", LD: "LAKSHADWEEP", MP: "MADHYA PRADESH", MH: "MAHARASHTRA", MN: "MANIPUR",
  ML: "MEGHALAYA", MZ: "MIZORAM", NL: "NAGALAND", OD: "ODISHA", OR: "ODISHA", ORISSA: "ODISHA",
  PY: "PUDUCHERRY", PONDICHERRY: "PUDUCHERRY", PB: "PUNJAB", RJ: "RAJASTHAN", SK: "SIKKIM",
  TN: "TAMIL NADU", TS: "TELANGANA", TG: "TELANGANA", TR: "TRIPURA", UP: "UTTAR PRADESH",
  UK: "UTTARAKHAND", UT: "UTTARAKHAND", UTTARANCHAL: "UTTARAKHAND", WB: "WEST BENGAL",
};

/** Placeholders some exports use for an unknown district or state. */
const UNKNOWN_PLACE = new Set(["", "NA", "N A", "NULL", "NONE", "UNKNOWN", "NOT AVAILABLE"]);

function knownPlace(value: string) {
  return UNKNOWN_PLACE.has(value) ? "" : value;
}

export function normalizeState(value: unknown): string {
  const place = knownPlace(normalizePlace(value));
  return STATE_ALIASES[place] ?? place;
}

function officeType(value: string): PostOffice["type"] {
  const v = normalizePlace(value).replace(/ /g, "");
  return v === "HO" || v === "SO" || v === "BO" || v === "PO" ? v : "OTHER";
}

function point(lat: string, lon: string): PostOffice["point"] {
  const la = Number(lat), lo = Number(lon);
  // India lies roughly within 6–38°N and 68–98°E. Anything else is treated as missing.
  if (!lat || !lon || !Number.isFinite(la) || !Number.isFinite(lo) || la < 6 || la > 38 || lo < 68 || lo > 98) return null;
  return { lat: la, lon: lo };
}

export function importPinDirectory(
  csvText: string,
  source: PinSource,
  coverage: Partial<ImportCoverage> = {},
): PinDirectory {
  const rows = parseCsv(csvText).map((row) =>
    Object.fromEntries(Object.entries(row).map(([key, value]) => [HEADER_ALIASES[key] ?? key, value])));
  const header = rows.length ? Object.keys(rows[0]) : [];
  const missing = PIN_DIRECTORY_COLUMNS.filter((c) => !header.includes(c));
  if (rows.length && missing.length) throw new Error(`Pincode directory is missing columns: ${missing.join(", ")}`);
  const pinPrefixes = (coverage.pinPrefixes ?? []).map((p) => p.trim()).filter(Boolean);
  const states = (coverage.states ?? []).map(normalizeState).filter(Boolean);
  if (pinPrefixes.some((p) => !/^[1-9][0-9]{0,5}$/.test(p))) throw new Error("PIN prefixes must be 1–6 digits and cannot start with 0.");

  const report: ImportReport = {
    inputSha256: createHash("sha256").update(csvText).digest("hex"),
    rowsRead: rows.length, rowsKept: 0, rowsOutsideSample: 0, duplicateRowsDropped: 0, rejected: [],
    officesWithoutPoint: 0, officesWithoutPlace: 0, pins: 0, pinsWithSeveralOffices: 0, pinsSpanningDistricts: 0, pinsSpanningStates: 0,
  };
  const pins: Record<string, PostOffice[]> = {};
  const seen = new Set<string>();

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const pin = normalizePin(row.pincode);
    if (!pin) { report.rejected.push({ row: rowNumber, reason: `invalid pincode "${row.pincode}"` }); return; }
    const state = normalizeState(row.statename);
    if ((pinPrefixes.length && !pinPrefixes.some((p) => pin.startsWith(p))) || (states.length && !states.includes(state))) {
      report.rowsOutsideSample++; return;
    }
    const name = row.officename.trim().replace(/\s+/g, " ");
    const district = knownPlace(normalizePlace(row.district));
    if (!name) { report.rejected.push({ row: rowNumber, reason: "missing office name" }); return; }
    const key = [pin, normalizePlace(name), district, state].join("|");
    if (seen.has(key)) { report.duplicateRowsDropped++; return; }
    seen.add(key);
    const office: PostOffice = {
      name, type: officeType(row.officetype), delivery: normalizePlace(row.delivery) === "DELIVERY",
      division: row.divisionname.trim(), region: row.regionname.trim(), circle: row.circlename.trim(),
      district, state, point: point(row.latitude, row.longitude),
    };
    if (!office.point) report.officesWithoutPoint++;
    if (!district || !state) report.officesWithoutPlace++;
    (pins[pin] ??= []).push(office);
    report.rowsKept++;
  });

  const ordered: Record<string, PostOffice[]> = {};
  for (const pin of Object.keys(pins).sort()) {
    const offices = pins[pin].sort((a, b) => a.name.localeCompare(b.name));
    ordered[pin] = offices;
    report.pins++;
    if (offices.length > 1) report.pinsWithSeveralOffices++;
    if (new Set(offices.map((o) => o.district).filter(Boolean)).size > 1) report.pinsSpanningDistricts++;
    if (new Set(offices.map((o) => o.state).filter(Boolean)).size > 1) report.pinsSpanningStates++;
  }
  return { source, coverage: { pinPrefixes, states }, report, pins: ordered };
}

export type GeoLevel = "post_office" | "district" | "state" | "none";

export type LookupStatus =
  | "resolved"            // one delivery office: post office, district and state are known
  | "several_localities"  // several offices, one district: group at district level
  | "spans_districts"     // offices in several districts of one state: state level only
  | "spans_states"        // offices in several states: no level is safe
  | "unplaced"            // the source lists offices but no district or state for any of them
  | "conflict"            // the order's own state disagrees with the source
  | "not_found"           // inside the imported coverage, absent from the source
  | "outside_sample"      // the imported slice does not cover this PIN
  | "invalid";            // not a 6-digit Indian PIN

export type PinClaim = { city?: string; district?: string; state?: string };

export type PinLookup = {
  input: string;
  pin: string | null;
  status: LookupStatus;
  level: GeoLevel;
  confident: boolean;
  /** Public attributes from the source, at the level it supports. */
  place: { postOffice?: string; district?: string; state?: string };
  candidates: { districts: string[]; states: string[] };
  offices: PostOffice[];
  notes: string[];
};

function inCoverage(directory: PinDirectory, pin: string) {
  const { pinPrefixes, states } = directory.coverage;
  if (pinPrefixes.length) return pinPrefixes.some((p) => pin.startsWith(p));
  // A state-bounded import cannot tell from the PIN alone; the first digit is the postal zone, not the state.
  return states.length === 0;
}

export function lookupPin(directory: PinDirectory, input: string, claim: PinClaim = {}): PinLookup {
  const pin = normalizePin(input);
  const base = { input: String(input ?? ""), pin, place: {}, candidates: { districts: [], states: [] }, offices: [], notes: [] as string[] };
  if (!pin) return { ...base, status: "invalid", level: "none", confident: false, notes: ["Not a 6-digit PIN starting 1–9."] };
  const offices = directory.pins[pin];
  if (!offices?.length) {
    return inCoverage(directory, pin)
      ? { ...base, status: "not_found", level: "none", confident: false, notes: ["PIN is inside the imported coverage but has no post office in this source version."] }
      : { ...base, status: "outside_sample", level: "none", confident: false, notes: ["The imported sample does not cover this PIN. It is not evidence that the PIN is invalid."] };
  }
  const districts = [...new Set(offices.map((o) => o.district).filter(Boolean))].sort();
  const states = [...new Set(offices.map((o) => o.state).filter(Boolean))].sort();
  const unplaced = offices.filter((o) => !o.district || !o.state).length;
  const delivery = offices.filter((o) => o.delivery);
  const notes: string[] = [];
  let status: LookupStatus, level: GeoLevel;
  const place: PinLookup["place"] = {};
  if (!states.length) { status = "unplaced"; level = "none"; }
  else if (states.length > 1) { status = "spans_states"; level = "none"; }
  else if (districts.length > 1) { status = "spans_districts"; level = "state"; place.state = states[0]; }
  else if (delivery.length === 1 && offices.length === 1 && !unplaced) {
    status = "resolved"; level = "post_office";
    place.postOffice = delivery[0].name; place.district = districts[0]; place.state = states[0];
  } else { status = "several_localities"; level = "district"; place.district = districts[0]; place.state = states[0]; }
  if (offices.length > 1) notes.push(`${offices.length} post offices share this PIN (${delivery.length} deliver).`);
  if (unplaced) notes.push(`${unplaced} of ${offices.length} offices have no district or state in the source; the level comes from the rest.`);
  if (status === "spans_districts") notes.push(`Offices sit in ${districts.join(" and ")}. District boundaries may also have changed since the source version.`);

  if (claim.state) {
    const claimed = normalizeState(claim.state);
    if (claimed && !states.includes(claimed)) {
      notes.push(`Order says ${claimed}; source places this PIN in ${states.join(" / ")}.`);
      return { input: base.input, pin, status: "conflict", level: "none", confident: false, place: {}, candidates: { districts, states }, offices, notes };
    }
  }
  const claimedPlace = normalizePlace(claim.district || claim.city);
  if (claimedPlace) {
    if (districts.includes(claimedPlace)) {
      if (unplaced) notes.push(`${unplaced} of ${offices.length} offices have no district or state in the source; the level comes from the rest.`);
  if (status === "spans_districts") notes.push(`Order text names ${claimedPlace}, one of the candidate districts. Treat as a hint, not a resolution.`);
    } else notes.push(`Order city "${claim.district || claim.city}" is not a district name in the source. City names often differ from districts; not treated as a conflict.`);
  }
  return { input: base.input, pin, status, level, confident: status === "resolved" || status === "several_localities", place, candidates: { districts, states }, offices, notes };
}

export type OrderPinRow = { pin: string; orders: number; claimedCity?: string; claimedState?: string };

export type OrderGroup = {
  /** Merchant-observed: counts of orders in this sample only. */
  observed: { orders: number; pins: string[] };
  /** Public attributes from the source. */
  public: { level: GeoLevel; district?: string; state?: string };
};

export type ReviewItem = {
  observed: { pin: string; orders: number; inputs: string[] };
  status: LookupStatus;
  public: { candidateDistricts: string[]; candidateStates: string[] };
  reason: string;
};

export type OrderResolution = {
  source: { title: string; version: string; provenance: SourceProvenance };
  totals: { inputRows: number; orders: number; pins: number };
  byStatus: Record<LookupStatus, { pins: number; orders: number }>;
  byLevel: Record<GeoLevel, { pins: number; orders: number }>;
  confident: { orders: number; share: number };
  groups: OrderGroup[];
  review: ReviewItem[];
  lookups: (PinLookup & { observedOrders: number })[];
  limitations: string[];
};

export const LIMITATIONS = [
  "Order counts are merchant observations in this sample only. N orders to a PIN establish N observed orders, nothing more.",
  "Local demand, population or purchasing power need separate evidence and are not estimated here.",
  "A PIN is a postal delivery area, not an administrative unit. District and state are reported only where every office on the PIN agrees.",
  "Post office coordinates mark the office, not customers. They are not used to place orders.",
];

const STATUSES: LookupStatus[] = ["resolved", "several_localities", "spans_districts", "spans_states", "unplaced", "conflict", "not_found", "outside_sample", "invalid"];
const LEVELS: GeoLevel[] = ["post_office", "district", "state", "none"];

export function parseOrderPinCsv(text: string): OrderPinRow[] {
  return parseCsv(text).map((row, i) => {
    const orders = Number(row.orders);
    if (!Number.isInteger(orders) || orders < 0) throw new Error(`Row ${i + 2}: orders must be a whole number ≥ 0.`);
    return { pin: row.pin ?? row.pincode ?? "", orders, claimedCity: row.claimed_city || undefined, claimedState: row.claimed_state || undefined };
  });
}

/**
 * Resolve an aggregate order sample. Rows with the same PIN and the same
 * claimed state are combined; a row whose state disagrees with the source
 * stays separate so the conflict is visible.
 */
export function resolveOrderPins(directory: PinDirectory, rows: OrderPinRow[]): OrderResolution {
  const merged = new Map<string, { row: OrderPinRow; inputs: string[]; lookup: PinLookup }>();
  for (const row of rows) {
    const lookup = lookupPin(directory, row.pin, { city: row.claimedCity, state: row.claimedState });
    const key = `${lookup.pin ?? `invalid:${row.pin}`}|${lookup.status === "conflict" ? normalizeState(row.claimedState) : ""}`;
    const existing = merged.get(key);
    if (existing) { existing.row = { ...existing.row, orders: existing.row.orders + row.orders }; existing.inputs.push(row.pin); }
    else merged.set(key, { row: { ...row }, inputs: [row.pin], lookup });
  }

  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, { pins: 0, orders: 0 }])) as OrderResolution["byStatus"];
  const byLevel = Object.fromEntries(LEVELS.map((l) => [l, { pins: 0, orders: 0 }])) as OrderResolution["byLevel"];
  const groups = new Map<string, OrderGroup>();
  const review: ReviewItem[] = [];
  const lookups: OrderResolution["lookups"] = [];
  let orders = 0, confidentOrders = 0;

  for (const { row, inputs, lookup } of merged.values()) {
    orders += row.orders;
    byStatus[lookup.status].pins++; byStatus[lookup.status].orders += row.orders;
    byLevel[lookup.level].pins++; byLevel[lookup.level].orders += row.orders;
    lookups.push({ ...lookup, observedOrders: row.orders });
    if (lookup.confident) {
      confidentOrders += row.orders;
      const key = `${lookup.place.state}|${lookup.place.district}`;
      const group = groups.get(key) ?? { observed: { orders: 0, pins: [] }, public: { level: "district" as GeoLevel, district: lookup.place.district, state: lookup.place.state } };
      group.observed.orders += row.orders;
      if (!group.observed.pins.includes(lookup.pin!)) group.observed.pins.push(lookup.pin!);
      groups.set(key, group);
    } else if (lookup.status !== "outside_sample") {
      review.push({
        observed: { pin: lookup.pin ?? row.pin, orders: row.orders, inputs },
        status: lookup.status,
        public: { candidateDistricts: lookup.candidates.districts, candidateStates: lookup.candidates.states },
        reason: lookup.notes.join(" ") || lookup.status,
      });
    }
  }
  if (byStatus.outside_sample.pins) {
    review.push(...lookups.filter((l) => l.status === "outside_sample").map((l) => ({
      observed: { pin: l.pin!, orders: l.observedOrders, inputs: [l.input] }, status: l.status,
      public: { candidateDistricts: [], candidateStates: [] }, reason: "Import a source slice that covers this PIN before grouping it.",
    })));
  }
  return {
    source: { title: directory.source.title, version: directory.source.version, provenance: directory.source.provenance },
    totals: { inputRows: rows.length, orders, pins: merged.size },
    byStatus, byLevel,
    confident: { orders: confidentOrders, share: orders ? Math.round((confidentOrders / orders) * 1000) / 1000 : 0 },
    groups: [...groups.values()].sort((a, b) => b.observed.orders - a.observed.orders || String(a.public.district).localeCompare(String(b.public.district))),
    review, lookups, limitations: LIMITATIONS,
  };
}
