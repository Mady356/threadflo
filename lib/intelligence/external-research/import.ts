import { createHash } from "node:crypto";
import {
  EVIDENCE_CLASSES,
  EVIDENCE_TYPES,
  PAGE_ANSWERS,
  RELEVANCE,
  RETRIEVAL_STATUSES,
  RUN_SCHEMA,
  STANCES,
  type CatalogueEntry,
  type EvidenceItem,
  type Retrieval,
  type RunFile,
} from "./contracts";

export class RunFileError extends Error {
  constructor(public problems: string[]) {
    super(`Run file rejected: ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? ` (+${problems.length - 5} more)` : ""}`);
  }
}

const MAX_EVIDENCE = 500;
const MAX_EXCERPT = 280;
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function text(o: Obj, key: string, where: string, problems: string[], opts: { required?: boolean; max?: number } = {}): string | null {
  const v = o[key];
  if (v === undefined || v === null || v === "") {
    if (opts.required) problems.push(`${where}.${key} is required`);
    return null;
  }
  if (typeof v !== "string") {
    problems.push(`${where}.${key} must be text`);
    return null;
  }
  const t = v.trim();
  if (opts.max && t.length > opts.max) problems.push(`${where}.${key} is longer than ${opts.max} characters`);
  return t;
}
function date(o: Obj, key: string, where: string, problems: string[], required: boolean): string | null {
  const v = text(o, key, where, problems, { required });
  if (v && (!DATE.test(v) || Number.isNaN(Date.parse(v)))) {
    problems.push(`${where}.${key} must be an ISO date`);
    return null;
  }
  return v;
}
function count(o: Obj, key: string, where: string, problems: string[]): number | null {
  const v = o[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
    problems.push(`${where}.${key} must be a whole number`);
    return null;
  }
  return v;
}
function oneOf<T extends string>(o: Obj, key: string, allowed: readonly T[], where: string, problems: string[], fallback?: T): T {
  const v = o[key] ?? fallback;
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) {
    problems.push(`${where}.${key} must be one of ${allowed.join(", ")}`);
    return allowed[0];
  }
  return v as T;
}
function link(o: Obj, key: string, where: string, problems: string[], required: boolean): string | null {
  const v = text(o, key, where, problems, { required, max: 2000 });
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
    if (u.username || u.password) throw new Error();
    return u.toString();
  } catch {
    problems.push(`${where}.${key} must be a public http(s) link`);
    return null;
  }
}
const theme = (v: string | null) => (v ? v.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || null : null);

