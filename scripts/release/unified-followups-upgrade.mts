/**
 * Upgrade rehearsal for the unified follow-up candidate (#124 + #127, #130, #131, #115, #123, #121, #122, #116).
 *
 * Each step runs on its own empty loopback database:
 *   fresh  Fresh install of this checkout's whole chain.
 *   p225   Modelled hosted staging: #106's 223 files, then the two pilot files recorded after the archive
 *          (20261212083404 visual readiness, 20261212130000 cap worker lane), then every remaining file of
 *          this checkout in filename order. 20261212090000 and 20261212100000 sort before the worker lane;
 *          that out-of-order pair was already documented by #124.
 *   u227   #124's tip (227 files), then the files this candidate adds, in filename order.
 * Then: every step ends with the same ledger, and schema dumps (including ACLs) are identical.
 *
 *   THREADFLO_UPGRADE_ADMIN_URL=postgres://postgres@127.0.0.1:55497/postgres \
 *   node --import tsx scripts/release/unified-followups-upgrade.mts [--base223=<ref>] [--base227=<ref>]
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { applyFullChain } from "../full-chain-schema.mjs";

const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] || d;
const base223 = arg("base223", "origin/codex/founder-staging-1211");
const base227 = arg("base227", "origin/codex/threadflo-unified-integration");
const PILOT = ["20261212083404_visual_classification_readiness.sql", "20261212130000_cap_classification_worker_lane.sql"];
const admin = new URL(process.env.THREADFLO_UPGRADE_ADMIN_URL || "");
assert(["127.0.0.1", "localhost"].includes(admin.hostname), "loopback PostgreSQL required");
const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 64 << 20 });
const urlFor = (name: string) => Object.assign(new URL(admin), { pathname: "/" + name }).toString();
const isMigration = (f: string) => /^\d+_.*\.sql$/.test(f);

async function fresh(name: string) {
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`drop database if exists ${name} with (force)`);
  await c.query(`create database ${name}`);
  await c.end();
  const db = new pg.Client({ connectionString: urlFor(name) });
  await db.connect();
  db.on("notice", () => {});
  return db;
}

const filesAt = (ref: string) => git("ls-tree", "--name-only", ref, "supabase/migrations/").trim().split("\n")
  .map((p) => p.split("/").pop()!).filter(isMigration).sort();

async function rootWith(files: { name: string; sql: string }[]) {
  const root = await mkdtemp(join(tmpdir(), "threadflo-followups-"));
  await mkdir(join(root, "supabase/migrations"), { recursive: true });
  for (const f of files) await writeFile(join(root, "supabase/migrations", f.name), f.sql);
  return root;
}

async function applyEach(db: pg.Client, files: string[]) {
  for (const f of files) {
    try { await db.query(await readFile(`supabase/migrations/${f}`, "utf8")); }
    catch (e) { throw Error(`${f}: ${e instanceof Error ? e.message : e}`); }
  }
}

function dump(name: string) {
  const raw = execFileSync("pg_dump", ["--schema-only", "--no-owner", urlFor(name)], { encoding: "utf8", maxBuffer: 256 << 20 });
  return raw.split("\n").filter((l) => !l.startsWith("--") && !l.startsWith("\\restrict") && !l.startsWith("\\unrestrict") && l.trim()).join("\n");
}

const results: Record<string, unknown> = {};
const current = (await readdir("supabase/migrations")).filter(isMigration).sort();

// fresh
{
  const db = await fresh("tf_followups_fresh");
  const t = Date.now();
  await applyFullChain(db, {});
  results.fresh = { files: current.length, seconds: (Date.now() - t) / 1000 };
  await db.end();
}

// p225: modelled hosted staging
{
  const base = filesAt(base223);
  assert.equal(base.length, 223, `expected 223 files at ${base223}, found ${base.length}`);
  const seed = [
    ...base.map((name) => ({ name, sql: git("show", `${base223}:supabase/migrations/${name}`) })),
    ...await Promise.all(PILOT.map(async (name) => ({ name, sql: await readFile(`supabase/migrations/${name}`, "utf8") }))),
  ];
  const root = await rootWith(seed);
  const db = await fresh("tf_followups_p225");
  await applyFullChain(db, { root });
  const have = new Set(seed.map((s) => s.name));
  const pending = current.filter((f) => !have.has(f));
  const t = Date.now();
  await applyEach(db, pending);
  results.p225 = { baseline: seed.length, applied: pending, seconds: (Date.now() - t) / 1000 };
  await db.end();
}

// u227: #124 tip, then this candidate's additions
{
  const base = filesAt(base227);
  const root = await rootWith(base.map((name) => ({ name, sql: git("show", `${base227}:supabase/migrations/${name}`) })));
  const db = await fresh("tf_followups_u227");
  await applyFullChain(db, { root });
  const have = new Set(base);
  const pending = current.filter((f) => !have.has(f));
  for (const f of base) assert.equal(git("show", `${base227}:supabase/migrations/${f}`), await readFile(`supabase/migrations/${f}`, "utf8"), `${f} differs from ${base227}`);
  const t = Date.now();
  await applyEach(db, pending);
  results.u227 = { baseline: base.length, unchangedBaselineFiles: true, applied: pending, seconds: (Date.now() - t) / 1000 };
  await db.end();
}

const dumps = { fresh: dump("tf_followups_fresh"), p225: dump("tf_followups_p225"), u227: dump("tf_followups_u227") };
for (const k of ["p225", "u227"] as const) {
  if (dumps[k] !== dumps.fresh) {
    const a = new Set(dumps.fresh.split("\n")); const b = new Set(dumps[k].split("\n"));
    const onlyFresh = [...a].filter((l) => !b.has(l)).slice(0, 20); const onlyK = [...b].filter((l) => !a.has(l)).slice(0, 20);
    console.error(JSON.stringify({ mismatch: k, onlyFresh, [`only_${k}`]: onlyK }, null, 2));
    results[`${k}_parity`] = false;
  } else results[`${k}_parity`] = true;
}
results.schemaLines = dumps.fresh.split("\n").length;
console.log(JSON.stringify(results, null, 2));
assert(results.p225_parity && results.u227_parity, "schema parity failed");
