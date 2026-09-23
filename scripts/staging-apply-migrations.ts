/**
 * Apply supabase/migrations to the STAGING database only.
 *
 * Safety:
 * - Refuses non-staging SATVASEEKR_APP_ENV
 * - Requires DATABASE_URL to contain SATVASEEKR_EXPECTED_DB_HINT
 * - Never drops tables or deletes business data
 *
 * History reconciliation (SQL Editor prior applies):
 * - If schema objects from 001–014 already exist but
 *   public.schema_migration_history is empty/partial, those filenames
 *   are recorded as applied WITHOUT re-running their SQL.
 * - Only pending files (e.g. 015) are executed.
 *
 * Usage:
 *   set -a && source .env.local.staging && set +a
 *   # DATABASE_URL must point at staging Postgres (pooler or direct)
 *   npm run staging:apply-migrations
 *
 * Optional:
 *   STAGING_MIGRATE_RECONCILE=0   # skip auto-reconcile (fail if history empty)
 *   STAGING_MIGRATE_ONLY=015_fix_stock_delta_move.sql
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import pg from "pg";

function loadEnvFile(file: string) {
  try {
    const raw = readFileSync(path.join(process.cwd(), file), "utf8");
    for (const line of raw.split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#") || !t.includes("=")) continue;
      const i = t.indexOf("=");
      const k = t.slice(0, i).trim();
      let v = t.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if ((k.includes("KEY") || k.includes("ANON")) && v.includes("eyJ") && !v.startsWith("eyJ")) v = v.slice(v.indexOf("eyJ"));
      if (!process.env[k]) process.env[k] = v;
    }
  } catch { /* optional */ }
}

function assertStagingDbUrl(url: string) {
  const hint = (process.env.SATVASEEKR_EXPECTED_DB_HINT || "").toLowerCase();
  const app = process.env.SATVASEEKR_APP_ENV || "";
  const lower = url.toLowerCase();
  if (app && app !== "staging" && app !== "development") {
    throw new Error(`Refusing migrate: SATVASEEKR_APP_ENV=${app}`);
  }
  if (!hint || hint === "your_staging_project_ref") {
    throw new Error("SATVASEEKR_EXPECTED_DB_HINT must be the staging project ref");
  }
  if (!lower.includes(hint)) throw new Error(`DATABASE_URL does not contain staging hint ${hint}`);
  if (/(production|prod-db|prod\.)/i.test(url) && !lower.includes(hint)) {
    throw new Error("DATABASE_URL looks production-like and does not match staging hint");
  }
}

/** Filenames that were historically pasted via SQL Editor (001–014). */
const LEGACY_EDITOR_FILES = [
  "001_initial_schema.sql",
  "002_product_os_erp_modules.sql",
  "003_os_first_workflow.sql",
  "004_backend_data_backbone.sql",
  "005_business_native_documents.sql",
  "006_person_passport.sql",
  "007_auth_business_profiles.sql",
  "008_accounting_integrations.sql",
  "009_vision_review.sql",
  "010_owner_decisions.sql",
  "011_ai_conversations.sql",
  "012_operational_cutover.sql",
  "013_demo_seed_snapshots.sql",
  "014_operational_schema_compat.sql",
];

async function schemaLooksLikePost014(client: pg.Client) {
  const { rows } = await client.query<{ ok: boolean }>(`
    select (
      to_regclass('public.business_groups') is not null
      and to_regclass('public.inventory_units') is not null
      and to_regclass('public.operational_idempotency_keys') is not null
      and to_regclass('public.demo_operational_snapshots') is not null
      and exists (
        select 1 from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'apply_stock_delta'
      )
    ) as ok
  `);
  return Boolean(rows[0]?.ok);
}

