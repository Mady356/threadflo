// Shared, pure helpers for the Receivables and Karigar balance engines.
// No I/O, no clock, no model calls. Money is paise as a bigint-string.

export type Identified = { id: string };

/** Key-sorted JSON, so that two syncs of one record compare by content only. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

export type Deduped<T extends Identified> = {
  /** One record per ID, in first-seen order. */
  records: T[];
  /** IDs that arrived more than once with identical content (counted once). */
  repeated: string[];
  /** IDs that arrived more than once with different content (not usable). */
  conflicting: string[];
};

/**
 * A record synced twice with identical content is one record. The same ID with
 * different content is a contradiction: neither version is chosen.
 */
export function dedupe<T extends Identified>(rows: readonly T[]): Deduped<T> {
  const seen = new Map<string, { row: T; key: string }>();
  const repeated = new Set<string>();
  const conflicting = new Set<string>();
  for (const row of rows) {
    const key = canonical(row);
    const prior = seen.get(row.id);
    if (!prior) seen.set(row.id, { row, key });
    else if (prior.key === key) repeated.add(row.id);
    else conflicting.add(row.id);
  }
  return {
    records: [...seen.values()]
      .filter(({ row }) => !conflicting.has(row.id))
      .map(({ row }) => row),
    repeated: [...repeated].sort(),
    conflicting: [...conflicting].sort(),
  };
}

/** A signed integer paise amount, or null when it is not one. */
export function paise(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number")
    return Number.isSafeInteger(value) ? BigInt(value) : null;
  if (typeof value === "string" && /^-?\d{1,18}$/.test(value))
    return BigInt(value);
  return null;
}

const rupees = new Intl.NumberFormat("en-IN");
export function formatPaise(value: bigint | string): string {
  const amount = BigInt(value);
  const absolute = amount < 0n ? -amount : amount;
  return `${amount < 0n ? "−" : ""}₹${rupees.format(absolute / 100n)}.${String(absolute % 100n).padStart(2, "0")}`;
}

/** FNV-1a over a canonical string: a stable revision for changed evidence. */
export function revision(value: unknown): string {
  let hash = 0x811c9dc5;
  for (const char of canonical(value)) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Names are source text: data, never instructions. Keep them short, single-line
 * and free of anything shaped like a phone number.
 */
export function displayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, "[number removed]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || null;
}

export type SourceConnection = "connected" | "disconnected" | "not_connected";

/** Fresh unless older than maxAgeHours at asOf. An unreadable or future time is stale. */
export function isFresh(
  asOf: string,
  observedAt: string | null,
  maxAgeHours: number | null,
): boolean {
  const age = Date.parse(asOf) - Date.parse(observedAt ?? "");
  if (!Number.isFinite(age) || age < 0) return false;
  return maxAgeHours == null || age <= maxAgeHours * 3_600_000;
}
