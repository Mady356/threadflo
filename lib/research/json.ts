import { createHash } from "node:crypto";

/**
 * Lossless JSON for source evidence.
 * A number whose JS value would not print back to its exact source text (large ids, "1.50",
 * "1e3", high-precision money) is kept as RawNumber holding the original digits.
 */
export class RawNumber {
  constructor(readonly source: string) {}
}
export type JsonValue = null | boolean | number | string | RawNumber | JsonValue[] | { [key: string]: JsonValue };

export function parseLossless(text: string): JsonValue {
  // Node 22 exposes the source text of each primitive to the reviver (TC39 JSON.parse source access).
  return JSON.parse(text, function (_key, value, context?: { source?: string }) {
    // Unsafe integers stay RawNumber even when they happen to round-trip, so no consumer does arithmetic on them.
    if (typeof value === "number" && context?.source !== undefined && (String(value) !== context.source || !Number.isSafeInteger(value) && Number.isInteger(value))) return new RawNumber(context.source);
    return value;
  }) as JsonValue;
}

/**
 * Canonical form used for hashing: object keys sorted by UTF-16 code unit, no whitespace,
 * numbers as their source text, strings JSON-escaped. Arrays keep source order.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (value instanceof RawNumber) return value.source;
  switch (typeof value) {
    case "string": return JSON.stringify(value);
    case "boolean": return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError("non-finite number in source payload");
      return JSON.stringify(value);
    case "bigint": return value.toString();
    case "object": {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
      if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new TypeError("source payloads must be plain JSON values");
      const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
    }
    default: throw new TypeError(`unsupported value in source payload: ${typeof value}`);
  }
}

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export const payloadHash = (value: unknown) => sha256(canonicalJson(value));

/** Client-safe form: RawNumber becomes {"$rawNumber": "..."} so browsers never round it. */
export function toClientJson(value: unknown): unknown {
  if (value instanceof RawNumber) return { $rawNumber: value.source };
  if (Array.isArray(value)) return value.map(toClientJson);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toClientJson(v)]));
  return value;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof RawNumber);

/** Leaf paths that differ between two payloads, including added/removed keys. Bounded. */
export function changedPaths(before: unknown, after: unknown, limit = 200): string[] {
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, path: string) => {
    if (out.length >= limit) return;
    if (isObj(a) && isObj(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const p = path ? `${path}.${k}` : k;
        if (!(k in a)) out.push(`+${p}`);
        else if (!(k in b)) out.push(`-${p}`);
        else walk(a[k], b[k], p);
      }
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const p = `${path}[${i}]`;
        if (i >= a.length) out.push(`+${p}`);
        else if (i >= b.length) out.push(`-${p}`);
        else walk(a[i], b[i], p);
      }
      return;
    }
    if (canonicalJson(a) !== canonicalJson(b)) out.push(path || "$");
  };
  walk(before, after, "");
  return out;
}

export function getPath(value: unknown, path: string): unknown[] {
  // Dot path with [] meaning "every element" and [field=value] selecting elements. Returns every value reached (empty when absent).
  let current: unknown[] = [value];
  for (const part of path.split(".")) {
    // "cells[header=SKU]": array elements whose field equals the given text (column selection in tabular rows).
    const sel = /^([^[\]]*)\[([A-Za-z0-9_]+)=([^\]]*)\]$/.exec(part);
    const many = part.endsWith("[]") || !!sel;
    const key = sel ? sel[1] : many ? part.slice(0, -2) : part;
    const next: unknown[] = [];
    for (const c of current) {
      const v = key === "" ? c : isObj(c) && key in c ? c[key] : undefined;
      if (v === undefined) continue;
      if (!many) next.push(v);
      else if (Array.isArray(v)) next.push(...(sel ? v.filter((el) => isObj(el) && String(el[sel[2]] ?? "") === sel[3]) : v));
    }
    current = next;
  }
  return current;
}

export const isPlainObject = isObj;
