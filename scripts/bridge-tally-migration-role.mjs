/** Disposable PostgreSQL 17 check for ordinary-role installation and private Bridge privileges. */
import assert from "node:assert/strict";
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
const started = run("pg_ctl", ["-D", path.join(dir, "data"), "-l", path.join(dir, "pg.log"), "-o", `-k ${dir} -p ${port} -c listen_addresses=''`, "start"]);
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
    assert.equal(registered.code, 0, registered.out);
    const check = run("psql", ["-h", dir, "-p", String(port), "-U", "postgres", "-d", "bridge_role", "-At", "-v", "ON_ERROR_STOP=1", "-c", `
      select json_build_object(
        'member', pg_has_role('bridge_migrator', 'bridge_research_owner', 'MEMBER'),
        'inherits', pg_has_role('bridge_migrator', 'bridge_research_owner', 'USAGE'),
        'canSet', pg_has_role('bridge_migrator', 'bridge_research_owner', 'SET'),
        'memberships', (select coalesce(json_agg(json_build_object(
          'role', roleid::regrole::text, 'member', member::regrole::text,
          'grantor', grantor::regrole::text, 'admin', admin_option,
          'inherit', inherit_option, 'set', set_option
        )), '[]') from pg_auth_members
        where roleid in ('bridge_research_owner'::regrole, 'bridge_research_runtime'::regrole, 'bridge_research_cleanup'::regrole)),
        'installer', to_regrole('bridge_research_migration_installer')::text,
        'clientQueue', (select bool_or(has_function_privilege(r, 'bridge_research.queue(text,jsonb)', 'EXECUTE'))
          from unnest(array['anon', 'authenticated', 'service_role']) as roles(r)),
        'clientSchema', (select bool_or(has_schema_privilege(r, 'bridge_research', 'USAGE'))
          from unnest(array['anon', 'authenticated', 'service_role']) as roles(r)),
        'runtimeQueue', has_function_privilege('bridge_research_runtime', 'bridge_research.queue(text,jsonb)', 'EXECUTE'),
        'runtimePrune', has_function_privilege('bridge_research_runtime', 'bridge_research.prune()', 'EXECUTE'),
        'cleanupQueue', has_function_privilege('bridge_research_cleanup', 'bridge_research.queue(text,jsonb)', 'EXECUTE'),
        'cleanupPrune', has_function_privilege('bridge_research_cleanup', 'bridge_research.prune()', 'EXECUTE'),
        'ownerOperationalWrite', has_table_privilege('bridge_research_owner', 'public.bridge_devices', 'INSERT,UPDATE,DELETE')
          or has_table_privilege('bridge_research_owner', 'public.erp_connections', 'INSERT,UPDATE,DELETE'),
        'devices', (select count(*) from public.bridge_devices)
      );
    `]);
    assert.equal(check.code, 0, check.out);
    const privileges = JSON.parse(check.out);
    console.log(JSON.stringify(privileges));
    assert.deepEqual(privileges, {
      member: false, inherits: false, canSet: false, memberships: [], installer: null,
      clientQueue: false, clientSchema: false, runtimeQueue: true, runtimePrune: false,
      cleanupQueue: false, cleanupPrune: true, ownerOperationalWrite: false, devices: 1,
    });
    const assume = psql("set role bridge_research_owner", "bridge_migrator");
    assert.notEqual(assume.code, 0);
    assert.match(assume.out, /permission denied to set role/);
    const administer = psql("grant bridge_research_owner to bridge_migrator", "bridge_migrator");
    assert.notEqual(administer.code, 0);
    assert.match(administer.out, /ADMIN option/);
  }
} finally {
  run("pg_ctl", ["-D", path.join(dir, "data"), "stop", "-m", "fast"]);
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log("PASS ordinary migration login cannot assume or administer the owner; runtime, cleanup and client privileges remain separated");
