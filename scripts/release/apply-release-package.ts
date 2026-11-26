/**
 * Controlled, resumable application of an approved release manifest (docs/release/rollout-manifest.json).
 * Replaces `supabase db push`, which is unsafe here: production's history has 16 renamed rows and no rows for
 * 001–089, so the CLI would try to replay files that are already applied.
 *
 * Per file, in one transaction: the observed production envelope (lock/statement timeouts after BEGIN), the
 * unchanged file SQL, and a supabase_migrations.schema_migrations row (version, name, statements=[executed SQL]).
 *
 * Default is a DRY RUN: verifies file hashes, target identity and history, prints the plan, writes nothing.
 * --execute writes. It refuses non-loopback targets unless --authorized-ref=<ref> matches the URL's project ref.
 * Hosted execution requires separate owner authorization (docs/release/PRODUCTION_ROLLOUT_PLAN.md).
 *
 * Usage: RELEASE_DATABASE_URL=... node --import tsx scripts/release/apply-release-package.ts
 *          --phase=<security|forward> [--execute] [--authorized-ref=<ref>] [--statement-timeout=60s] [--lock-timeout=5s]
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";

type Entry = { order: number; phase: "security" | "forward"; file: string; version: string; name: string; sha256: string };
const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const flag = (k: string) => process.argv.includes(`--${k}`);

/** Envelope exactly as observed on production's recorded submissions, then the history insert before COMMIT. */
export function envelope(sql: string, lock: string, statement: string) {
  const timeouts = `set local lock_timeout='${lock}';\nset local statement_timeout='${statement}';\n`;
  const begin = /^\s*begin\s*;\s*$/im, commit = /^\s*commit\s*;\s*$/gim;
  const commits = [...sql.matchAll(commit)];
  if (begin.test(sql) && commits.length === 1) {
    const at = commits[0].index!;
    const body = sql.slice(0, at).replace(begin, (m) => `${m.trimEnd()}\n${timeouts}`);
    return { wrapped: false, executed: body, tail: sql.slice(at) };
  }
  assert(!begin.test(sql) && commits.length === 0, "unsupported transaction shape");
  return { wrapped: true, executed: `begin;\n${timeouts}${sql}\n`, tail: "commit;\n" };
}

async function main() {
  const phase = arg("phase");
  assert(phase === "security" || phase === "forward", "--phase=security|forward");
  const url = new URL(process.env.RELEASE_DATABASE_URL || "");
  const loopback = ["127.0.0.1", "localhost"].includes(url.hostname);
  const ref = /db\.([a-z0-9]{20})\.supabase\.co/.exec(url.hostname)?.[1] || /^postgres\.([a-z0-9]{20})$/.exec(decodeURIComponent(url.username))?.[1] || null;
  const execute = flag("execute");
  if (execute && !loopback) assert(ref && arg("authorized-ref") === ref, `refusing hosted write: --authorized-ref must equal target ref (${ref ?? "unknown"})`);
  const manifest = JSON.parse(await readFile("docs/release/rollout-manifest.json", "utf8"));
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  // Migrations must be exactly the manifest's source commit (docs/tooling may be newer).
  assert.equal(execFileSync("git", ["diff", "--name-only", manifest.sourceCommit, "--", "supabase/migrations"], { encoding: "utf8" }).trim(), "", `supabase/migrations differs from ${manifest.sourceCommit}`);
  const entries: Entry[] = manifest.entries.filter((e: Entry) => e.phase === phase).sort((a: Entry, b: Entry) => a.order - b.order);
  const lock = arg("lock-timeout") || "5s", statement = arg("statement-timeout") || "60s";
  const db = new Client({ connectionString: url.toString(), ssl: loopback ? undefined : { rejectUnauthorized: false } });
  await db.connect();
  try {
    const recorded = new Set((await db.query("select version from supabase_migrations.schema_migrations")).rows.map((r) => r.version));
    const plan: { file: string; action: string }[] = [];
    for (const e of entries) {
      const sql = await readFile(`supabase/migrations/${e.file}`, "utf8");
      assert.equal(createHash("sha256").update(sql).digest("hex"), e.sha256, `${e.file} differs from the manifest`);
      plan.push({ file: e.file, action: recorded.has(e.version) ? "already recorded (skip)" : execute ? "apply" : "would apply" });
    }
    console.log(JSON.stringify({ target: loopback ? `loopback ${url.pathname}` : `ref ${ref}`, phase, execute, lock, statement, sourceCommit: head, files: plan.length, pending: plan.filter((p) => p.action !== "already recorded (skip)").length }));
    if (!execute) { for (const p of plan) console.log(`${p.action}: ${p.file}`); return; }
    for (const e of entries) {
      if (recorded.has(e.version)) continue;
      const sql = await readFile(`supabase/migrations/${e.file}`, "utf8"), env = envelope(sql, lock, statement);
      const started = Date.now();
      try {
        await db.query(env.executed);
        await db.query("insert into supabase_migrations.schema_migrations(version,name,statements,created_by) values($1,$2,$3,$4)",
          [e.version, e.name, [env.executed + env.tail], `threadflo-release ${head.slice(0, 12)}`]);
        await db.query(env.tail);
      } catch (error) {
        await db.query("rollback").catch(() => undefined);
        console.error(`FAILED ${e.file} (rolled back; nothing recorded): ${(error as Error).message}`);
        process.exitCode = 1;
        return;
      }
      console.log(`APPLIED ${e.file} in ${Date.now() - started} ms`);
    }
  } finally { await db.end(); }
}
if (process.argv[1]?.endsWith("apply-release-package.ts")) void main().catch((e) => { console.error(e); process.exitCode = 1; });
