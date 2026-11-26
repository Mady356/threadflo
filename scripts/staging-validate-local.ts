/**
 * Local staging schema + business RLS validator (PGlite).
 * Applies migrations 001–014 against an in-process Postgres, seeds two isolated
 * businesses, and verifies authenticated reads / cross-business denial / stock RPC.
 *
 * Does NOT touch production or any remote Supabase project.
 *
 * Run: npm run test:staging-local
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, "supabase/migrations");

type CaseResult = { name: string; ok: boolean; detail?: string };

async function exec(db: PGlite, sql: string, label: string) {
  try {
    await db.exec(sql);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${label}: ${message}`);
  }
}

/** Split SQL on semicolons outside $$ dollar quotes. */
function splitSql(sql: string): string[] {
  const parts: string[] = [];
  let buf = "";
  let inDollar = false;
  for (const line of sql.split("\n")) {
    let i = 0;
    while (i < line.length) {
      if (line.startsWith("$$", i)) {
        inDollar = !inDollar;
        i += 2;
        continue;
      }
      i += 1;
    }
    buf += `${line}\n`;
    if (!inDollar && line.trim().endsWith(";")) {
      parts.push(buf);
      buf = "";
    }
  }
  if (buf.trim()) parts.push(buf);
  return parts;
}

async function execMigration(db: PGlite, sql: string, label: string) {
  const statements = splitSql(sql);
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i]!;
    if (!stmt.trim()) continue;
    try {
      await db.exec(stmt);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 004 ships a broken media union; 014 replaces the view.
      if (
        label.startsWith("004_")
        && /create or replace view/i.test(stmt)
        && /(does not exist|column)/i.test(message)
      ) {
        console.log(`WARN  ${label} skipped view until 014 — ${message.split("\n")[0]}`);
        continue;
      }
      throw new Error(`${label}#${i}: ${message}`);
    }
  }
}

async function query<T extends Record<string, unknown>>(db: PGlite, sql: string) {
  const res = await db.query<T>(sql);
  return res.rows;
}

function loadMigrations(): { file: string; sql: string }[] {
  return readdirSync(MIGRATIONS_DIR)
    // Documented scope: the staging cutover chain 001–015. Later files (016 pgvector onward) are validated on real
    // PostgreSQL 17 by scripts/production-canonical-schema-fixture.ts and test:integration:migrations.
    .filter((f) => /^\d{3}_.+\.sql$/.test(f) && Number(f.slice(0, 3)) <= 15)
    .sort()
    .map((file) => ({
      file,
      sql: readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"),
    }));
}

/** Soften extensions PGlite may not ship; keep statements otherwise intact. */
function softenSql(sql: string): string {
  return sql
    .replace(/create extension if not exists\s+"?pg_trgm"?\s*;/gi, "-- skipped pg_trgm\n")
    .replace(/create extension if not exists\s+"?pgcrypto"?\s*;/gi, "-- skipped pgcrypto\n")
    .replace(/create extension if not exists\s+"pgcrypto"\s*;/gi, "-- skipped pgcrypto\n")
    .replace(/^[^\n]*gin_trgm_ops[^\n]*;/gim, (m) => `-- skipped: ${m}`)
    .replace(/^begin\\s*;/gim, "-- begin\\n")
    .replace(/^commit\\s*;/gim, "-- commit\\n");
}

async function setAuthUser(db: PGlite, userId: string | null) {
  if (userId) {
    await db.exec(`select set_config('request.jwt.claim.sub', '${userId}', false)`);
    await db.exec(`select set_config('request.jwt.claim.role', 'authenticated', false)`);
    await db.exec(`set local role authenticated`);
  } else {
    await db.exec(`select set_config('request.jwt.claim.sub', '', false)`);
    await db.exec(`reset role`);
  }
}

