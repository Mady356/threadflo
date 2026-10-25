import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
export const id=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
export async function retailPurchaseFixture(database?:PGlite){
 const db=database||new PGlite();
 await db.exec(`do $$begin if not exists(select 1 from pg_roles where rolname='anon')then create role anon;end if;if not exists(select 1 from pg_roles where rolname='authenticated')then create role authenticated;end if;if not exists(select 1 from pg_roles where rolname='service_role')then create role service_role bypassrls;end if;end $$;
   create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);
   create table company_entities(id uuid primary key,business_group_id uuid,name text);
   create table user_profiles(user_id uuid,business_id uuid,role text);create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
   create table external_parties(id uuid primary key default gen_random_uuid(),business_group_id uuid,name text,party_type text,phone text,gstin text,location text,metadata jsonb default '{}');
   create table inventory_locations(id uuid primary key,company_entity_id uuid,location_type text);
   create table products(id uuid primary key,business_group_id uuid,sku text,title text,category text,status text,product_type text,supplier_id uuid,source_type text,created_by uuid,metadata jsonb default '{}',internal_code text,barcode text,legacy_code text,image_url text,current_entity_id uuid,parent_product_id uuid,created_at timestamptz default now(),updated_at timestamptz default now());
   create table purchase_entries(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,supplier_id uuid,invoice_number text,invoice_date date,status text,subtotal numeric,tax_total numeric,total numeric,created_by uuid,gstin_supplier text,gstin_buyer text,raw_ocr_payload jsonb);
   create table purchase_line_items(id uuid primary key default gen_random_uuid(),purchase_entry_id uuid,product_id uuid,raw_description text,internal_code text,quantity numeric,unit text,rate numeric,hsn_code text,gst_rate numeric,line_total numeric,metadata jsonb);
   create table inventory_movements(business_group_id uuid,product_id uuid,to_entity_id uuid,to_location_id uuid,movement_type text,quantity numeric,reason text,related_entity_type text,related_entity_id uuid,authorized_by uuid,created_by uuid);
   create table inventory_units(id uuid primary key default gen_random_uuid(),sku text,barcode text,cost_price numeric,created_at timestamptz default now(),updated_at timestamptz default now(),product_id uuid,quantity numeric,company_entity_id uuid,location_id uuid,status text,metadata jsonb default '{}',selling_price numeric);
   create table accounting_transactions(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,transaction_type text,related_entity_type text,related_entity_id uuid,transaction_date date,amount numeric,export_status text,gst_fields jsonb);
   create function vision_business_id() returns uuid language sql as $$select null::uuid$$;
   create table stock_calls(product_id uuid,quantity numeric);

   create table purchase_item_code_map(business_id uuid,supplier_id uuid,supplier_item_code text,business_code text,product_id uuid,primary key(business_id,supplier_id,supplier_item_code));
   create table voucher_drafts(business_id uuid,user_id uuid,draft_key text,saved_at bigint,document jsonb,updated_at timestamptz default now(),primary key(business_id,user_id,draft_key));
   create table product_photo_finalizations(business_id uuid,operation_id uuid,asset_id uuid,profile_id uuid);
   create table capture_assets(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,status text,target_type text,target_id text,line_id text,source_line_identity jsonb);
   create table visual_pipeline_runs(id uuid primary key,business_id uuid,lease_protocol integer,job_input jsonb,output jsonb,status text,created_at timestamptz default now());
   create table clothing_profiles(id uuid primary key,business_id uuid,user_id uuid,entity_id uuid,target_type text,target_id text,line_id text,document jsonb);
   create table product_profile_bindings(profile_id uuid,business_id uuid,product_id uuid,entity_id uuid,draft_id text,line_id text,bound_by uuid);
   insert into businesses values('${id(1)}');insert into business_groups values('${id(2)}','${id(1)}');insert into company_entities values('${id(3)}','${id(2)}','Main');
   insert into external_parties(id,business_group_id,name,party_type) values('${id(4)}','${id(2)}','Kalpana','supplier'),('${id(40)}','${id(2)}','Mehta','supplier');insert into inventory_locations values('${id(5)}','${id(3)}','store');
   insert into user_profiles values('${id(9)}','${id(1)}','owner');
   insert into products(id,business_group_id,sku,title,category,status,product_type,supplier_id,metadata,internal_code,current_entity_id) values('${id(6)}','${id(2)}','old','Legacy saree','saree','active','item','${id(4)}','{"business_product_code":"OLD-CODE","supplier_item_code":"RTS10"}','OLD-CODE','${id(3)}');`);
 for(const file of ['015_fix_stock_delta_move','026_purchase_invoice_lifecycle','047_nonblocking_purchase_photos','056_item_master_catalogue','061_colour_purchase_identity','062_colour_inventory','063_resolve_item_colours','067_purchase_receipt_valuation','076_retail_purchase_identity']) await db.exec(await readFile(`supabase/migrations/${file}.sql`,'utf8'));
 return db;
}

export async function addRetailSalesFixture(db:PGlite){
 await db.exec(`
 create table customers(id uuid primary key,business_group_id uuid,name text,phone text);
 create table sale_entries(id uuid primary key default gen_random_uuid(),business_group_id uuid,company_entity_id uuid,customer_id uuid,invoice_number text,sale_date date,total numeric,subtotal numeric,tax_total numeric,discount_total numeric,status text,customer_name text,created_by uuid);
 create table sale_line_items(id uuid primary key default gen_random_uuid(),sale_entry_id uuid,product_id uuid,quantity numeric,selling_price numeric,discount numeric,hsn_code text,gst_rate numeric,line_total numeric);
 create table alteration_requests(id uuid primary key default gen_random_uuid(),sale_id uuid,product_id uuid,customer_id uuid,request_type text,instructions text,charging_decision text,status text);
 create table sales_returns(id uuid primary key default gen_random_uuid(),business_group_id uuid,sale_id uuid,product_id uuid,quantity numeric,reason text,condition text,refund_amount numeric,status text);
 create table production_jobs(id uuid primary key,status text);
 alter table inventory_movements add column from_location_id uuid;
 `);
 for(const file of ['027_sales_workspace','034_sales_connected_visit','065_sales_alterations_manual','068_wholesale_payment_modes','077_retail_sale_allocations','078_retail_customer_verification']) await db.exec(await readFile(`supabase/migrations/${file}.sql`,'utf8'));
}
