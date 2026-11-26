/**
 * Controlled, resumable application of an approved release manifest (format 2, built by build-manifest.ts from a
 * FRESH target baseline). Replaces `supabase db push`, which would replay 001–104 on production.
 *
 * Before writing anything it checks, in order:
 *   1. manifest file hashes (and, for the real chain, that supabase/migrations equals the manifest source commit);
 *   2. target binding: loopback database name, or hosted host/port/user/ref equal to the manifest AND --authorized-ref,
 *      TLS verify-full with a supplied CA, and a baseline younger than --max-baseline-age-hours;
 *   3. exclusive advisory lock (a second runner exits 4);
 *   4. migration history: baseline rows unchanged, no unknown rows, recorded manifest rows have the approved name,
 *      creator and exact approved SQL representation (envelope included), and form a contiguous prefix;
 *   5. schema: live catalog == baseline catalog + effects of the recorded prefix (any other difference is drift);
 *   6. phase gate: the forward phase requires the security file recorded AND its effective privileges verified.
 * Per file: one transaction = envelope + unchanged SQL + history row. A failure before COMMIT is sent is a confirmed
 * rollback (exit 2). A failure while awaiting COMMIT is UNKNOWN (exit 3); the next run reconciles it via steps 4–5.
 * Default is a dry run. Exit codes: 0 ok, 1 refused, 2 rolled back, 3 commit unknown, 4 concurrent runner.
 *
 * Usage: RELEASE_DATABASE_URL=... node --import tsx scripts/release/apply-release-package.ts --manifest=<file>
 *          --phase=<security|forward> [--execute] [--authorized-ref=<ref> --ca-file=<root.crt>] [--max-baseline-age-hours=24]
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { KINDS, facts, liveFacts, parseAudit, type Facts } from "./target-migration-analysis";

export const ENVELOPE = { lock: "5s", statement: "60s" } as const;
export const STOCK = "public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)";
const CREATOR = "threadflo-release";
const LOCK_KEY = "threadflo-release-package";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export class ReleaseError extends Error {
  constructor(public code: 1 | 2 | 3 | 4, message: string) { super(message); }
}
const refuse = (m: string) => new ReleaseError(1, m);

/** Envelope exactly as observed on production's recorded submissions. `recorded` is the approved representation. */
export function envelope(sql: string, lock: string, statement: string) {
  const timeouts = `set local lock_timeout='${lock}';\nset local statement_timeout='${statement}';\n`;
  const begin = /^\s*begin\s*;\s*$/im, commits = [...sql.matchAll(/^\s*commit\s*;\s*$/gim)];
  if (begin.test(sql) && commits.length === 1) {
    const at = commits[0].index!;
    const executed = sql.slice(0, at).replace(begin, (m) => `${m.trimEnd()}\n${timeouts}`), tail = sql.slice(at);
    return { executed, tail, recorded: executed + tail };
  }
  assert(!begin.test(sql) && commits.length === 0, "unsupported transaction shape");
  const executed = `begin;\n${timeouts}${sql}\n`, tail = "commit;\n";
  return { executed, tail, recorded: executed + tail };
}

export const STOCK_POSTCONDITION = `select to_regprocedure('${STOCK}') is not null
  and not has_function_privilege('anon','${STOCK}','EXECUTE') and not has_function_privilege('authenticated','${STOCK}','EXECUTE')
  and has_function_privilege('service_role','${STOCK}','EXECUTE')
  and not exists (select 1 from (values ('public.stock_by_location_view'),('public.product_current_status_view')) v(n), (values ('anon'),('authenticated')) r(role)
    where to_regclass(v.n) is null or has_table_privilege(r.role, to_regclass(v.n), 'SELECT') or has_any_column_privilege(r.role, to_regclass(v.n), 'SELECT')) ok`;

type Entry = { order: number; phase: "security" | "forward"; file: string; version: string; name: string; sha256: string; recordedSha256: string; items: [string, string, string][] };
export type RunOptions = { manifestPath: string; url: string; phase: "security" | "forward"; execute: boolean; authorizedRef?: string; caFile?: string;
  maxBaselineAgeHours?: number; now?: Date; fault?: string; log?: (line: string) => void };

/** Baseline catalog overlaid with the effects of the given entries, in order. */
export function expectedFacts(baseline: Facts, entries: Entry[]) {
  const out = Object.fromEntries(KINDS.map((k) => [k, new Map(baseline[k])])) as Facts;
  for (const e of entries) for (const [kind, key, value] of e.items) out[`${kind}s` as (typeof KINDS)[number]].set(key, value);
  return out;
}
export function differences(expected: Facts, live: Facts) {
  const out: string[] = [];
  for (const k of KINDS) for (const key of new Set([...expected[k].keys(), ...live[k].keys()]))
    if (expected[k].get(key) !== live[k].get(key)) out.push(`${k.slice(0, -1)} ${key}: expected ${expected[k].get(key) ?? "absent"}, found ${live[k].get(key) ?? "absent"}`);
  return out;
}

