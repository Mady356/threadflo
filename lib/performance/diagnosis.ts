/**
 * Performance diagnosis samples. Labels are static operation names. This buffer never stores
 * SQL, request bodies, names, tokens, or merchant records. A random trace id is the only correlation key.
 *
 * Control Room can later read diagnosisReport(). This module does not render a dashboard.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
export const DIAGNOSIS_SCHEMA = "threadflo.perf-diagnosis.v1";

export type PerfArea =
  | "startup" | "purchase" | "sales" | "production" | "inventory" | "item-master"
  | "party-search" | "barcode" | "shopify" | "image" | "auth" | "database" | "job" | "other";

export type PerfPhase =
  | "request" | "authentication" | "database" | "compute" | "serialization"
  | "payload" | "network" | "client" | "interactive" | "job-wait" | "job-run";

export type PerfSample = {
  trace: string;
  area: PerfArea;
  phase: PerfPhase;
  operation: string;
  ms: number;
  bytes?: number;
  queries?: number;
  ok: boolean;
};

const MAX = 500;
const MAX_MS = 24 * 60 * 60 * 1000;
const samples: PerfSample[] = [];
const rejected = { invalid: 0, sensitive: 0, unsampled: 0 };
const traceChoice = new Map<string, boolean>();
const TRACE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function diagnosisEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.THREADFLO_PERF_DIAGNOSIS === "1";
}

export function diagnosisSampleRate(env: NodeJS.ProcessEnv = process.env) {
  const raw = Number(env.THREADFLO_PERF_SAMPLE ?? "1");
  if (!Number.isFinite(raw)) return 1;
  return Math.min(1, Math.max(0, raw));
}

export function resetDiagnosis() {
  samples.length = 0;
  rejected.invalid = 0;
  rejected.sensitive = 0;
  rejected.unsampled = 0;
  traceChoice.clear();
}

function keepTrace(trace: string, rate = diagnosisSampleRate()) {
  const existing = traceChoice.get(trace);
  if (existing !== undefined) return existing;
  const keep = diagnosisEnabled() && (rate >= 1 || Math.random() < rate);
  if (traceChoice.size > 2000) traceChoice.clear();
  traceChoice.set(trace, keep);
  if (!keep) rejected.unsampled += 1;
  return keep;
}

export function acceptTrace(value: unknown) {
  return typeof value === "string" && TRACE.test(value) ? value.toLowerCase() : null;
}

const requestTrace = new AsyncLocalStorage<string>();

/** One generated id for every span and job started while this request is running. */
export function withRequestTrace<T>(trace: string, work: () => Promise<T>) {
  return requestTrace.run(trace, work);
}

export function resolveTrace(value: unknown) {
  return acceptTrace(value) ?? acceptTrace(requestTrace.getStore()) ?? randomUUID();
}

export function areaForOperation(operation: string): PerfArea {
  const name = operation.toLowerCase();
  if (name.startsWith("auth")) return "auth";
  if (name.includes("shopify")) return "shopify";
  if (name.includes("barcode") || name.includes("scanner")) return "barcode";
  if (name.includes("image") || name.includes("photo") || name.includes("asset")) return "image";
  if (name.includes("item-master") || name.includes("master-picker") || name.includes("catalogue")) return "item-master";
  if (name.includes("customer") || name.includes("supplier") || name.includes("party")) return "party-search";
  if (name.includes("inventory") || name.includes("stock")) return "inventory";
  if (name.includes("production")) return "production";
  if (name.includes("sale")) return "sales";
  if (name.includes("purchase")) return "purchase";
  if (name.includes("startup") || name.includes("bootstrap")) return "startup";
  if (name.includes("job")) return "job";
  if (name === "auth" || name === "authorize") return "database";
  return "other";
}

export function phaseForSpan(name: string): PerfPhase {
  const label = name.toLowerCase();
  if (label === "total" || label === "request") return "request";
  if (label.includes("auth")) return "authentication";
  if (label.includes("serial") || label.includes("json") || label.includes("catalogue")) return "serialization";
  if (label.includes("query") || label.includes("rpc") || label.includes("snapshot") || label.includes("db")) return "database";
  if (label.includes("network")) return "network";
  if (label.includes("interactive") || label === "tti") return "interactive";
  if (label.includes("client")) return "client";
  if (label.includes("payload")) return "payload";
  if (label.includes("wait")) return "job-wait";
  if (label.includes("job")) return "job-run";
  return "compute";
}

export function recordSample(sample: PerfSample, rate = diagnosisSampleRate()) {
  const trace = resolveTrace(sample.trace);
  if (!diagnosisEnabled()) return;
  if (!keepTrace(trace, rate)) return;
  if (!Number.isFinite(sample.ms) || sample.ms < 0 || sample.ms > MAX_MS) { rejected.invalid += 1; return; }
  if (sample.operation.length > 80 || /[\s@%]/.test(sample.operation)) { rejected.sensitive += 1; return; }
  if (samples.length >= MAX) samples.shift();
  samples.push({
    trace,
    area: sample.area,
    phase: sample.phase,
    operation: sample.operation,
    ms: sample.ms,
    ...(sample.bytes !== undefined && sample.bytes >= 0 && sample.bytes < 50_000_000 ? { bytes: Math.round(sample.bytes) } : {}),
    ...(sample.queries !== undefined && sample.queries >= 0 && sample.queries < 10_000 ? { queries: Math.round(sample.queries) } : {}),
    ok: sample.ok,
  });
}

