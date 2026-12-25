/**
 * Pilot Pulse: build a snapshot from statement results, and check one.
 *
 * Pure. It receives rows somebody already read; it never connects to anything.
 * Both functions enforce the privacy rule of types.ts: a snapshot row is an
 * organisation id, a day, short codes and numbers. Anything else is dropped
 * (when building) or refused (when checking).
 */
import { PULSE_STATEMENTS, STATEMENT_BY_NAME } from "./snapshot.sql";
import {
  PULSE_TIMEZONE,
  SIGNAL_NAMES,
  SNAPSHOT_SCHEMA_VERSION,
  type Caveat,
  type OrganisationKind,
  type PulseOrganisation,
  type PulseRow,
  type PulseSignal,
  type PulseSnapshot,
  type SignalName,
} from "./types";

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A short lower-case token. Free text does not fit: no spaces, no capitals, 48 characters at most. */
export const CODE_RE = /^[a-z0-9][a-z0-9_.:-]{0,47}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const KINDS: OrganisationKind[] = ["real", "demo", "test", "unknown"];
export const MAX_LABEL = 40;
export const MAX_NOTE = 200;
const MAX_ROWS_PER_SIGNAL = 20_000;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/gi;
const LONG_NUMBER = /\+?\d[\d\s-]{6,}\d/g;

/**
 * An organisation label is the only free text in a snapshot. It is data: it is
 * cut to one short line, and anything that looks like an e-mail address, a
 * phone number or a GSTIN is removed. It never changes a result.
 */