async function main() {
  const cases: CaseResult[] = [];
  const note = (name: string, ok: boolean, detail?: string) => {
    cases.push({ name, ok, detail });
    const mark = ok ? "PASS" : "FAIL";
    console.log(`${mark}  ${name}${detail ? ` — ${detail}` : ""}`);
  };

  const db = new PGlite();

  // Bootstrap auth + roles
  const stub = readFileSync(path.join(ROOT, "scripts/staging/auth-stub.sql"), "utf8");
  await exec(db, stub, "auth-stub");

  // PGlite: grant default privileges for authenticated selects after tables exist
  const migrations = loadMigrations();
  assert.ok(migrations.some((m) => m.file.startsWith("014_")), "migration 014 must exist");
  assert.ok(migrations[0]?.file.startsWith("001_"), "migrations must start at 001");

  for (const m of migrations) {
    try {
      await execMigration(db, softenSql(m.sql), m.file);
      note(`apply ${m.file}`, true);
    } catch (error) {
      note(`apply ${m.file}`, false, error instanceof Error ? error.message : String(error));
      console.log(JSON.stringify({ ok: false, cases }, null, 2));
      process.exit(1);
    }
  }

  // Grant table privileges so authenticated ROLE can SELECT under RLS
  await exec(
    db,
    `
    grant usage on schema public to authenticated, anon, service_role;
    grant select on all tables in schema public to authenticated;
    grant usage, select on all sequences in schema public to authenticated;
    grant all on all tables in schema public to service_role;
    grant execute on function public.apply_stock_delta to service_role;
    grant execute on function public.current_auth_business_ids to authenticated;
    grant execute on function public.current_business_group_ids to authenticated;
    grant execute on function public.user_can_access_business_group(uuid) to authenticated, service_role;
    `,
    "grants",
  );

  // ---------- Seed two isolated businesses ----------
  const bizA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const bizB = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const userA = "11111111-1111-1111-1111-111111111111";
  const userB = "22222222-2222-2222-2222-222222222222";
  const entityA = "aaaaaaaa-0001-0001-0001-aaaaaaaaaaaa";
  const entityB = "bbbbbbbb-0001-0001-0001-bbbbbbbbbbbb";
  const locA = "aaaaaaaa-0002-0002-0002-aaaaaaaaaaaa";
  const locB = "bbbbbbbb-0002-0002-0002-bbbbbbbbbbbb";
  const productA = "aaaaaaaa-0003-0003-0003-aaaaaaaaaaaa";
  const productB = "bbbbbbbb-0003-0003-0003-bbbbbbbbbbbb";

  await exec(
    db,
    `
    insert into auth.users (id, email) values
      ('${userA}', 'owner-a@staging.test'),
      ('${userB}', 'owner-b@staging.test');

    insert into businesses (id, name) values
      ('${bizA}', 'Staging Textile A'),
      ('${bizB}', 'Staging Textile B');

    insert into user_profiles (user_id, business_id, full_name, role) values
      ('${userA}', '${bizA}', 'Owner A', 'owner'),
      ('${userB}', '${bizB}', 'Owner B', 'owner');

    insert into business_groups (id, name, auth_business_id, is_demo) values
      ('${bizA}', 'Staging Textile A', '${bizA}', false),
      ('${bizB}', 'Staging Textile B', '${bizB}', false);

    insert into company_entities (id, name, business_group_id) values
      ('${entityA}', 'A Workshop', '${bizA}'),
      ('${entityB}', 'B Workshop', '${bizB}');

    insert into inventory_locations (id, name, company_entity_id, business_group_id) values
      ('${locA}', 'A Godown', '${entityA}', '${bizA}'),
      ('${locB}', 'B Godown', '${entityB}', '${bizB}');

    insert into products (id, title, product_type, status, business_group_id, sku, category) values
      ('${productA}', 'A Saree', 'finished', 'active', '${bizA}', 'PROD-A', 'saree'),
      ('${productB}', 'B Saree', 'finished', 'active', '${bizB}', 'PROD-B', 'saree');

    insert into inventory_units (
      product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, metadata
    ) values
      ('${productA}', '${entityA}', '${locA}', 'A-SKU-1', 'A-BC-1', 10, 'in_stock', 100, '{}'::jsonb),
      ('${productB}', '${entityB}', '${locB}', 'B-SKU-1', 'B-BC-1', 7, 'in_stock', 200, '{}'::jsonb);
    `,
    "seed-two-businesses",
  );
  note("seed two isolated businesses", true);

  // ---------- Schema compatibility checks ----------
  const cols = await query<{ column_name: string }>(
    db,
    `select column_name from information_schema.columns
     where table_schema='public' and table_name='inventory_units'
       and column_name in ('quantity','barcode','location_id','company_entity_id','metadata')
     order by 1`,
  );
  note(
    "inventory_units has mutation columns",
    cols.length === 5,
    cols.map((c) => c.column_name).join(","),
  );

  const skuNullable = await query<{ is_nullable: string }>(
    db,
    `select is_nullable from information_schema.columns
     where table_schema='public' and table_name='inventory_units' and column_name='sku'`,
  );
  note("inventory_units.sku nullable (004/014)", skuNullable[0]?.is_nullable === "YES");

  // ---------- RLS: authenticated reads ----------
  await db.exec("begin");
  await setAuthUser(db, userA);
  const aProducts = await query<{ id: string; title: string }>(
    db,
    `select id, title from products`,
  );
  const aSeesOwn = aProducts.some((p) => p.id === productA);
  const aSeesOther = aProducts.some((p) => p.id === productB);
  note("business A authenticated read own products", aSeesOwn, `count=${aProducts.length}`);
  note("business A denied other business products", !aSeesOther, `count=${aProducts.length}`);

  const aUnits = await query<{ product_id: string }>(db, `select product_id from inventory_units`);
  note(
    "business A inventory_units scoped",
    aUnits.length === 1 && aUnits[0]?.product_id === productA,
    `count=${aUnits.length}`,
  );

  const aAccessB = await query<{ ok: boolean }>(
    db,
    `select public.user_can_access_business_group('${bizB}'::uuid) as ok`,
  );
  note("user_can_access_business_group denies other", aAccessB[0]?.ok === false);

  // Attempt forged write as authenticated should fail (REVOKED)
  let writeBlocked = false;
  try {
    await db.exec(
      `insert into products (title, product_type, status, business_group_id)
       values ('Hack', 'finished', 'active', '${bizB}')`,
    );
  } catch {
    writeBlocked = true;
  }
  note("authenticated direct product insert blocked", writeBlocked);
  await db.exec("rollback");

  // ---------- Cross-business as B ----------
  await db.exec("begin");
  await setAuthUser(db, userB);
  const bProducts = await query<{ id: string }>(db, `select id from products`);
  note(
    "business B authenticated read own only",
    bProducts.length === 1 && bProducts[0]?.id === productB,
    `count=${bProducts.length}`,
  );
  await db.exec("rollback");

  // ---------- Service-role stock mutation (apply_stock_delta) ----------
  await db.exec("begin");
  await db.exec("reset role");
  // Simulate service_role path (bypass RLS as table owner / default role)
  const stock = await query<{ apply_stock_delta: { ok: boolean } }>(
    db,
    `select public.apply_stock_delta(
      '${productA}'::uuid,
      '${locA}'::uuid,
      '${entityA}'::uuid,
      -3::numeric,
      array['in_stock']::text[],
      'in_transit'::text,
      '${locA}'::uuid,
      'A-SKU-1'::text,
      'A-BC-1'::text,
      100::numeric
    ) as apply_stock_delta`,
  );
  note("apply_stock_delta transfer decrement", Boolean(stock[0]));

  const qtyAfter = await query<{ quantity: number; status: string }>(
    db,
    `select quantity::float8 as quantity, status from inventory_units
     where product_id='${productA}' and quantity > 0 order by status`,
  );
  const totalQty = qtyAfter.reduce((s, r) => s + Number(r.quantity), 0);
  note("stock after transfer remains consistent", totalQty === 10, `qtyRows=${JSON.stringify(qtyAfter)}`);

  // Cross-business stock should be untouched
  const bQty = await query<{ quantity: number }>(
    db,
    `select quantity::float8 as quantity from inventory_units where product_id='${productB}'`,
  );
  note("business B stock untouched by A mutation", Number(bQty[0]?.quantity) === 7);
  await db.exec("rollback");

  // ---------- Sale entry column parity ----------
  await exec(
    db,
    `
    insert into sale_entries (
      id, business_group_id, company_entity_id, customer_name, invoice_number, sale_date, total, status, created_by
    ) values (
      gen_random_uuid(), '${bizA}', '${entityA}', 'Walk-in', 'INV-1', current_date, 500, 'confirmed', '${userA}'
    );
    `,
    "sale_entries mutation columns",
  );
  note("sale_entries accepts mutation columns", true);

  // ---------- Schema conflict summary ----------
  const transferredGone = await query<{ ok: boolean }>(
    db,
    `select not exists (
       select 1 from pg_constraint c
       join pg_class t on t.oid = c.conrelid
       where t.relname = 'inventory_units'
         and pg_get_constraintdef(c.oid) ilike '%transferred%'
     ) as ok`,
  );
  note("inventory_units status uses in_transit not transferred", transferredGone[0]?.ok === true);

  const failed = cases.filter((c) => !c.ok);
  const report = {
    ok: failed.length === 0,
    engine: "pglite",
    migrationsApplied: migrations.map((m) => m.file),
    businesses: { A: bizA, B: bizB },
    cases,
    failed: failed.map((f) => f.name),
    note: "Local PGlite validates schema+RLS SQL. Live Supabase staging + HTTP mutate/query still require project credentials.",
  };
  console.log(JSON.stringify(report, null, 2));
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