/** Validate and normalise a researcher's run file. Throws RunFileError listing every problem. */
export function parseRunFile(input: unknown): RunFile {
  const p: string[] = [];
  if (!isObj(input)) throw new RunFileError(["The file must be a JSON object"]);
  if (input.schema !== RUN_SCHEMA) p.push(`schema must be "${RUN_SCHEMA}"`);
  const evidence_class = oneOf(input, "evidence_class", EVIDENCE_CLASSES, "file", p);
  const runIn = isObj(input.run) ? input.run : (p.push("run is required"), {} as Obj);
  const run = {
    id: text(runIn, "id", "run", p, { required: true, max: 120 }) || "",
    collected_at: date(runIn, "collected_at", "run", p, true) || "",
    method: text(runIn, "method", "run", p, { required: true, max: 120 }) || "",
    researcher: text(runIn, "researcher", "run", p, { max: 120 }),
    notes: text(runIn, "notes", "run", p, { max: 2000 }),
  };
  if (run.id && !/^[A-Za-z0-9._:-]+$/.test(run.id)) p.push("run.id may contain letters, digits, dot, dash, colon and underscore only");

  const arr = (key: string) => {
    const v = input[key];
    if (v === undefined) return [];
    if (!Array.isArray(v)) {
      p.push(`${key} must be a list`);
      return [];
    }
    return v;
  };

  const catalogue_baseline: CatalogueEntry[] = arr("catalogue_baseline").map((raw, i) => {
    const w = `catalogue_baseline[${i}]`;
    const o = isObj(raw) ? raw : (p.push(`${w} must be an object`), {} as Obj);
    const answers: Record<string, (typeof PAGE_ANSWERS)[number]> = {};
    if (o.answers !== undefined && !isObj(o.answers)) p.push(`${w}.answers must be an object`);
    for (const [k, v] of Object.entries(isObj(o.answers) ? o.answers : {})) {
      const t = theme(k);
      if (!t || typeof v !== "string" || !(PAGE_ANSWERS as readonly string[]).includes(v)) p.push(`${w}.answers.${k} must be one of ${PAGE_ANSWERS.join(", ")}`);
      else answers[t] = v as (typeof PAGE_ANSWERS)[number];
    }
    if (typeof o.verified !== "boolean") p.push(`${w}.verified must be true or false`);
    return {
      product: text(o, "product", w, p, { required: true, max: 200 }) || "",
      url: link(o, "url", w, p, false) ?? undefined,
      checked_at: date(o, "checked_at", w, p, true) || "",
      verified: o.verified === true,
      answers,
      note: text(o, "note", w, p, { max: 500 }) ?? undefined,
    };
  });

  const retrievals: Retrieval[] = arr("retrievals").map((raw, i) => {
    const w = `retrievals[${i}]`;
    const o = isObj(raw) ? raw : (p.push(`${w} must be an object`), {} as Obj);
    const missing = o.missing_fields;
    if (missing !== undefined && (!Array.isArray(missing) || missing.some((m) => typeof m !== "string"))) p.push(`${w}.missing_fields must be a list of field names`);
    const r: Retrieval = {
      source: (text(o, "source", w, p, { required: true, max: 60 }) || "").toLowerCase(),
      query: text(o, "query", w, p, { required: true, max: 300 }) || "",
      status: oneOf(o, "status", RETRIEVAL_STATUSES, w, p),
      hits_returned: count(o, "hits_returned", w, p),
      hits_reviewed: count(o, "hits_reviewed", w, p),
      comments_available: count(o, "comments_available", w, p),
      comments_reviewed: count(o, "comments_reviewed", w, p),
      calls: count(o, "calls", w, p),
      minutes: count(o, "minutes", w, p),
      missing_fields: Array.isArray(missing) ? [...new Set(missing.filter((m): m is string => typeof m === "string"))].sort() : [],
      note: text(o, "note", w, p, { max: 500 }) ?? undefined,
    };
    if (r.hits_reviewed !== null && r.hits_returned !== null && r.hits_reviewed > r.hits_returned) p.push(`${w}.hits_reviewed exceeds hits_returned`);
    if (r.comments_reviewed !== null && r.comments_available !== null && r.comments_reviewed > r.comments_available) p.push(`${w}.comments_reviewed exceeds comments_available`);
    if (r.status === "failed" && r.hits_returned) p.push(`${w} is failed but reports returned hits`);
    return r;
  });

  const rawEvidence = arr("evidence");
  if (rawEvidence.length > MAX_EVIDENCE) p.push(`evidence is limited to ${MAX_EVIDENCE} items per run; split the file`);
  const seen = new Set<string>();
  const evidence: EvidenceItem[] = rawEvidence.slice(0, MAX_EVIDENCE).map((raw, i) => {
    const w = `evidence[${i}]`;
    const o = isObj(raw) ? raw : (p.push(`${w} must be an object`), {} as Obj);
    const id = text(o, "id", w, p, { required: true, max: 120 }) || `#${i}`;
    if (seen.has(id)) p.push(`${w}.id "${id}" is repeated in this file`);
    seen.add(id);
    const rank = count(o, "rank", w, p);
    return {
      id,
      source: (text(o, "source", w, p, { required: true, max: 60 }) || "").toLowerCase(),
      query: text(o, "query", w, p, { max: 300 }),
      rank,
      url: link(o, "url", w, p, true) || "",
      original_url: link(o, "original_url", w, p, false),
      author: text(o, "author", w, p, { max: 200 }),
      collected_at: date(o, "collected_at", w, p, false) || run.collected_at,
      published_at: date(o, "published_at", w, p, false),
      evidence_type: oneOf(o, "evidence_type", EVIDENCE_TYPES, w, p),
      theme: theme(text(o, "theme", w, p, { max: 80 })),
      stance: oneOf(o, "stance", STANCES, w, p, "neutral"),
      relevance: oneOf(o, "relevance", RELEVANCE, w, p),
      relevance_note: text(o, "relevance_note", w, p, { max: 500 }),
      paraphrase: text(o, "paraphrase", w, p, { required: true, max: 500 }) || "",
      excerpt: text(o, "excerpt", w, p, { max: MAX_EXCERPT }),
      geography: text(o, "geography", w, p, { max: 300 }),
    };
  });

  if (p.length) throw new RunFileError(p);
  return { schema: RUN_SCHEMA, evidence_class, run, catalogue_baseline, retrievals, evidence };
}

/** Key order independent JSON so the same content always hashes the same. */
export function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (isObj(value))
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJSON(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
export function contentSha(run: RunFile) {
  return createHash("sha256").update(canonicalJSON(run)).digest("hex");
}
