import { RawNumber, isPlainObject } from "./json";
import type { AdapterManifest } from "./contract";

export type IdentifierSemantics = NonNullable<AdapterManifest["identifierSemantics"]>;

// Field names that are masked by default wherever they appear. Matched against the last path segment.
const SENSITIVE_NAME = /(^|_|\b)(e?mail|phone|mobile|contact_no|whatsapp|address(_?line\d?)?|street|pin_?code|zip|postal|pan|aadhaa?r|gstin|tax_?id|vat|ifsc|iban|account_?(no|number)|bank_?account|card(_?number)?|cvv|upi|vpa|password|secret|token|api_?key|authorization|cookie|ssn|dob|date_of_birth|first_name|last_name|full_name|customer_name|billing|shipping|ip_?address|latitude|longitude)($|_)/i;
// Values that look personal regardless of field name.
const SENSITIVE_VALUE = [
  /[^\s@]+@[^\s@]+\.[^\s@]+/, // email
  /^\+?\d[\d\s-]{9,14}$/, // phone
  /^[A-Z]{5}\d{4}[A-Z]$/, // PAN
  /^\d{4}\s?\d{4}\s?\d{4}$/, // Aadhaar
  /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, // GSTIN
  /^(?:\d[ -]?){13,19}$/, // card
];

const norm = (path: string) => path.replace(/\[\d*\]/g, "[]");

export function isSensitivePath(path: string, declared: string[] = []) {
  const p = norm(path);
  if (declared.some((d) => p === d || p.startsWith(`${d}.`) || p.startsWith(`${d}[]`))) return true;
  // Any sensitive ancestor (e.g. shipping_address.city) masks the leaf.
  return p.split(".").some((seg) => SENSITIVE_NAME.test(seg.replace(/\[\]$/, "")));
}

const NOT_PERSONAL = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?(Z|[+-]\d{2}:?\d{2})?$/; // ISO dates/times look like phone digits

export function isDeclaredIdentifier(v: unknown, path: string, identifiers: IdentifierSemantics = []): boolean {
  if (typeof v !== "string" && !(v instanceof RawNumber) && !(typeof v === "number" && Number.isSafeInteger(v))) return false;
  const text = v instanceof RawNumber ? v.source : String(v);
  // Only digit/code-like provider identifiers are eligible; declarations cannot exempt arbitrary prose or personal data.
  if (text.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]*$/.test(text)) return false;
  return identifiers.some((id) => {
    if (id.kind !== "provider_id" || norm(path) !== id.path || id.pattern.length > 120 || !id.pattern.startsWith("^") || !id.pattern.endsWith("$")) return false;
    try { return new RegExp(id.pattern).test(text); } catch { return false; }
  });
}

export function isSensitiveValue(v: unknown, path = "", identifiers: IdentifierSemantics = []) {
  const text = typeof v === "string" ? v.trim() : v instanceof RawNumber ? v.source : typeof v === "number" ? String(v) : null;
  if (text === null || NOT_PERSONAL.test(text)) return false;
  if (isMaskedValue(text)) return true;
  if (/^\d+$/.test(text) && isDeclaredIdentifier(v, path, identifiers)) return false;
  return SENSITIVE_VALUE.some((re) => re.test(text));
}

/** Masks one comparison/profile value when its field is sensitive or the value itself looks personal. */
export function redactValue(v: string | null, fieldSensitive: boolean, path = "", identifiers: IdentifierSemantics = []): string | null {
  if (v === null) return v;
  return fieldSensitive || v.split(" | ").some((x) => isSensitiveValue(x, path, identifiers)) ? String(maskScalar(v)) : v;
}

export const isMaskedValue = (value: unknown): boolean => typeof value === "string" && /^‹masked (?:text · [0-9]+ chars|number · [0-9]+ chars|nested value)›$/.test(value);

export function maskScalar(v: unknown): unknown {
  if (v === null || typeof v === "boolean" || isMaskedValue(v)) return v;
  const s = v instanceof RawNumber ? v.source : String(v);
  return `‹masked ${typeof v === "string" ? "text" : "number"} · ${s.length} chars›`;
}

/** A column header or free-form label ("Customer Email", "Mobile No.") that names personal data. */
export function isSensitiveName(name: string) {
  const n = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return n.length > 0 && n.split("_").some((_, i, parts) => parts.slice(i).some((__, j) => SENSITIVE_NAME.test(parts.slice(i, i + j + 1).join("_"))));
}

/** Deep copy with sensitive fields and personal-looking values replaced. Structure, nulls and key presence are preserved. */
export function maskPayload(value: unknown, declared: string[] = [], path = "", identifiers: IdentifierSemantics = []): unknown {
  if (Array.isArray(value)) return value.map((v, i) => maskPayload(v, declared, `${path}[${i}]`, identifiers));
  // Tabular cells ({header, raw, parsed, …}) are sensitive by their column header, not by the generic "raw" key.
  if (isPlainObject(value) && typeof value.header === "string" && "raw" in value && isSensitiveName(value.header))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, ["raw", "parsed", "formula"].includes(k) && v !== null && v !== undefined ? maskScalar(v) : v]));
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskPayload(v, declared, path ? `${path}.${k}` : k, identifiers)]));
  if (value === null || value === undefined) return value;
  if (isSensitivePath(path, declared) || isSensitiveValue(value, path, identifiers)) return maskScalar(value);
  return value;
}

/** A path is sensitive by field name, adapter declaration, or (for tabular cells) by its selected column header. */
export function pathIsSensitive(path: string, declared: string[] = []) {
  const headers = [...path.matchAll(/\[header=([^\]]*)\]/g)].map((m) => m[1]);
  return isSensitivePath(path.replace(/\[[A-Za-z0-9_]+=[^\]]*\]/g, "[]"), declared) || headers.some(isSensitiveName);
}
