/**
 * Ledger-shaped records for read/propose-only HQ agents.
 *
 * An agent never writes. It returns `record_output` command inputs that a
 * founder-authorized session can later submit through the existing scoped tool
 * path (lib/living-map/scoped-mcp.mjs → scoped-session-service.ts). The limits
 * here mirror that path so a proposal is accepted unchanged:
 *   - id / key: UUID v4 (component-notes.ts `validNoteId`)
 *   - title ≤ 100, summary ≤ 900, source an https URL ≤ 500 or null
 *   - no control characters (scoped-session-schema.ts `short`)
 *   - no private material (phase2/profiles.mjs `containsPrivateMaterial`)
 * Text from a source (PR titles, branch names, provider messages) is data. It is
 * shortened and redacted here and never changes a finding's status.
 */
import { createHash } from "node:crypto";

export type Caveat = { code: string; detail: string };

export type RecordOutputProposal = {
  tool: "record_output";
  /** The command key and output id are the same deterministic UUID, so a retry is idempotent. */
  key: string;
  input: {
    id: string;
    component: string;
    title: string;
    summary: string;
    source: string | null;
  };
  requiresFounderReview: true;
  authorizedActions: [];
};

/** Kept identical to scripts/engineering-control-plane/phase2/profiles.mjs (asserted in tests). */
export const privateMaterial =
  /(?:\/Users\/|\/private\/|\/home\/|\/var\/folders\/|\/tmp\/|sk-[A-Za-z0-9_-]{24,}|eyJ[A-Za-z0-9_-]{12,}\.)/;
const privateMaterialGlobal = new RegExp(privateMaterial.source, "g");
// eslint-disable-next-line no-control-regex
const controlCharacters = /[\u0000-\u001f\u007f]/g;

/** A registered Living Map node that exists today; the caller may pass another writable one. */
export const DEFAULT_COMPONENT = "infra:threadflo";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([k, v]) => [k, canonical(v)]));
  }
  return value;
}

export function stableHash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

/** UUID v4 layout derived from a hash, as scoped-mcp.mjs derives its submission key. */
export function deterministicUuid(namespace: string, key: string): string {
  const hex = createHash("sha256").update(`${namespace}:${key}`).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "4" + hex.slice(13, 16),
    "8" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** Untrusted text → one plain line, bounded, with private-looking material redacted. */
export function quoteData(value: unknown, max = 80): string {
  if (typeof value !== "string") return "";
  const line = value
    .replace(controlCharacters, " ")
    .replace(privateMaterialGlobal, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? line.slice(0, max - 1) + "…" : line;
}

function bounded(text: string, max: number): string {
  const clean = quoteData(text, max);
  return clean || "(empty)";
}

function httpsSource(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (url.href.length > 500 || privateMaterial.test(url.href)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function outputProposal(args: {
  namespace: string;
  caseKey: string;
  revision: string;
  component?: string;
  title: string;
  summary: string;
  source?: string | null;
}): RecordOutputProposal {
  // A new evidence revision gets a new id; the same revision always maps to the same id.
  const id = deterministicUuid(
    args.namespace,
    `${args.caseKey}@${args.revision}`,
  );
  return {
    tool: "record_output",
    key: id,
    input: {
      id,
      component: args.component ?? DEFAULT_COMPONENT,
      title: bounded(args.title, 100),
      summary: bounded(args.summary, 900),
      source: httpsSource(args.source),
    },
    requiresFounderReview: true,
    authorizedActions: [],
  };
}

export function shortSha(sha: string | null | undefined): string {
  return typeof sha === "string" && /^[0-9a-f]{7,40}$/.test(sha)
    ? sha.slice(0, 7)
    : "unknown";
}

export function isSha(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

export function hoursBetween(earlier: string, later: string): number | null {
  const a = Date.parse(earlier);
  const b = Date.parse(later);
  return Number.isFinite(a) && Number.isFinite(b) ? (b - a) / 3_600_000 : null;
}