async function reconcileHistory(client: pg.Client) {
  if (process.env.STAGING_MIGRATE_RECONCILE === "0") {
    return { reconciled: [] as string[], skipped: true as const };
  }
  const ready = await schemaLooksLikePost014(client);
  if (!ready) {
    return { reconciled: [] as string[], skipped: false as const, reason: "schema_not_ready_for_reconcile" };
  }
  const reconciled: string[] = [];
  for (const filename of LEGACY_EDITOR_FILES) {
    const res = await client.query(
      `insert into public.schema_migration_history(filename)
       values ($1)
       on conflict (filename) do nothing
       returning filename`,
      [filename],
    );
    if (res.rowCount && res.rows[0]) reconciled.push(filename);
  }
  return { reconciled, skipped: false as const };
}

async function main() {
  loadEnvFile(".env.local.staging");
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.log(JSON.stringify({
      ok: false,
      blocked: true,
      reason: "missing_DATABASE_URL",
      next: [
        "Add staging Postgres DATABASE_URL to .env.local.staging (Project Settings → Database).",
        "URL must include project ref from SATVASEEKR_EXPECTED_DB_HINT.",
        "Or paste scripts/staging/apply-015-with-reconcile.sql in the staging SQL Editor.",
      ],
    }, null, 2));
    process.exit(2);
  }
  assertStagingDbUrl(databaseUrl);

  const dir = path.join(process.cwd(), "supabase/migrations");
  let files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  const only = process.env.STAGING_MIGRATE_ONLY?.trim();
  if (only) {
    files = files.filter((f) => f === only || f.includes(only));
    if (!files.length) throw new Error(`STAGING_MIGRATE_ONLY matched no files: ${only}`);
  }

  const client = new pg.Client({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    // Confirm we are on the expected staging database (ref in current_database/settings is weak;
    // primarily enforced via DATABASE_URL hint above).
    const dbInfo = await client.query<{ current_database: string }>("select current_database()");
    console.log("target_database", dbInfo.rows[0]?.current_database);

    await client.query(`
      create table if not exists public.schema_migration_history (
        filename text primary key,
        applied_at timestamptz not null default now()
      );
    `);

    const reconcile = await reconcileHistory(client);
    console.log("reconcile", JSON.stringify(reconcile));

    const applied = new Set(
      (await client.query<{ filename: string }>("select filename from public.schema_migration_history")).rows.map((r) => r.filename),
    );

    // If history is still empty and reconcile did not run, refuse to blast 001–014 again.
    if (applied.size === 0 && process.env.STAGING_MIGRATE_RECONCILE === "0") {
      throw new Error("schema_migration_history is empty; enable reconcile or seed history before applying");
    }

    const results: { file: string; status: string }[] = [];
    for (const file of files) {
      if (applied.has(file)) {
        results.push({ file, status: "skipped_already_applied" });
        continue;
      }
      // Extra guard: never re-execute 001–014 if schema already looks post-014
      // (race: history insert missed but objects exist).
      if (LEGACY_EDITOR_FILES.includes(file) && (await schemaLooksLikePost014(client))) {
        await client.query(
          `insert into public.schema_migration_history(filename) values ($1) on conflict do nothing`,
          [file],
        );
        results.push({ file, status: "reconciled_skip_reexecute" });
        console.log("RECONCILE_SKIP", file);
        continue;
      }

      const sql = readFileSync(path.join(dir, file), "utf8");
      try {
        await client.query("begin");
        await client.query(sql);
        await client.query("insert into public.schema_migration_history(filename) values($1)", [file]);
        await client.query("commit");
        results.push({ file, status: "applied" });
        console.log("PASS", file);
      } catch (error) {
        await client.query("rollback");
        const message = error instanceof Error ? error.message : String(error);
        results.push({ file, status: `failed: ${message}` });
        console.log("FAIL", file, message);
        console.log(JSON.stringify({ ok: false, results, reconcile }, null, 2));
        process.exit(1);
      }
    }
    console.log(JSON.stringify({ ok: true, results, reconcile }, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
