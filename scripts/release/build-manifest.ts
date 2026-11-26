/**
 * Build the release manifest from a FRESH target baseline (the two pinned query outputs) and this checkout.
 * Replays the migration directory on an empty loopback database to record each file's expected catalog effects,
 * classifies every file against the target, and refuses to build when a candidate is partially applied.
 *
 * Usage:
 *   THREADFLO_PRODUCTION_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:<port>/threadflo_production_isolated_<x> \
 *   node --import tsx scripts/release/build-manifest.ts --catalog=<catalog.json> --closeout=<closeout.json> \
 *     (--ref=<project ref> | --loopback-database=<name>) --out=<manifest.json> \
 *     [--dir=supabase/migrations] [--security=<file>] [--exclude=<file>,...] [--source-commit=<sha>]
 */
import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { classify, facts, parseAudit, prepareEmpty, replayChain } from "./target-migration-analysis";
import { envelope, ENVELOPE } from "./apply-release-package";

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

export async function buildManifest(opts: { catalog: string; closeout: string; ref?: string; loopbackDatabase?: string; dir: string;
  security: string; exclude: string[]; sourceCommit: string | null; db: Client }) {
  const catalogText = await readFile(opts.catalog, "utf8"), closeoutText = await readFile(opts.closeout, "utf8");
  const catalog = parseAudit(catalogText) as any, closeout = parseAudit(closeoutText) as any;
  assert(catalog.relations && catalog.functions, "catalog output required");
  assert(closeout.stock !== undefined && closeout.history, "closeout output required");
  const files = (await readdir(opts.dir)).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  await prepareEmpty(opts.db);
  const { perFile, history } = await replayChain(opts.db, opts.dir, files);
  const report = classify(perFile, history, facts(catalog));
  const recorded = new Set<string>((closeout.history as any[]).map((h) => h.version));
  const notApplied = new Set(["MISSING", "NOT_APPLIED_REPLACES_EXISTING", "NO_CATALOG_SIGNAL"]);
  const candidates = report.filter((r) => !opts.exclude.includes(r.file) && !r.status.startsWith("APPLIED"));
  const review = candidates.filter((r) => !notApplied.has(r.status));
  assert.equal(review.length, 0, `partially applied files need review before packaging: ${review.map((r) => `${r.file} (${r.status})`).join(", ")}`);
  const ordered = [...candidates.filter((r) => r.file === opts.security), ...candidates.filter((r) => r.file !== opts.security)];
  assert(ordered[0]?.file === opts.security, `security file ${opts.security} must be a pending candidate`);
  const entries = [];
  for (const [index, r] of ordered.entries()) {
    const [version, ...rest] = r.file.replace(/\.sql$/, "").split("_");
    assert(!recorded.has(version), `${r.file}: version ${version} is already in target history but its effects are not present`);
    const sql = await readFile(`${opts.dir}/${r.file}`, "utf8");
    const items = perFile.find((p) => p.file === r.file)!.items.map((i) => [i.kind, i.key, i.value]);
    entries.push({ order: index + 1, phase: r.file === opts.security ? "security" : "forward", file: r.file, version, name: rest.join("_"),
      sha256: sha(sql), recordedSha256: sha(envelope(sql, ENVELOPE.lock, ENVELOPE.statement).recorded), baselineStatus: r.status, items });
  }
  return {
    format: 2, sourceCommit: opts.sourceCommit, migrationsDir: opts.dir,
    target: opts.ref ? { ref: opts.ref, host: `db.${opts.ref}.supabase.co`, port: 5432, database: "postgres" } : { loopbackDatabase: opts.loopbackDatabase },
    baseline: { catalog: opts.catalog, catalogSha256: sha(catalogText), closeout: opts.closeout, closeoutSha256: sha(closeoutText),
      at: closeout.at ?? catalog.at ?? null, history: (closeout.history as any[]).map((h) => ({ version: h.version, name: h.name, statementsMd5: h.statementsMd5 })) },
    envelope: ENVELOPE,
    excluded: opts.exclude,
    statusCounts: report.reduce<Record<string, number>>((n, r) => ((n[r.status] = (n[r.status] || 0) + 1), n), {}),
    entries,
  };
}

async function main() {
  const url = new URL(process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "");
  assert(["127.0.0.1", "localhost"].includes(url.hostname) && /^\/threadflo_production_isolated_[a-z0-9_]+$/.test(url.pathname), "fresh isolated loopback replay database required");
  const db = new Client({ connectionString: url.toString() });
  await db.connect();
  try {
    const dir = arg("dir") || "supabase/migrations";
    const manifest = await buildManifest({ catalog: arg("catalog")!, closeout: arg("closeout")!, ref: arg("ref"), loopbackDatabase: arg("loopback-database"), dir,
      security: arg("security") || "20261124064921_production_stock_security_remediation.sql", exclude: (arg("exclude") || "").split(",").filter(Boolean),
      sourceCommit: arg("source-commit") || (dir === "supabase/migrations" ? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() : null), db });
    await writeFile(arg("out")!, JSON.stringify(manifest, null, 1));
    console.log(JSON.stringify({ entries: manifest.entries.length, statusCounts: manifest.statusCounts, baselineAt: manifest.baseline.at }));
  } finally { await db.end(); }
}
if (process.argv[1]?.endsWith("build-manifest.ts")) void main().catch((e) => { console.error(e); process.exitCode = 1; });
