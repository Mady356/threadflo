/**
 * Shared normalizer kit. A normalizer restates ONE provider source version as canonical
 * NormalizedRecords (Agent 2 contract 1.0.0). It never merges providers, decides authority,
 * creates stock or sales, or fills a gap with zero. Anything it cannot restate becomes an
 * issue that points back at the immutable source version, so nothing is silently dropped.
 */
import { completeIdentityKey, type IdentityScope } from "../canonical/identity";
import { parseDecimalToMinor, parseIntegerMinor, quantity, type Money, type MoneyBasis, type Quantity } from "../canonical/money";
import { CANONICAL_CONTRACT_VERSION, validateNormalizedRecord, type NormalizedKind, type NormalizedRecord } from "../canonical/normalize";
import { present, type Presence } from "../canonical/presence";
import { canonicalJson, isPlainObject, RawNumber, sha256, type JsonValue } from "../research/json";
import { isMaskedValue } from "../research/sensitive";

/** What the normalizer receives: Connect's evidence_source row joined with its delivery envelope. */
export type SourceEvidence = {
  businessId: string;
  provider: string;
  providerAccountId: string;
  datasetKey: string | null;
  objectType: string;
  nativeId: string;
  identityScope: IdentityScope;
  parentKey: string | null;
  sourceVersionId: string;
  sourceRecordVersion: string | null;
  sourceCreatedAt: string | null;
  sourceUpdatedAt: string | null;
  collectedAt: string;
  completeness: NormalizedRecord["completeness"];
  evidenceQuality: NormalizedRecord["evidenceQuality"];
  /** Synthetic fixtures stay labelled. The canonical enum has no synthetic value, so the record must not use source_native. */
  synthetic: boolean;
  evidenceOrigin?: string | null;
  evidenceGrade?: string | null;
  payload: JsonValue;
};

export type NormalizationIssue = {
  sourceVersionId: string;
  objectType: string;
  nativeId: string;
  normalizerId: string;
  normalizerVersion: string;
  path: string;
  reason: string;
};

export type Normalized = { records: NormalizedRecord[]; issues: NormalizationIssue[] };

export type Normalizer = {
  id: string;
  version: string;
  provider: string;
  objectTypes: string[];
  normalize(source: SourceEvidence, normalizedAt: string): Normalized;
};

export type Obj = Record<string, JsonValue>;
export type Field = { state: "value"; value: JsonValue } | { state: "provider_null" | "missing" | "withheld" };

export function field(parent: unknown, key: string): Field {
  if (!isPlainObject(parent) || !Object.hasOwn(parent, key)) return { state: "missing" };
  const value = (parent as Obj)[key];
  if (value === null) return { state: "provider_null" };
  if (isMaskedValue(value)) return { state: "withheld" };
  return { state: "value", value };
}

export const obj = (value: unknown): Obj | null => (isPlainObject(value) ? (value as Obj) : null);

/** Nodes of a GraphQL connection, or a bare array. Null when the shape is absent. */
export function nodes(value: unknown): Obj[] | null {
  const list = Array.isArray(value) ? value : obj(value) && Array.isArray(obj(value)!.nodes) ? obj(value)!.nodes as JsonValue[] : null;
  return list ? list.filter((item): item is Obj => isPlainObject(item)) : null;
}

export const hasMorePages = (value: unknown) => obj(obj(value)?.pageInfo)?.hasNextPage === true;

export function scalarText(value: JsonValue): string | null {
  if (value instanceof RawNumber) return value.source;
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return null;
}

function absent<T>(f: Field): Presence<T> {
  return f.state === "value" ? { state: "unknown" } : { state: f.state };
}

/** ISO 4217 minor-unit exponents this kit accepts. Others stay unknown rather than guessed. */
const EXPONENT: Record<string, number> = { INR: 2, USD: 2, EUR: 2, GBP: 2, AED: 2, SGD: 2, AUD: 2, CAD: 2, JPY: 0, KWD: 3, BHD: 3 };
export const exponentFor = (currency: string): number | null => EXPONENT[currency] ?? null;

export function epochSecondsToIso(value: JsonValue | undefined): string | null {
  const text = value === undefined ? null : scalarText(value);
  if (!text || !/^\d{1,11}$/.test(text)) return null;
  return new Date(Number(text) * 1000).toISOString().replace(".000Z", "Z");
}

const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
export const utcOrNull = (value: JsonValue | undefined): string | null => (typeof value === "string" && UTC.test(value) ? value : null);

/**
 * Hash of what a normalizer said about the business object, excluding run-time stamps and the evidence
 * pointer. Two source versions that restate the same facts hash equal, so they agree instead of competing.
 */