export function cleanLabel(
  value: unknown,
  fallback: string,
  max = MAX_LABEL,
): string {
  if (typeof value !== "string") return fallback;
  const line = value
    .replace(CONTROL, " ")
    .replace(EMAIL, "(removed)")
    .replace(GSTIN, "(removed)")
    .replace(LONG_NUMBER, "(removed)")
    .replace(/[<>`{}[\]|\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return fallback;
  return line.length > max ? line.slice(0, max - 1) + "…" : line;
}

export const fallbackLabel = (id: string) => `Organisation ${id.slice(0, 6)}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toMeasure(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)
        ? Number(value)
        : NaN;
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

export type OrganisationLabels = Record<
  string,
  { label?: string; kind?: OrganisationKind }
>;

export type AssembleInput = {
  generatedAt: string;
  window: { from: string; to: string };
  /** Statement name → the rows it returned. A statement that was not run is simply absent. */
  rows: Record<string, unknown>;
  /** Organisation id → the label and kind a founder gives it. */
  organisations: OrganisationLabels;
  synthetic?: boolean;
  note?: string;
};

/**
 * Turn raw statement results into a snapshot. Columns a statement does not
 * declare are dropped, and a code that is not a short token becomes "other";
 * both are counted in the caveats so nothing is hidden.
 */
export function assembleSnapshot(input: AssembleInput): {
  snapshot: PulseSnapshot;
  caveats: Caveat[];
} {
  const caveats: Caveat[] = [];
  const signals: Partial<Record<SignalName, PulseSignal>> = {};
  let droppedRows = 0;
  let droppedColumns = 0;
  let redactedCodes = 0;
  let badNumbers = 0;

  for (const entry of PULSE_STATEMENTS) {
    const raw = input.rows[entry.name];
    if (!Array.isArray(raw)) {
      signals[entry.name] = { status: "missing", rows: [] };
      continue;
    }
    const rows: PulseRow[] = [];
    for (const item of raw.slice(0, MAX_ROWS_PER_SIGNAL)) {
      if (!isRecord(item)) {
        droppedRows += 1;
        continue;
      }
      const id = item.business_id;
      const org =
        id === null || id === undefined
          ? null
          : typeof id === "string" && UUID_RE.test(id.toLowerCase())
            ? id.toLowerCase()
            : undefined;
      if (org === undefined) {
        droppedRows += 1;
        continue;
      }
      const day =
        typeof item.day === "string" && DAY_RE.test(item.day) ? item.day : null;
      const dims: Record<string, string> = {};
      for (const dim of entry.dims) {
        const value = item[dim];
        if (typeof value === "string" && CODE_RE.test(value)) dims[dim] = value;
        else {
          dims[dim] = value === null || value === undefined ? "none" : "other";
          if (value !== null && value !== undefined) redactedCodes += 1;
        }
      }
      const n: Record<string, number | null> = {};
      for (const measure of entry.measures) {
        const value = toMeasure(item[measure]);
        if (value === undefined) {
          badNumbers += 1;
          n[measure] = null;
        } else n[measure] = value;
      }
      const known = new Set([
        "business_id",
        "day",
        ...entry.dims,
        ...entry.measures,
      ]);
      droppedColumns += Object.keys(item).filter(
        (key) => !known.has(key),
      ).length;
      rows.push({ org, day, dims, n });
    }
    signals[entry.name] = {
      status: raw.length >= entry.limit ? "truncated" : "ok",
      rows,
    };
  }

  if (droppedRows)
    caveats.push({
      code: "rows_dropped",
      detail: `${droppedRows} result row(s) had no usable organisation id and were dropped.`,
    });
  if (droppedColumns)
    caveats.push({
      code: "columns_dropped",
      detail: `${droppedColumns} value(s) in columns the statements do not declare were dropped unread.`,
    });
  if (redactedCodes)
    caveats.push({
      code: "codes_redacted",
      detail: `${redactedCodes} code value(s) were not short tokens and were replaced with "other".`,
    });
  if (badNumbers)
    caveats.push({
      code: "numbers_unreadable",
      detail: `${badNumbers} number(s) could not be read and are recorded as unknown.`,
    });

  const ids = new Set<string>();
  const demo = new Set<string>();
  for (const row of signals.organisations?.rows ?? []) {
    if (!row.org) continue;
    ids.add(row.org);
    if (row.n.is_demo === 1) demo.add(row.org);
  }
  if (signals.organisations?.status !== "ok")
    for (const signal of Object.values(signals))
      for (const row of signal?.rows ?? []) if (row.org) ids.add(row.org);
  for (const id of Object.keys(input.organisations))
    if (UUID_RE.test(id.toLowerCase())) ids.add(id.toLowerCase());

  const given: OrganisationLabels = {};
  for (const [id, value] of Object.entries(input.organisations))
    if (isRecord(value)) given[id.toLowerCase()] = value;
  const organisations: PulseOrganisation[] = [...ids].sort().map((id) => {
    const supplied = given[id];
    const kind =
      supplied?.kind && KINDS.includes(supplied.kind)
        ? supplied.kind
        : demo.has(id)
          ? "demo"
          : "unknown";
    return {
      id,
      label: cleanLabel(supplied?.label, fallbackLabel(id)),
      kind,
    };
  });

  const snapshot: PulseSnapshot = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    synthetic: input.synthetic === true,
    ...(input.note ? { note: cleanLabel(input.note, "", MAX_NOTE) } : {}),
    generatedAt: input.generatedAt,
    window: {
      from: input.window.from,
      to: input.window.to,
      timezone: PULSE_TIMEZONE,
    },
    organisations,
    signals,
  };
  return { snapshot, caveats };
}

export type SnapshotCheck =
  { ok: true; snapshot: PulseSnapshot } | { ok: false; errors: string[] };

/**
 * Refuse anything that is not the contract of types.ts. This is what keeps a
 * hand-edited or wrongly built file from carrying names, numbers or text into
 * a report: an unknown key, a code with a space in it or a string where a
 * number belongs fails the whole snapshot.
 */
export function validateSnapshot(value: unknown): SnapshotCheck {
  const errors: string[] = [];
  const fail = (message: string) => {
    if (errors.length < 25) errors.push(message);
  };
  if (!isRecord(value)) return { ok: false, errors: ["not an object"] };
  const allowed = new Set([
    "schemaVersion",
    "synthetic",
    "note",
    "generatedAt",
    "window",
    "organisations",
    "signals",
  ]);
  for (const key of Object.keys(value))
    if (!allowed.has(key)) fail(`unknown key "${key.slice(0, 30)}"`);
  if (value.schemaVersion !== SNAPSHOT_SCHEMA_VERSION)
    fail(`schemaVersion must be ${SNAPSHOT_SCHEMA_VERSION}`);
  if (typeof value.synthetic !== "boolean")
    fail("synthetic must be true or false");
  if (
    value.note !== undefined &&
    (typeof value.note !== "string" || value.note.length > MAX_NOTE)
  )
    fail("note must be a string of at most 200 characters");
  const instant = (candidate: unknown) =>
    typeof candidate === "string" &&
    INSTANT_RE.test(candidate) &&
    !Number.isNaN(Date.parse(candidate));
  if (!instant(value.generatedAt)) fail("generatedAt must be a UTC time");
  const window = value.window;
  if (
    !isRecord(window) ||
    !instant(window.from) ||
    !instant(window.to) ||
    window.timezone !== PULSE_TIMEZONE ||
    Object.keys(window).length !== 3
  )
    fail(`window must be { from, to, timezone: "${PULSE_TIMEZONE}" }`);
  else if (Date.parse(String(window.from)) >= Date.parse(String(window.to)))
    fail("window.from must be before window.to");

  if (!Array.isArray(value.organisations)) fail("organisations must be a list");
  else {
    const seen = new Set<string>();
    value.organisations.forEach((item, index) => {
      const at = `organisations[${index}]`;
      if (!isRecord(item)) return fail(`${at} is not an object`);
      for (const key of Object.keys(item))
        if (!["id", "label", "kind"].includes(key))
          fail(`${at} has unknown key "${key.slice(0, 30)}"`);
      if (typeof item.id !== "string" || !UUID_RE.test(item.id))
        fail(`${at}.id must be a lower-case UUID`);
      else if (seen.has(item.id)) fail(`${at}.id is repeated`);
      else seen.add(item.id);
      if (
        typeof item.label !== "string" ||
        !item.label ||
        item.label.length > MAX_LABEL ||
        cleanLabel(item.label, "") !== item.label
      )
        fail(
          `${at}.label must be one short line with no e-mail address, phone number or GSTIN`,
        );
      if (!KINDS.includes(item.kind as OrganisationKind))
        fail(`${at}.kind must be one of ${KINDS.join(", ")}`);
    });
  }

  if (!isRecord(value.signals)) fail("signals must be an object");
  else
    for (const [name, signal] of Object.entries(value.signals)) {
      const entry = STATEMENT_BY_NAME[name];
      if (!entry || !(SIGNAL_NAMES as readonly string[]).includes(name)) {
        fail(`unknown signal "${name.slice(0, 40)}"`);
        continue;
      }
      if (
        !isRecord(signal) ||
        !["ok", "missing", "truncated"].includes(String(signal.status)) ||
        !Array.isArray(signal.rows) ||
        Object.keys(signal).length !== 2
      ) {
        fail(`${name} must be { status, rows }`);
        continue;
      }
      if (signal.rows.length > MAX_ROWS_PER_SIGNAL)
        fail(`${name} has too many rows`);
      if (signal.status === "missing" && signal.rows.length)
        fail(`${name} is missing but has rows`);
      const dims = new Set(entry.dims);
      const measures = new Set(entry.measures);
      signal.rows.slice(0, MAX_ROWS_PER_SIGNAL).forEach((row, index) => {
        const at = `${name}.rows[${index}]`;
        if (!isRecord(row)) return fail(`${at} is not an object`);
        for (const key of Object.keys(row))
          if (!["org", "day", "dims", "n"].includes(key))
            fail(`${at} has unknown key "${key.slice(0, 30)}"`);
        if (
          row.org !== null &&
          (typeof row.org !== "string" || !UUID_RE.test(row.org))
        )
          fail(`${at}.org must be a UUID or null`);
        if (
          row.day !== null &&
          (typeof row.day !== "string" || !DAY_RE.test(row.day))
        )
          fail(`${at}.day must be YYYY-MM-DD or null`);
        if (!isRecord(row.dims)) fail(`${at}.dims must be an object`);
        else
          for (const [key, code] of Object.entries(row.dims)) {
            if (!dims.has(key))
              fail(`${at}.dims has undeclared key "${key.slice(0, 30)}"`);
            if (typeof code !== "string" || !CODE_RE.test(code))
              fail(`${at}.dims.${key.slice(0, 30)} is not a short code`);
          }
        if (!isRecord(row.n)) fail(`${at}.n must be an object`);
        else
          for (const [key, number] of Object.entries(row.n)) {
            if (!measures.has(key))
              fail(`${at}.n has undeclared key "${key.slice(0, 30)}"`);
            if (
              number !== null &&
              (typeof number !== "number" ||
                !Number.isFinite(number) ||
                number < 0)
            )
              fail(`${at}.n.${key.slice(0, 30)} must be a number or null`);
          }
      });
    }

  return errors.length
    ? { ok: false, errors }
    : { ok: true, snapshot: value as unknown as PulseSnapshot };
}
