// Bootstrap ONLY a new empty, explicitly supplied loopback database. Never reset.
import {readFile} from 'node:fs/promises';
import {localGarmentDB,closeGarmentDB} from '../lib/server/garment-queue';
async function main(){
 const db=localGarmentDB();if(!db)throw Error('THREADFLO_GARMENT_DATABASE_URL required');
 const existing=await db.query("select tablename from pg_tables where schemaname='public'");if(existing.rows.length)throw Error('Refusing a non-empty database');
 await db.query(`do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role;end if;end$$;
 create table businesses(id uuid primary key);
 create table visual_product_images(id uuid primary key,business_id uuid not null references businesses(id));
 create table clothing_profiles(id uuid primary key,business_id uuid,revision integer not null default 1,document jsonb,updated_at timestamptz);
 create table capture_runs(id uuid primary key,business_id uuid,mode text,profile_id uuid,asset_ids uuid[],status text,stage text,result jsonb,error text,attempts integer default 0,started_at timestamptz,completed_at timestamptz);
 create table visual_pipeline_runs(id uuid primary key,business_id uuid not null references businesses(id),image_id uuid not null references visual_product_images(id),pipeline_version text,status text not null check(status in ('queued','processing','ready','needs_review','failed')),parameters jsonb default '{}',stages jsonb default '[]',error text,started_at timestamptz,completed_at timestamptz,created_at timestamptz default now());`);
 const old=await readFile('supabase/migrations/030_smart_capture_v2.sql','utf8');
 const start=old.indexOf('create or replace function public.save_clothing_profile'),end=old.indexOf('-- Serialise tenant claims',start);
 await db.query(old.slice(start,end));
 await db.query(await readFile('supabase/migrations/031_garment_worker_leases.sql','utf8'));
 if(process.argv.includes('--invoice')){
  await db.query(`alter table capture_runs add column user_id uuid, add column asset_manifest jsonb default '[]', add column usage jsonb;
   create table capture_assets(id uuid primary key,business_id uuid,status text,version integer,metadata jsonb,capture_method text check(capture_method in ('upload','video_frame')));`);
  await db.query(await readFile('supabase/migrations/032_durable_invoice_scanning.sql','utf8'));
  console.log('Applied migration 032 in the same isolated local fixture');
 }
 console.log('Applied migration 031 to a new local test database; minimal prerequisite fixture, no hosted schema touched');await closeGarmentDB();
}
main().catch(e=>{console.error(e.message);process.exitCode=1;void closeGarmentDB();});
