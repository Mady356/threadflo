// Full migration chain on a fresh local PostgreSQL database, with only the hosted
// platform pieces the migrations assume (Supabase roles + grant-all defaults,
// auth/storage stand-ins, pgcrypto, a real[] stand-in for pgvector).
// Shared by the canonical Production fixture and the Communications/share databases.
import { readFile, readdir } from "node:fs/promises";

export const PLATFORM_SCAFFOLD = `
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
  `;

/** Applies every supabase/migrations/NNN_*.sql in filename order. */
export async function applyFullChain(db, { root = ".", log = () => {} } = {}) {
  await db.query(PLATFORM_SCAFFOLD);
  const files = (await readdir(`${root}/supabase/migrations`)).filter((file) => /^\d+_.*\.sql$/.test(file)).sort();
  for (const file of files) {
    let sql = await readFile(`${root}/supabase/migrations/${file}`, "utf8");
    if (file.startsWith("016_")) sql = sql.replace(/create extension if not exists vector with schema extensions;/, "");
    // Roles are cluster-wide. Sibling fixture databases on the same local cluster
    // can already have the three transport roles from this exact migration.
    // Real upgrade tests apply the original SQL on a dedicated cluster.
    if (file === "20261127200000_bridge_tally_research_reads.sql") {
      const roles = ["bridge_research_owner", "bridge_research_runtime", "bridge_research_cleanup"];
      const { rows } = await db.query(
        `select rolname, not (rolsuper or rolinherit or rolcreaterole or rolcreatedb
          or rolcanlogin or rolreplication or rolbypassrls)
          and not exists (select from pg_auth_members m join pg_roles grantee on grantee.oid = m.member
            where m.member = r.oid or (m.roleid = r.oid and not grantee.rolsuper)) as restricted
          from pg_roles r where rolname = any($1::text[])`, [roles],
      );
      for (const { rolname, restricted } of rows) {
        if (!restricted) throw Error(`Unsafe existing fixture role: ${rolname}`);
        sql = sql.replace(`create role ${rolname} nologin noinherit;`, "");
      }
    }
    try {
      await db.query(sql);
      log(`Applied ${file}`);
    } catch (error) {
      throw Error(`${file}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return files;
}
