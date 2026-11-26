/**
 * Compare a production catalog (output of the pinned docs/security/security-closeout-catalog.sql) with the
 * migration chain of THIS checkout. Read-only with respect to the target: it only reads the JSON file given.
 *
 * Replays every supabase/migrations file on a fresh, explicitly named loopback database, snapshots the same
 * catalog query after each file, attributes relations/columns/function bodies/policies to the file that
 * introduced or last changed them, then classifies each file against the target catalog.
 *
 * Usage:
 *   THREADFLO_PRODUCTION_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:<port>/threadflo_production_isolated_<name> \
 *   node --import tsx scripts/release/target-migration-analysis.ts <target-catalog.json> <out.json> [closeout.json]
 * The catalog JSON may be the bare `audit` object or a response wrapping `[{"audit":{...}}]`.
 */
import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Client } from "pg";
import { PLATFORM_SCAFFOLD } from "../full-chain-schema.mjs";

type Catalog = { relations: any[]; functions: any[]; policies: any[]; views?: any[]; history?: any[]; defaults?: any[]; extensions?: any[] };
const md5 = (s: unknown) => createHash("md5").update(String(s ?? "")).digest("hex");

export function parseAudit(text: string): Catalog & Record<string, any> {
  let value: any = JSON.parse(text);
  for (let depth = 0; depth < 6; depth++) {
    if (value?.audit) return value.audit;
    if (Array.isArray(value) && value[0]?.audit) return value[0].audit;
    // Catalog query (relations/functions) or closeout query (stock/history).
    if (value && typeof value === "object" && (("relations" in value && "functions" in value) || ("stock" in value && "history" in value))) return value;
    if (value?.content?.[0]?.text) { value = JSON.parse(value.content[0].text); continue; }
    if (typeof value?.result === "string") { const r = value.result; value = JSON.parse(r.slice(r.indexOf("[{"), r.lastIndexOf("}]") + 2)); continue; }
    break;
  }
  throw Error("No catalog audit object found");
}

/** Comparable facts from one catalog. Policies are keyed by table.policy; their body is hashed. */
export function facts(c: Catalog) {
  const relations = new Map<string, string>(), columns = new Map<string, string>(), functions = new Map<string, string>(), policies = new Map<string, string>();
  for (const r of c.relations || []) {
    relations.set(r.name, r.kind);
    for (const col of r.columns || []) columns.set(`${r.name}.${col.name}`, col.type);
  }
  for (const v of c.views || []) { relations.set(v.name, "v"); for (const col of v.columns || []) columns.set(`${v.name}.${col.name}`, col.type); }
  for (const f of c.functions || []) functions.set(f.signature, `${f.bodyMd5}|${f.securityDefiner}|${JSON.stringify(f.config ?? null)}`);
  for (const p of c.policies || []) if (p.schemaname === "public") policies.set(`${p.tablename}.${p.policyname}`, md5(JSON.stringify([p.permissive, p.roles, p.cmd, p.qual, p.with_check])));
  return { relations, columns, functions, policies };
}

export type Item = { kind: "relation" | "column" | "function" | "policy"; key: string; value: string; versions: string[] };
export type Facts = ReturnType<typeof facts>;
export const KINDS = ["relations", "columns", "functions", "policies"] as const;

/** The pinned catalog query, with to_regclass so it also works before the stock views exist. */
export async function catalogQuery() {
  return (await readFile("docs/security/security-closeout-catalog.sql", "utf8")).replace(/'(public\.[a-z_]+)'::regclass/g, "to_regclass('$1')");
}
export async function liveFacts(db: Client, sql?: string) {
  return facts(parseAudit(JSON.stringify((await db.query(sql ?? (await catalogQuery()))).rows[0].audit)));
}
/** Platform stand-ins the replay needs (Supabase roles/defaults/auth/storage/extensions + migration history table). */
export async function prepareEmpty(db: Client) {
  assert.equal((await db.query("select count(*)::int n from pg_tables where schemaname='public'")).rows[0].n, 0, "database must be empty");
  await db.query(PLATFORM_SCAFFOLD);
  await db.query("create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations(version text primary key,statements text[],name text,created_by text,idempotency_key text unique,rollback text[])");
}
/** Apply files in order, recording which catalog keys each file introduced or changed. */
export async function replayChain(db: Client, dir: string, files: string[]) {
  const catalogSql = await catalogQuery();
  const perFile: { file: string; sha256: string; items: Item[] }[] = [];
  const history = new Map<string, string[]>(); // key → every value it ever had, in order
  let prev = await liveFacts(db, catalogSql);
  for (const file of files) {
    let sql = await readFile(`${dir}/${file}`, "utf8");
    const sha256 = createHash("sha256").update(sql).digest("hex");
    if (file.startsWith("016_")) sql = sql.replace(/create extension if not exists vector with schema extensions;/, "");
    await db.query(sql);
    const now = await liveFacts(db, catalogSql);
    const items: Item[] = [];
    for (const kind of KINDS) {
      for (const [key, value] of now[kind]) if (prev[kind].get(key) !== value) {
        const k = `${kind}:${key}`;
        history.set(k, [...(history.get(k) || []), value]);
        items.push({ kind: kind.slice(0, -1) as Item["kind"], key, value, versions: history.get(k)! });
      }
    }
    perFile.push({ file, sha256, items });
    prev = now;
  }
  return { perFile, history, final: prev };
}

