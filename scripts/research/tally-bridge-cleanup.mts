import pg from "pg";

const connectionString = process.env.BRIDGE_TALLY_RESEARCH_CLEANUP_DATABASE_URL;
if (!connectionString) throw new Error("A dedicated Bridge research cleanup database login is required");
const db = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000, statement_timeout: 15_000 });
try {
  await db.connect();
  const { rows: [row] } = await db.query(`
    select not r.rolsuper and not r.rolbypassrls and not r.rolcreaterole and not r.rolcreatedb
      and pg_has_role(r.oid, 'bridge_research_cleanup', 'MEMBER')
      and not pg_has_role(r.oid, 'bridge_research_owner', 'MEMBER')
      and not pg_has_role(r.oid, 'bridge_research_runtime', 'MEMBER')
      and not pg_has_role(r.oid, 'service_role', 'MEMBER')
      and not has_table_privilege(r.oid, 'public.erp_connections', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_any_column_privilege(r.oid, 'public.erp_connections', 'SELECT, INSERT, UPDATE')
      and not has_table_privilege(r.oid, 'public.bridge_devices', 'SELECT, INSERT, UPDATE, DELETE')
      and not has_any_column_privilege(r.oid, 'public.bridge_devices', 'SELECT, INSERT, UPDATE') as ok
     from pg_roles r where r.rolname = current_user`);
  if (!row?.ok) throw new Error("Cleanup credential has an unexpected role");
  const { rows: [result] } = await db.query("select bridge_research.prune() as removed");
  console.log(JSON.stringify({ deletedExpiredResults: result.removed }));
} catch {
  console.error("Bridge research cleanup failed. Check the dedicated login, migration and scheduler.");
  process.exitCode = 1;
} finally {
  await db.end();
}
