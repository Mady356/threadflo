import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { PGlite } from "@electric-sql/pglite";
import { retailPurchaseFixture, addRetailSalesFixture } from "./retail-test-fixture";
export async function purchaseFinancialFixture(database?: PGlite) {
 const db=await retailPurchaseFixture(database);
 await addRetailSalesFixture(db);
 await db.exec(`alter table business_groups add column is_demo boolean default false;alter table purchase_entries add column created_at timestamptz default now();alter table production_jobs add column product_id uuid;alter table production_jobs add column workspace jsonb;create table purchase_returns(id uuid primary key default gen_random_uuid(),purchase_entry_id uuid,supplier_id uuid,reason text,status text,total_amount numeric,product_id uuid,quantity numeric,accounting_date date,created_at timestamptz default now());create table bridge_return_commands(event_id uuid primary key,business_id uuid,request_hash text,request jsonb,result jsonb);create table purchase_payments(id uuid primary key,business_id uuid,purchase_id uuid,company_entity_id uuid,supplier_id uuid,amount numeric,mode text,accounting_date date,actor_id uuid,created_at timestamptz default now());create table if not exists sales_return_resolutions(event_id uuid,visit_id uuid);`);
 for(const file of ['084_purchase_receipt_partitions','100_receipt_size_allocations','20261120194245_purchase_receiving_completion','046_purchase_return_safeguards','085_purchase_return_physical_identity'])await db.exec(await readFile(`supabase/migrations/${file}.sql`,'utf8'));
 const financial=await readFile('supabase/migrations/074_bridge_settlements_returns.sql','utf8');for(const name of ['bridge_commit_purchase_return','bridge_record_supplier_payment']){const start=financial.indexOf(`create function ${name}(`),end=financial.indexOf('end $$;',start)+7;assert(start>0);await db.exec(financial.slice(start,end));}
 await db.exec(await readFile('supabase/migrations/20261120195352_purchase_return_batches.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/102_source_linked_party_accounts.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/20261120202305_purchase_financial_adjustments.sql','utf8'));
 return db;
}