/** Per-file state of a target catalog relative to the replayed chain. */
export function classify(perFile: { file: string; sha256: string; items: Item[] }[], history: Map<string, string[]>, t: Facts) {
  return perFile.map(({ file, sha256, items }) => {
    let present = 0, absent = 0, newer = 0, older = 0, differs = 0;
    const detail: string[] = [];
    for (const it of items) {
      const map = t[`${it.kind}s` as "relations"], got = map.get(it.key);
      const all = history.get(`${it.kind}s:${it.key}`) || [];
      if (got === undefined) { absent++; if (detail.length < 8) detail.push(`missing ${it.kind} ${it.key}`); continue; }
      if (it.kind === "relation" || got === it.value) { present++; continue; }
      const at = all.indexOf(got), mine = all.indexOf(it.value);
      if (at > mine) newer++; else if (at >= 0 && at < mine) { older++; if (detail.length < 8) detail.push(`older ${it.kind} ${it.key}`); }
      else { differs++; if (detail.length < 8) detail.push(`different ${it.kind} ${it.key}`); }
    }
    const status = !items.length ? "NO_CATALOG_SIGNAL"
      : absent === items.length ? "MISSING"
      : absent === 0 && older === 0 && differs === 0 ? (newer ? "APPLIED_THEN_SUPERSEDED" : "APPLIED")
      // Only older bodies of functions this file replaces exist: the file itself is not applied.
      : present === 0 && newer === 0 && differs === 0 ? "NOT_APPLIED_REPLACES_EXISTING"
      : "PARTIAL_OR_DRIFT";
    return { file, sha256, status, items: items.length, present, absent, newer, older, differs, detail };
  });
}

async function main() {
  const [targetFile, outFile, closeoutFile] = process.argv.slice(2);
  assert(targetFile && outFile, "usage: <target-catalog.json> <out.json> [closeout.json]");
  const url = new URL(process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "");
  assert(["127.0.0.1", "localhost"].includes(url.hostname) && /^\/threadflo_production_isolated_[a-z0-9_]+$/.test(url.pathname), "fresh isolated loopback database required");
  const target = parseAudit(await readFile(targetFile, "utf8"));
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  try {
    await prepareEmpty(db);
    const files = (await readdir("supabase/migrations")).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    const { perFile, history, final: prev } = await replayChain(db, "supabase/migrations", files);
    const final = prev, t = facts(target);
    const report = classify(perFile, history, t);
    const targetOnly = {
      relations: [...t.relations.keys()].filter((k) => !final.relations.has(k)),
      columns: [...t.columns.keys()].filter((k) => !final.columns.has(k) && final.relations.has(k.split(".")[0])),
      functions: [...t.functions.keys()].filter((k) => !final.functions.has(k)),
      policies: [...t.policies.keys()].filter((k) => !final.policies.has(k)),
    };
    const counts = report.reduce<Record<string, number>>((n, r) => ((n[r.status] = (n[r.status] || 0) + 1), n), {});
    const closeout = closeoutFile ? parseAudit(await readFile(closeoutFile, "utf8")) as any : null;
    await writeFile(outFile, JSON.stringify({
      generatedFrom: { targetCatalog: targetFile, targetCatalogAt: target.at ?? null, closeout: closeoutFile ?? null, closeoutAt: closeout?.at ?? null, files: perFile.length },
      counts, targetHistory: (target.history || []).map((h: any) => ({ version: h.version, name: h.name })), targetOnly, report,
      stock: closeout?.stock ?? null, views: closeout?.views ?? null, candidateRecorded: closeout?.candidateRecorded ?? null,
    }, null, 1));
    console.log(JSON.stringify({ files: perFile.length, counts, targetOnly: Object.fromEntries(Object.entries(targetOnly).map(([k, v]) => [k, v.length])) }));
  } finally { await db.end(); }
}
if (process.argv[1]?.endsWith("target-migration-analysis.ts")) void main().catch((e) => { console.error(e); process.exitCode = 1; });
