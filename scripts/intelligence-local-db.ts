/**
 * Bootstrap an EMPTY, isolated loopback database for Intelligence tests with the
 * full migration chain. Auth/storage objects are local platform scaffolding, and
 * pgvector is replaced by a local real[] domain so later migrations that depend
 * on 016 can install. This is not evidence about hosted Supabase.
 *
 *   createdb -h 127.0.0.1 -p 55441 -U postgres threadflo_intelligence_redesign_test
 *   THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_redesign_test \
 *     node --import tsx scripts/intelligence-local-db.ts
 */
import { readFile, readdir } from "node:fs/promises";
import { intelligenceLocalDB, closeIntelligenceDB } from "../lib/server/intelligence-database";

async function main() {
  const db = intelligenceLocalDB();
  if (!db) throw Error("Set THREADFLO_INTELLIGENCE_TEST_DATABASE_URL to the isolated loopback database");
  if ((await db.query("select 1 from pg_tables where schemaname='public'")).rows.length)
    throw Error("Refusing a nonempty database");
  await db.query(`
    do $$begin create role anon;exception when others then null;end$$;
    do $$begin create role authenticated;exception when others then null;end$$;
    do $$begin create role service_role;exception when others then null;end$$;
    create schema if not exists auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $f$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$f$;
    create function auth.jwt() returns jsonb language sql stable as $f$select '{}'::jsonb$f$;
    create function auth.role() returns text language sql stable as $f$select 'service_role'$f$;
    create schema if not exists storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,owner uuid);
    create function storage.foldername(text) returns text[] language sql immutable as $f$select string_to_array($1,'/')$f$;
    create schema if not exists extensions;
    create domain extensions.vector as real[];
    create function extensions.vector_dims(real[]) returns int language sql immutable as $f$select cardinality($1)$f$;
  `);
  const files = (await readdir("supabase/migrations")).filter((f) => /^\d+.*\.sql$/.test(f)).sort();
  for (const file of files) {
    let sql = await readFile(`supabase/migrations/${file}`, "utf8");
    if (file.startsWith("016_")) sql = sql.replace(/create extension if not exists vector with schema extensions;/, "");
    try {
      await db.query(sql);
      console.log(`Applied ${file}`);
    } catch (e) {
      throw Error(`${file}: ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log("Full migration chain installed in the isolated database (local scaffolding for auth, storage and pgvector).");
}
main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(closeIntelligenceDB);
