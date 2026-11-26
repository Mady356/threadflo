import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { salesV2FinancialFixture } from "./sales-v2-financial-fixture";

/** Fresh, fictional combined fixture only. No reset/reuse path. The financial
 * fixture enforces empty DB + loopback + the Production fixture name prefix.
 * Missing legacy record columns mirror001/004/005; actual Production SQL,
 * guards, CAS, allocation, receipt and read functions run unchanged. */
export async function salesProductionBridgeFixture() {
  const configured = process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL;
  if (configured)
    assert(
      /^\/threadflo_production_fixture_sales_bridge_[a-z0-9_]+$/.test(
        new URL(configured).pathname,
      ),
      "Dedicated fresh combined fixture required",
    );
  const db = await salesV2FinancialFixture({
    checkoutReceipts: true,
    readProjections: true,
  });
  try {
    await db.exec(`alter table production_jobs add column product_id uuid,add column stage text,add column assigned_party_id uuid,add column created_by uuid,add column instructions_text text,add column due_date date,add column completed_at timestamptz,add column workspace_revision integer not null default 0,add column created_at timestamptz default now(),add column workspace_search text not null default '';
   alter table user_profiles add column full_name text not null default 'Fictional fixture actor';
   alter table job_receive_records add column received_by uuid,add column received_date date,add column quantity_received numeric,add column quantity_rejected numeric,add column quality_status text,add column notes text,add column karigar_quoted_rate numeric,add column owner_agreed_rate numeric,add column created_at timestamptz default now();
   alter table inventory_movements add column id uuid primary key default gen_random_uuid(),add column from_entity_id uuid,add column created_at timestamptz default now();
   alter table inventory_locations add column name text;
   alter table products add column current_location_id uuid;
   alter table company_entities add column entity_type text,add column reporting_timezone text default 'Asia/Kolkata';
   alter table external_parties add column updated_at timestamptz default now();
   alter table operational_idempotency_keys add column created_at timestamptz default now();
   create table job_issue_slips(id uuid primary key default gen_random_uuid(),job_id uuid not null references production_jobs(id),slip_number text not null unique,issued_to_party_id uuid references external_parties(id),product_id uuid references products(id),component_id uuid,quantity numeric,instructions text not null,expected_return_date date,issued_by uuid,issue_date date not null default current_date,printable_url text,created_at timestamptz not null default now(),workspace_lines jsonb);`);
    const backbone = await readFile(
      "supabase/migrations/004_backend_data_backbone.sql",
      "utf8",
    );
    const table = (name: string) => {
      const start = backbone.indexOf(`create table if not exists ${name} (`);
      assert(start >= 0);
      const end = backbone.indexOf("\n);", start);
      assert(end > start);
      return backbone.slice(start, end + 3);
    };
    await db.exec(table("media_assets"));
    await db.exec(table("media_links"));
    await db.exec(table("production_job_events"));
    //066 is the authoritative current valuation engine. Snapshot/incremental
    // wrappers are the real production migrations, not hand-written effects.
    for (const name of [
      "066_production_finalize_valuation",
      "083_production_issue_order_snapshots",
      "086_production_received_outputs",
      "104_production_receive_batch",
      "20261122052428_production_incremental_receipts",
      "20261124095034_production_reviewed_output_identities",
      "20261124073300_production_preferred_worker_plan",
      "20261124100639_production_execution_attachments",
      "20261125032830_production_order_progress_reads",
      "20261125041621_production_bounded_demand_reads",
      "20261125050958_production_order_amendments",
      "20261125061724_sales_v2_approved_production_edits",
    ])
      await db.exec(await readFile(`supabase/migrations/${name}.sql`, "utf8"));
    const workspace = await readFile(
        "supabase/migrations/033_production_workspace.sql",
        "utf8",
      ),
      guardStart = workspace.indexOf(
        "create or replace function public.guard_production_workspace_stock()",
      ),
      guardEnd = workspace.indexOf("-- New private workspaces", guardStart);
    assert(guardStart > 0 && guardEnd > guardStart);
    await db.exec(workspace.slice(guardStart, guardEnd));
    // Read-only functions copied verbatim, avoiding unrelated legacy indexes and
    // pg_trgm/bootstrap prerequisites in the fresh PGlite/native fixture.
    const screen = await readFile(
      "supabase/migrations/036_screen_specific_performance.sql",
      "utf8",
    );
    const fn = (sql: string, name: string) => {
      const start = sql.indexOf(`create or replace function public.${name}(`);
      assert(start >= 0, name);
      const end = sql.indexOf("$$;", start);
      assert(end > start, name);
      return sql.slice(start, end + 3);
    };
    for (const name of [
      "set_production_workspace_search",
      "production_home_page",
      "production_stock_search",
      "production_product_search",
    ])
      await db.exec(fn(screen, name));
    await db.exec(
      "create trigger production_workspace_search_write before insert or update of workspace on production_jobs for each row execute function set_production_workspace_search()",
    );
    const home = fn(screen, "production_home_page");
    assert(home.includes("workspace is not null and status='draft'"));
    await db.exec(
      home
        .replace(
          "public.production_home_page(",
          "public.production_home_page_for_actor(p_actor uuid,",
        )
        .replace(
          "workspace is not null and status='draft'",
          "workspace is not null and status='draft' and created_by=p_actor",
        ),
    );
    await db.exec(
      "revoke all on function production_home_page_for_actor(uuid,uuid,uuid,uuid,text,text,integer,integer,boolean) from public,anon,authenticated;grant execute on function production_home_page_for_actor(uuid,uuid,uuid,uuid,text,text,integer,integer,boolean) to service_role",
    );
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
if (process.argv.includes("--schema-only"))
  void salesProductionBridgeFixture()
    .then(async (db) => {
      console.log(
        `PASS fresh ${db.native ? "native PostgreSQL" : "PGlite"} combined actual Sales/Production schema; no workflow histories seeded.`,
      );
      await db.close();
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
