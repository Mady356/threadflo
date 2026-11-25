import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { Client } from "pg";

/** Rehearse this branch's entire migration chain on a NEW explicitly named
 * loopback database. No reset, drop, hosted connection, or other branch SQL.
 * Auth/storage are platform scaffolding. pgvector is represented by real[];
 * this is operational SQL evidence, never Vision/model acceptance. */
async function main() {
  const configured = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
    url = new URL(configured);
  assert(
    ["127.0.0.1", "localhost"].includes(url.hostname) &&
      /^\/threadflo_production_isolated_[a-z0-9_]+$/.test(url.pathname),
    "Explicit isolated Production database required",
  );
  const db = new Client({ connectionString: configured });
  await db.connect();
  try {
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from pg_tables where schemaname='public'",
        )
      ).rows[0].n,
      0,
      "Refusing a nonempty database",
    );
    await db.query(`
   do $$begin
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin noinherit;end if;
    if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin noinherit;end if;
    if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin noinherit bypassrls;end if;
   end$$;
   grant usage on schema public to anon,authenticated,service_role;
   alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
   alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
   alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
   create schema auth;create schema storage;create schema extensions;
   grant usage on schema auth,storage,extensions to anon,authenticated,service_role;
   create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}',created_at timestamptz default now());
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
   create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
   create table storage.buckets(id text primary key,name text not null,owner uuid,public boolean default false,file_size_limit bigint,allowed_mime_types text[],created_at timestamptz default now(),updated_at timestamptz default now());
   create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,owner uuid,metadata jsonb,created_at timestamptz default now());
   alter table storage.objects enable row level security;
   create function storage.foldername(name text) returns text[] language sql immutable as $$select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1]$$;
   create domain extensions.vector as real[];
   create function extensions.vector_dims(real[]) returns integer language sql immutable as $$select array_length($1,1)$$;
   create extension if not exists pgcrypto with schema extensions;
   do $$begin execute format('alter database %I set search_path = "$user", public, extensions',current_database());end$$;
   set search_path = "$user", public, extensions;
  `);
    const files = (await readdir("supabase/migrations"))
      .filter((file) => /^\d+_.*\.sql$/.test(file))
      .sort();
    for (const file of files) {
      let sql = await readFile(`supabase/migrations/${file}`, "utf8");
      if (file.startsWith("016_"))
        sql = sql.replace(
          /create extension if not exists vector with schema extensions;/,
          "",
        );
      try {
        await db.query(sql);
        console.log(`Applied ${file}`);
      } catch (error) {
        throw Error(`${file}: ${(error as Error).message}`);
      }
    }
    console.log(
      `PASS ${files.length} actual branch migrations on a fresh local PostgreSQL database. Platform auth/storage scaffolding; vector substitute excluded from acceptance.`,
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
