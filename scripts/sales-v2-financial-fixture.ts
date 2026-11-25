import { readFile } from "node:fs/promises";
import type { PGlite } from "@electric-sql/pglite";
import { productionFixtureDB } from "./production-fixture-db";
import {
  retailPurchaseFixture,
  addRetailSalesFixture,
  id,
} from "./retail-test-fixture";
export { id };
/** The same SQL runs in PGlite and an explicitly named empty native Postgres.
 * Never connects to hosted Supabase and never erases an existing database. */
export async function salesV2FinancialFixture(options: {checkoutReceipts?:boolean;readProjections?:boolean;returnBalanceFirst?:boolean} = {}) {
  const db = await productionFixtureDB();
  try {
    await retailPurchaseFixture(db as unknown as PGlite);
    await addRetailSalesFixture(db as unknown as PGlite);
    await db.exec(`alter table customers add column metadata jsonb default '{}',add column location text;
   create table operational_idempotency_keys(business_id uuid,operation text,idempotency_key text,request_hash text,status text,response_snapshot jsonb,updated_at timestamptz,unique(business_id,operation,idempotency_key));
   alter table external_parties add column supplier_code text;alter table purchase_entries add column created_at timestamptz default now();
   alter table sale_entries add column created_at timestamptz default now();
   alter table sales_visits add column home_search text not null default '';
   alter table capture_assets add column removal_requested_at timestamptz;
   alter table production_jobs add column company_entity_id uuid,add column business_group_id uuid,add column workspace jsonb;
   create table job_receive_records(id uuid primary key,job_id uuid references production_jobs(id),workspace_lines jsonb);
   create table purchase_returns(id uuid primary key,purchase_entry_id uuid,total_amount numeric,status text,accounting_date date,created_at timestamptz);
   create table purchase_payments(id uuid primary key,business_id uuid,company_entity_id uuid,supplier_id uuid,purchase_id uuid,amount numeric,mode text,accounting_date date,created_at timestamptz);`);
    const workflows=await readFile('supabase/migrations/059_record_context_workflows.sql','utf8');
    const definition=(name:string)=>{const start=workflows.indexOf(`create or replace function public.${name}(`);if(start<0)throw Error('Missing historical read definition');return workflows.slice(start,workflows.indexOf('$$;',start)+3);};
    await db.exec(definition('sales_workflow_state'));
    const home=definition('sales_home_page');
    await db.exec(home.replace("v.status='active' and (","v.status='active' and false and ("));
    await db.exec(home.replace('public.sales_home_page(','public.sales_home_page_for_actor(p_actor uuid,').replace("v.status='active' and (","v.status='active' and v.created_by=p_actor and ("));
    // Storage metadata/policy scaffold only. No hosted bucket or storage
    // service is contacted by these SQL fixtures.
    await db.exec("create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); create table storage.objects(id uuid primary key,bucket_id text); alter table storage.objects enable row level security;");
    for (const name of [
      "087_reviewed_gst",
      "090_sales_return_owner_disposition",
      "091_sales_wip_custody_eligibility",
      "092_sales_order_demand",
      "082_production_planning",
      "093_sales_order_production_planning",
      "095_sales_draft_management",
      "20261122052434_production_planning_allocations",
      "20261123084953_sales_v2_production_junction",
      "096_customer_profiles_notes",
      "101_shared_customer_master",
      "102_source_linked_party_accounts",
      "103_deferred_sales_refunds",
      "20261123085926_sales_v2_financial_events",
      "20261123085927_sales_v2_fulfilment_events",
      "20261123085928_sales_v2_customer_custody",
      "20261123085929_sales_v2_reference_versions",
      "20261123122428_sales_v2_purchase_candidate_paging",
      "20261123195359_sales_v2_invoice_index",
      "20261123203427_sales_v2_collection_documents",
      "20261123215819_sales_v2_order_worklist",
      "20261123223154_sales_v2_exact_variant_checkout",
      "20261123233955_sales_v2_initial_order_advance",
      "20261124002517_sales_v2_receipt_price_binding",
      "20261124004435_sales_v2_initial_receipt_date_boundary",
      "20261124010020_sales_v2_order_attachments",
      "20261124010625_sales_v2_optional_receipt_reference",
      "20261124011425_sales_v2_kept_unit_corrections",
      "20261124012836_sales_v2_order_plan_overview",
      "20261124015755_sales_v2_planned_instruction_snapshot",
      "20261124025802_sales_v2_cancellation_review",
      "20261124032337_sales_v2_fulfilment_source_projection",
      "20261124040914_sales_v2_handover_confirmation",
      "20261124044756_sales_v2_held_delivery_choice",
      "20261124050104_sales_v2_reservation_balances",
      "20261124051529_sales_v2_order_advance_ledger",
      "20261124053318_sales_v2_reserved_checkout_guards",
      "20261124054558_sales_v2_quantity_unit_aliases",
      "20261124061409_sales_v2_order_piece_paging",
      "20261124064044_sales_v2_optional_refund_reference",
      "20261124064935_sales_v2_return_documents",
      "20261124072533_sales_v2_aftercare_source_identity",
      "20261124213808_sales_v2_order_link_guard_reconciliation",
    ])
      await db.exec(await readFile(`supabase/migrations/${name}.sql`, "utf8"));
    if(options.checkoutReceipts) await db.exec(await readFile("supabase/migrations/20261124080359_sales_v2_checkout_collection_documents.sql","utf8"));
    if(options.readProjections) for(const name of ["20261124081955_sales_v2_customer_account_projection", "20261124082744_sales_v2_invoice_index_adjustment_source"])
      await db.exec(await readFile(`supabase/migrations/${name}.sql`,"utf8"));
    if(options.returnBalanceFirst||process.env.THREADFLO_RETURN_BALANCE_FIRST_FIXTURE==='1')await db.exec(await readFile('supabase/migrations/20261124215002_sales_v2_return_balance_first.sql','utf8'));
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Meera Textiles','')",
      [id(200), id(2)],
    );
    return db;
  } catch (e) {
    await db.close();
    throw e;
  }
}
