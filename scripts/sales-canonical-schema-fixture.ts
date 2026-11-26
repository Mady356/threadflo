import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

// Sales-scoped infrastructure adapted from PR38 f86ad2a6ffb747bc9dac945044dcb9111cbefc26,
// scripts/vision-real-schema-harness.ts. No Vision feature/worker/security migration is ported.
// A throwaway PostgreSQL17 cluster applies ONLY this checkout's actual migration chain.
// Only the hosted platform pieces the migrations assume are provided here: the Supabase roles and their default
// privileges, auth.users and auth.uid(), storage.buckets/objects, and a stand-in for pgvector (see PLATFORM).
export const PLATFORM = `
do $$ begin
 if not exists(select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
 if not exists(select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
 if not exists(select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;
-- Hosted Supabase grants every new public table, function and sequence to these roles; migrations must revoke what they do not want.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
create schema auth; create schema storage; create schema extensions;
grant usage on schema auth, storage, extensions to anon, authenticated, service_role;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create table storage.buckets(id text primary key, name text not null, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
-- pgvector is not built for this local PostgreSQL 17, so 016's embedding column uses real[].
-- This is not vector, model, worker, or hosted-platform acceptance evidence.
create domain extensions.vector as real[];
create function extensions.vector_dims(real[]) returns integer language sql immutable as $$ select array_length($1, 1) $$;
-- As on hosted: pgcrypto is preinstalled in extensions (001's create extension is then a no-op), and sessions resolve extensions
-- through search_path, so a function pinned to search_path=public cannot see digest() (audit P1-5).
create extension if not exists pgcrypto with schema extensions;
do $$ begin execute format('alter database %I set search_path = "$user", public, extensions', current_database()); end $$;
set search_path = "$user", public, extensions;
`;

export async function migrationFiles(includeTimestamped = false) {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  return (await readdir(dir))
    .filter((name) =>
      (includeTimestamped ? /^\d+_.*\.sql$/ : /^\d{3}_.*\.sql$/).test(name),
    )
    .sort()
    .map((name) => ({ name, url: new URL(name, dir) }));
}

export async function migrationText(file: { name: string; url: URL }) {
  const sql = await readFile(file.url, "utf8");
  return file.name.startsWith("016_")
    ? sql.replace(
        /create extension if not exists vector with schema extensions;/,
        "",
      )
    : sql;
}

export type Cluster = {
  client: pg.Client;
  port: number;
  connect: (database?: string) => Promise<pg.Client>;
  stop: () => Promise<void>;
};

export async function startSalesCluster(
  database: string,
): Promise<Cluster | string> {
  if (!/^threadflo_sales_canonical_[a-z0-9_]+$/.test(database))
    throw Error("Explicit Sales canonical fixture name required");
  if (spawnSync("initdb", ["--version"]).status !== 0)
    return "initdb is not on PATH";
  const dir = mkdtempSync(join(tmpdir(), "threadflo-sales-canonical-"));
  const port = 56000 + Math.floor(Math.random() * 900);
  const env = { ...process.env, LC_ALL: "C" };
  try {
    execFileSync(
      "initdb",
      ["-D", join(dir, "data"), "-U", "postgres", "-A", "trust", "--no-sync"],
      { stdio: "ignore", env },
    );
    execFileSync(
      "pg_ctl",
      [
        "-D",
        join(dir, "data"),
        "-o",
        `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c max_connections=60`,
        "-l",
        join(dir, "log"),
        "-w",
        "start",
      ],
      { stdio: "ignore", env },
    );
  } catch (error) {
    // Only this freshly created data directory is eligible for cleanup. If a
    // partial start succeeded, stop its exact cluster before removing files.
    spawnSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "stop"], {
      stdio: "ignore",
      env,
    });
    rmSync(dir, { recursive: true, force: true });
    return `a throwaway Postgres cluster could not start (${(error as Error).message.split("\n")[0]})`;
  }
  const connect = async (db = database) => {
    if (
      db !== "postgres" &&
      db !== database &&
      db !== "threadflo_sales_20261001"
    )
      throw Error(
        "Only this cluster's explicit Sales fixtures may be connected",
      );
    const client = new pg.Client({
      host: "127.0.0.1",
      port,
      user: "postgres",
      database: db,
    });
    await client.connect();
    return client;
  };
  const root = await connect("postgres");
  await root.query(`create database ${database}`);
  await root.end();
  const client = await connect();
  const clients: pg.Client[] = [client];
  return {
    client,
    port,
    connect: async (db?: string) => {
      const c = await connect(db);
      clients.push(c);
      return c;
    },
    stop: async () => {
      for (const c of clients) await c.end().catch(() => undefined);
      spawnSync(
        "pg_ctl",
        ["-D", join(dir, "data"), "-m", "immediate", "stop"],
        { stdio: "ignore", env },
      );
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