export async function run(o: RunOptions) {
  const log = o.log ?? console.log;
  const manifest = JSON.parse(await readFile(o.manifestPath, "utf8"));
  if (manifest.format !== 2) throw refuse("manifest format 2 required (build-manifest.ts)");
  const entries: Entry[] = [...manifest.entries].sort((a, b) => a.order - b.order);
  const dir = manifest.migrationsDir as string;
  const sources = new Map<string, string>();
  for (const e of entries) {
    const sql = await readFile(`${dir}/${e.file}`, "utf8");
    if (sha(sql) !== e.sha256) throw refuse(`${e.file} differs from the manifest`);
    if (sha(envelope(sql, manifest.envelope.lock, manifest.envelope.statement).recorded) !== e.recordedSha256) throw refuse(`${e.file}: approved representation mismatch`);
    sources.set(e.version, sql);
  }
  if (manifest.sourceCommit && dir === "supabase/migrations" &&
      execFileSync("git", ["diff", "--name-only", manifest.sourceCommit, "--", dir], { encoding: "utf8" }).trim())
    throw refuse(`${dir} differs from source commit ${manifest.sourceCommit}`);

  // 2. Target binding and baseline freshness.
  const url = new URL(o.url), loopback = ["127.0.0.1", "localhost"].includes(url.hostname), t = manifest.target;
  let ssl: object | undefined;
  if (loopback) {
    if (!t.loopbackDatabase || url.pathname !== `/${t.loopbackDatabase}`) throw refuse(`target ${url.pathname} is not the manifest's loopback database`);
  } else {
    if (!t.ref) throw refuse("manifest is not bound to a hosted target");
    if (url.hostname !== t.host || Number(url.port || 5432) !== t.port || decodeURIComponent(url.username) !== "postgres" || url.pathname !== `/${t.database}`)
      throw refuse(`target must be the direct connection postgres@${t.host}:${t.port}/${t.database} (no pooler)`);
    // node-postgres lets URL ssl parameters override the explicit `ssl` options below; refuse them so verify-full cannot be weakened.
    const sslParams = [...url.searchParams.keys()].filter((k) => /^ssl/i.test(k) || k === "uselibpqcompat");
    if (sslParams.length) throw refuse(`remove ${sslParams.join(", ")} from the URL; TLS is configured by --ca-file (verify-full)`);
    if (o.authorizedRef !== t.ref) throw refuse(`--authorized-ref must equal the manifest target ${t.ref}`);
    if (!o.caFile) throw refuse("--ca-file (the project's server root certificate) is required for hosted targets");
    ssl = { ca: await readFile(o.caFile, "utf8"), rejectUnauthorized: true, servername: t.host };
    const age = ((o.now ?? new Date()).getTime() - new Date(manifest.baseline.at).getTime()) / 3.6e6;
    if (!(age >= 0 && age <= (o.maxBaselineAgeHours ?? 24))) throw refuse(`baseline from ${manifest.baseline.at} is too old; refresh it`);
  }
  const catalogText = await readFile(manifest.baseline.catalog, "utf8"), closeoutText = await readFile(manifest.baseline.closeout, "utf8");
  if (sha(catalogText) !== manifest.baseline.catalogSha256 || sha(closeoutText) !== manifest.baseline.closeoutSha256) throw refuse("baseline files changed");
  const baseline = facts(parseAudit(catalogText));

  const db = new Client({ connectionString: o.url, ssl });
  // A dropped connection must surface as a failed query (→ rollback / UNKNOWN), not crash the process.
  db.on("error", (error) => log(`connection error: ${error.message}`));
  await db.connect();
  try {
    // 3. One runner at a time (session lock; requires the direct connection, not a transaction pooler).
    if (!(await db.query("select pg_try_advisory_lock(hashtext($1)) ok", [LOCK_KEY])).rows[0].ok) throw new ReleaseError(4, "another release runner holds the lock");

    // 4. History.
    const rows = (await db.query("select version, name, created_by, statements, md5(array_to_string(statements, E'\\n')) joined_md5 from supabase_migrations.schema_migrations order by version")).rows;
    const byVersion = new Map(rows.map((r) => [r.version, r]));
    for (const h of manifest.baseline.history) {
      const r = byVersion.get(h.version);
      if (!r || r.name !== h.name || (h.statementsMd5 && r.joined_md5 !== h.statementsMd5)) throw refuse(`baseline history row ${h.version} ${h.name} changed or disappeared`);
    }
    const known = new Set([...manifest.baseline.history.map((h: any) => h.version), ...entries.map((e) => e.version)]);
    const unknown = rows.filter((r) => !known.has(r.version)).map((r) => `${r.version} ${r.name}`);
    if (unknown.length) throw refuse(`unexpected history rows since the baseline: ${unknown.join(", ")}`);
    const recorded: Entry[] = [];
    for (const e of entries) {
      const r = byVersion.get(e.version);
      if (!r) continue;
      if (r.name !== e.name) throw refuse(`version collision: ${e.version} is recorded as "${r.name}", manifest expects "${e.name}"`);
      if (!String(r.created_by ?? "").startsWith(CREATOR) || r.statements?.length !== 1 || sha(r.statements[0]) !== e.recordedSha256)
        throw refuse(`recorded SQL for ${e.version} ${e.name} is not the approved representation`);
      recorded.push(e);
    }
    if (recorded.some((e, i) => e.order !== i + 1)) throw refuse(`recorded release files are not a contiguous prefix: ${recorded.map((e) => e.order).join(",")}`);

    // 5. Schema drift against baseline + recorded prefix.
    const drift = differences(expectedFacts(baseline, recorded), await liveFacts(db));
    if (drift.length) throw refuse(`schema drift (${drift.length}): ${drift.slice(0, 12).join("; ")}`);

    // 6. Phase gate.
    const security = entries.filter((e) => e.phase === "security");
    if (o.phase === "forward") {
      if (security.some((e) => !byVersion.has(e.version))) throw refuse("forward phase requires the security migration to be recorded first");
      if (!(await db.query(STOCK_POSTCONDITION)).rows[0].ok) throw refuse("security postconditions are not effective (stock function/views still client-accessible)");
    }
    const pending = entries.filter((e) => e.phase === o.phase && !byVersion.has(e.version));
    log(JSON.stringify({ target: loopback ? `loopback ${url.pathname}` : `ref ${t.ref}`, phase: o.phase, execute: o.execute, baselineAt: manifest.baseline.at, recorded: recorded.length, pending: pending.length }));
    if (!o.execute) { for (const e of pending) log(`would apply ${e.order}: ${e.file}`); return { applied: 0, pending: pending.length }; }

    let applied = 0;
    for (const e of pending) {
      const env = envelope(sources.get(e.version)!, manifest.envelope.lock, manifest.envelope.statement), started = Date.now();
      try {
        await db.query(env.executed);
        await db.query("insert into supabase_migrations.schema_migrations(version,name,statements,created_by) values($1,$2,$3,$4)",
          [e.version, e.name, [env.recorded], `${CREATOR} ${String(manifest.sourceCommit ?? "local").slice(0, 12)}`]);
      } catch (error) {
        await db.query("rollback").catch(() => undefined);
        // COMMIT was never sent: the server discards the transaction even if this connection is gone.
        throw new ReleaseError(2, `${e.file} rolled back (COMMIT not sent; nothing recorded): ${(error as Error).message}`);
      }
      if (loopback && o.fault === `before-commit:${e.version}`) {
        const admin = new Client({ connectionString: o.url }); await admin.connect();
        await admin.query("select pg_terminate_backend($1)", [(db as any).processID]); await admin.end();
      }
      try { await db.query(env.tail); } catch (error) {
        throw new ReleaseError(3, `${e.file}: COMMIT outcome UNKNOWN (${(error as Error).message}). Do not retry blindly; rerun to reconcile from history and catalog.`);
      }
      if (loopback && o.fault === `after-commit:${e.version}`) throw new ReleaseError(3, `${e.file}: COMMIT outcome UNKNOWN (simulated lost acknowledgement)`);
      const live = await liveFacts(db), missing = e.items.filter(([kind, key, value]) => live[`${kind}s` as (typeof KINDS)[number]].get(key) !== value);
      if (missing.length) throw refuse(`${e.file} committed but its expected effects differ: ${missing.slice(0, 5).map((m) => m[1]).join(", ")}`);
      if (e.phase === "security" && !(await db.query(STOCK_POSTCONDITION)).rows[0].ok) throw refuse(`${e.file} committed but security postconditions are not effective`);
      applied++;
      log(`APPLIED ${e.order}: ${e.file} in ${Date.now() - started} ms`);
    }
    return { applied, pending: 0 };
  } finally { await db.end().catch(() => undefined); }
}

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
if (process.argv[1]?.endsWith("apply-release-package.ts")) {
  const phase = arg("phase");
  if (phase !== "security" && phase !== "forward") { console.error("--phase=security|forward"); process.exit(1); }
  void run({ manifestPath: arg("manifest") || "docs/release/rollout-manifest.json", url: process.env.RELEASE_DATABASE_URL || "", phase: phase as "security",
    execute: process.argv.includes("--execute"), authorizedRef: arg("authorized-ref"), caFile: arg("ca-file"),
    maxBaselineAgeHours: arg("max-baseline-age-hours") ? Number(arg("max-baseline-age-hours")) : undefined,
    fault: arg("test-fault") /* honoured only for loopback targets (rehearsal) */ })
    .catch((e) => { console.error(`${e instanceof ReleaseError ? ["", "REFUSED", "ROLLED BACK", "UNKNOWN", "CONCURRENT"][e.code] : "ERROR"}: ${e.message}`); process.exitCode = e instanceof ReleaseError ? e.code : 1; });
}
