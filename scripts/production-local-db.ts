import { readFile, readdir } from "node:fs/promises";
import {
  productionLocalDB,
  closeProductionDB,
} from "../lib/server/production-workspace";
async function main() {
  const db = productionLocalDB();
  if (!db)
    throw Error("Set the explicit new loopback Production test database");
  if (
    (await db.query("select 1 from pg_tables where schemaname='public'")).rows
      .length
  )
    throw Error("Refusing a nonempty database");
  await db.query(
    `create schema if not exists auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;create schema if not exists storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,owner uuid);create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;`,
  );
  const files = (await readdir("supabase/migrations"))
    .filter((f) => /^\d+.*\.sql$/.test(f))
    .sort();
  // Full operational predecessor chain; unrelated vector/model migrations need pgvector.
  for (const file of files.filter(
    (f) =>
      Number(f.slice(0, 3)) <= 15 ||
      [19, 26, 27, 28, 33, 36].includes(Number(f.slice(0, 3))),
  )) {
    try {
      await db.query(await readFile(`supabase/migrations/${file}`, "utf8"));
      console.log(`Applied ${file}`);
    } catch (e) {
      throw Error(`${file}: ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(
    "Full operational migration chain installed in isolated database. Auth/storage tables are local platform scaffolding, not hosted services.",
  );
  await closeProductionDB();
}
void main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
  void closeProductionDB();
});
