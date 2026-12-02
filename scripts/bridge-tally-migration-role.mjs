/**
 * Disposable PostgreSQL 17 check for 20261127200000 under a non-superuser
 * CREATEROLE role that can create a schema. Does not edit the migration.
 *
 * Pass requires: the backend stays up, a device insert still works, anon cannot
 * execute bridge_research.queue(text,jsonb), the runtime role can, and the
 * migrator is not a member of bridge_research_owner.
 *
 * On PostgreSQL 17.11 the published SQL fails the membership check. CREATE ROLE
 * leaves an ADMIN membership whose grantor is the bootstrap superuser.
 * REVOKE ... GRANTED BY current_user removes only the INHERIT and SET grant.
 * pg_has_role stays true, inherit and set stay false, and the postmaster stays up.
 * Exit 1 until the release agent corrects that SQL.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migration = path.join(root, "supabase/migrations/20261127200000_bridge_tally_research_reads.sql");
const dir = mkdtempSync(path.join(tmpdir(), "bridge-tally-role-"));
const port = 55441;
function run(cmd, args, env = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });
  return { code: result.status, out: `${result.stdout || ""}${result.stderr || ""}` };
}
function psql(sql, user = "postgres") {
  return run("psql", ["-h", dir, "-p", String(port), "-U", user, "-d", "bridge_role", "-v", "ON_ERROR_STOP=1", "-c", sql]);
}

const init = run("initdb", ["-D", path.join(dir, "data"), "--username=postgres", "--auth=trust", "--no-instructions"]);
if (init.code !== 0) {
  console.error(init.out);
  process.exit(1);
}
const started = run("pg_ctl", ["-D", path.join(dir, "data"), "-l", path.join(dir, "pg.log"), "-o", `-k ${dir} -p ${port}`, "start"]);
if (started.code !== 0) {
  console.error(started.out);
  process.exit(1);
}

let failed = false;
try {
  const createdDb = run("psql", ["-h", dir, "-p", String(port), "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", "create database bridge_role"]);
  if (createdDb.code !== 0) throw new Error(createdDb.out);
  const created = psql(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin;
    create role bridge_migrator login nosuperuser createrole;
    grant usage, create on schema public to bridge_migrator;
    grant create on database bridge_role to bridge_migrator;
  `);
  if (created.code !== 0) throw new Error(created.out);
  const schema = psql(`
    set role bridge_migrator;
    create table public.businesses (id uuid primary key);
    create table public.bridge_devices (
      id uuid primary key,
      business_id uuid not null references public.businesses(id),
      token_version integer not null default 1,
      revoked_at timestamptz
    );
    create table public.erp_connections (
      id uuid primary key,
      business_id uuid not null references public.businesses(id),
      device_id uuid references public.bridge_devices(id),
      provider text,
      connection_mode text,
      status text,
      disconnected_at timestamptz,
      config jsonb
    );
    reset role;
  `);
  if (schema.code !== 0) throw new Error(schema.out);
  const applied = run("psql", ["-h", dir, "-p", String(port), "-U", "bridge_migrator", "-d", "bridge_role", "-v", "ON_ERROR_STOP=1", "-f", migration]);
  const alive = psql("select 1 as alive");
  if (applied.code !== 0 || alive.code !== 0) {
    failed = true;
    console.error("MIGRATION_FAILED_OR_BACKEND_DEAD");
    console.error(applied.out);
    console.error(alive.out);
  } else {
    const registered = psql(`
      insert into public.businesses(id) values ('11111111-1111-4111-8111-111111111111');
      insert into public.bridge_devices(id, business_id) values ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111');
      select count(*)::text as devices from public.bridge_devices;
    `, "bridge_migrator");
    const check = psql(`
      select format(
        'RESULT member=%s anon=%s runtime=%s devices=%s self_grant=%s',
        pg_has_role('bridge_migrator', 'bridge_research_owner', 'member'),
        has_function_privilege('anon', 'bridge_research.queue(text,jsonb)', 'execute'),
        has_function_privilege('bridge_research_runtime', 'bridge_research.queue(text,jsonb)', 'execute'),
        (select count(*) from public.bridge_devices),
        current_setting('createrole_self_grant')
      );
      select format('MEMBER role=%s member=%s grantor=%s admin=%s inherit=%s setopt=%s', roleid::regrole, member::regrole, grantor::regrole, admin_option, inherit_option, set_option)
      from pg_auth_members where roleid = 'bridge_research_owner'::regrole;
    `);
    console.log(registered.out);
    console.log(check.out);
    if (registered.code !== 0 || check.code !== 0 || !check.out.includes("RESULT member=false anon=false runtime=true devices=1")) failed = true;
  }
} finally {
  run("pg_ctl", ["-D", path.join(dir, "data"), "stop", "-m", "fast"]);
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log("PASS non-superuser migration role: backend stayed up, device insert still works, research queue is not client-executable");