export function recordHash(record: NormalizedRecord): string {
  const { normalizedAt: _n, collectedAt: _c, sourceVersionId: _v, originalRef: _o, sourceRecordVersion: _r, ...stable } = record;
  return sha256(canonicalJson(stable));
}

/** Per-source-version builder. Every record it emits is validated against Agent 2's contract. */
export function emitter(source: SourceEvidence, normalizer: { id: string; version: string }, normalizedAt: string) {
  const records: NormalizedRecord[] = [];
  const issues: NormalizationIssue[] = [];
  const issue = (path: string, reason: string) => issues.push({
    sourceVersionId: source.sourceVersionId, objectType: source.objectType, nativeId: source.nativeId,
    normalizerId: normalizer.id, normalizerVersion: normalizer.version, path, reason,
  });

  function money(f: Field, currency: string | null, basis: MoneyBasis, path: string, minor = false): Presence<Money> {
    if (f.state !== "value") return absent(f);
    const text = scalarText(f.value);
    if (!currency) { issue(path, "currency_not_stated"); return { state: "unknown" }; }
    const exponent = exponentFor(currency);
    if (exponent == null) { issue(path, `currency_exponent_unknown:${currency}`); return { state: "unknown" }; }
    try {
      if (text == null) throw new Error("not_scalar");
      return present(minor ? parseIntegerMinor(text, currency, exponent, basis) : parseDecimalToMinor(text, currency, exponent, basis));
    } catch (error) {
      issue(path, `money_rejected:${(error as Error).message}`);
      return { state: "unknown" };
    }
  }

  function count(f: Field, unit: string, path: string): Presence<Quantity> {
    if (f.state !== "value") return absent(f);
    const text = scalarText(f.value);
    if (text == null || !/^-?\d+$/.test(text)) { issue(path, "quantity_not_integer"); return { state: "unknown" }; }
    return present(quantity(BigInt(text), 0, unit));
  }

  function text(f: Field): Presence<string> {
    if (f.state !== "value") return absent(f);
    const value = scalarText(f.value);
    return value == null ? { state: "unknown" } : present(value);
  }

  function emit(kind: NormalizedKind, objectType: string, ref: { scope: IdentityScope; externalId: string | null; parentKey?: string | null }, fill: Partial<NormalizedRecord>): NormalizedRecord | null {
    const built = completeIdentityKey({
      businessId: source.businessId, provider: source.provider, providerAccountId: source.providerAccountId, connectionId: null,
      datasetKey: ref.scope === "dataset" ? source.datasetKey : null, objectType, scope: ref.scope,
      parentKey: ref.parentKey ?? null, externalId: ref.externalId,
    });
    if (!built.ok) { issue(objectType, `identity_${built.reason}`); return null; }
    const record: NormalizedRecord = {
      contractVersion: CANONICAL_CONTRACT_VERSION, kind, businessId: source.businessId, provider: source.provider,
      providerAccountId: source.providerAccountId, datasetKey: source.datasetKey, objectType, identity: built.key,
      referencedKeys: [], occurredAt: null, sourceUpdatedAt: source.sourceUpdatedAt, collectedAt: source.collectedAt, normalizedAt,
      sourceVersionId: source.sourceVersionId, sourceRecordVersion: source.sourceRecordVersion,
      normalizerId: normalizer.id, normalizerVersion: normalizer.version, currency: null, timezone: null,
      financialBasis: "unknown", completeness: source.completeness,
      originalRef: { sourceVersionId: source.sourceVersionId }, money: {}, quantity: {}, quantityKind: null,
      ...fill,
      attributes: {
        ...fill.attributes,
        ...(source.synthetic ? { evidence_synthetic: present("true"), evidence_origin: present(source.evidenceOrigin ?? "synthetic_adapter") } : {}),
        ...(!source.synthetic && source.evidenceOrigin ? { evidence_origin: present(source.evidenceOrigin) } : {}),
        ...(source.evidenceGrade ? { evidence_grade: present(source.evidenceGrade) } : {}),
      },
      // After fill: a synthetic fixture must not keep the native merchant grade.
      evidenceQuality: source.synthetic && (fill.evidenceQuality ?? source.evidenceQuality) === "source_native" ? "file_import" : (fill.evidenceQuality ?? source.evidenceQuality),
    };
    const verdict = validateNormalizedRecord(record);
    if (!verdict.ok) { issue(`${objectType}:${ref.externalId}`, `contract_${verdict.reason}`); return null; }
    records.push(record);
    return record;
  }

  return { emit, issue, money, count, text, done: (): Normalized => ({ records, issues }) };
}

export type Emitter = ReturnType<typeof emitter>;