export function recordRouteTiming(input: { route: string; trace: string | null; ok: boolean; status: number; timings: { name: string; ms: number }[]; bytes?: number; queries?: number }) {
  const trace = resolveTrace(input.trace);
  for (const span of input.timings) {
    recordSample({
      trace,
      area: areaForOperation(input.route),
      phase: phaseForSpan(span.name),
      operation: `${input.route}.${span.name}`.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80),
      ms: span.ms,
      bytes: span.name === "total" && input.bytes !== undefined ? input.bytes : undefined,
      queries: span.name === "total" && input.queries !== undefined ? input.queries : undefined,
      ok: input.ok && input.status < 500,
    });
  }
}

export function recordJob(input: { name: string; trace: string | null; waitMs: number; runMs: number; ok: boolean; outcome?: "completed" | "failed" | "timeout" | "cancelled" }) {
  const operation = input.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 60);
  const outcome = input.outcome ?? (input.ok ? "completed" : "failed");
  const trace = resolveTrace(input.trace);
  recordSample({ trace, area: "job", phase: "job-wait", operation: `${operation}.wait.${outcome}`, ms: input.waitMs, ok: outcome === "completed" });
  recordSample({ trace, area: "job", phase: "job-run", operation: `${operation}.run.${outcome}`, ms: input.runMs, ok: outcome === "completed" });
}

export function recordClientMarks(input: { trace: unknown; marks: Record<string, unknown> }) {
  const trace = acceptTrace(input.trace);
  if (!trace) return false;
  const allowed: Record<string, PerfPhase> = { network: "network", client: "client", interactive: "interactive", startup: "request" };
  let stored = 0;
  for (const [key, value] of Object.entries(input.marks)) {
    const phase = allowed[key];
    if (!phase || typeof value !== "number") continue;
    recordSample({ trace, area: "startup", phase, operation: `client.${key}`, ms: value, ok: true });
    stored += 1;
  }
  return stored > 0;
}

function quantile(sorted: number[], fraction: number) {
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1));
  return Math.round(sorted[index] * 10) / 10;
}

const SLOW_MS: Partial<Record<PerfPhase, number>> = {
  request: 300, authentication: 80, database: 150, compute: 50, serialization: 40,
  network: 400, client: 100, interactive: 1000, "job-wait": 1000, "job-run": 500,
};

export function diagnosisReport() {
  const groups = new Map<string, PerfSample[]>();
  for (const sample of samples) {
    const key = `${sample.area}:${sample.phase}:${sample.operation}`;
    groups.set(key, [...(groups.get(key) ?? []), sample]);
  }
  const operations = [...groups.entries()].map(([key, rows]) => {
    const times = rows.map(row => row.ms).sort((a, b) => a - b);
    const errors = rows.filter(row => !row.ok).length;
    const phase = rows[0].phase;
    const enough95 = times.length >= 20;
    const enough99 = times.length >= 100;
    const p95 = enough95 ? quantile(times, 0.95) : null;
    return {
      key, area: rows[0].area, phase, operation: rows[0].operation, samples: rows.length,
      p50: quantile(times, 0.5), p95, p99: enough99 ? quantile(times, 0.99) : null,
      errorRate: Math.round((errors / rows.length) * 1000) / 1000,
      bytesP50: quantile(rows.map(row => row.bytes ?? 0).filter(Boolean).sort((a, b) => a - b), 0.5),
      queriesP50: quantile(rows.flatMap(row => row.queries === undefined ? [] : [row.queries]).sort((a, b) => a - b), 0.5),
      queriesKnown: rows.filter(row => row.queries !== undefined).length,
      zeroQuerySamples: rows.filter(row => row.queries === 0).length,
      slow: Boolean(enough95 && p95 !== null && p95 > (SLOW_MS[phase] ?? 300)),
      tail: enough99 ? "reported" : enough95 ? "p99 withheld: fewer than 100 samples" : "p95 and p99 withheld: fewer than 20 samples",
    };
  }).sort((a, b) => (b.p95 ?? b.p50 ?? 0) - (a.p95 ?? a.p50 ?? 0));
  const traces = [...new Set(samples.map(sample => sample.trace))];
  return {
    schema: DIAGNOSIS_SCHEMA,
    enabled: diagnosisEnabled(),
    sampleRate: diagnosisSampleRate(),
    retained: samples.length,
    rejected: { ...rejected },
    retention: "in-process, 500 samples, one decision per trace",
    traces: traces.length,
    operations,
    slow: operations.filter(row => row.slow).map(row => row.operation),
  };
}
