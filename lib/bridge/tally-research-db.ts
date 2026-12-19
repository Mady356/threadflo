import { Pool } from "pg";

let verifiedPool: Promise<Pool> | undefined;

/** Use a dedicated runtime login with only membership in bridge_research_runtime. */
export function tallyResearchPool() {
  verifiedPool ??= (async () => {
    const connectionString = process.env.BRIDGE_TALLY_RESEARCH_DATABASE_URL;
    if (!connectionString) throw new Error("Dedicated Bridge research database login is unavailable");
    const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 3000, statement_timeout: 4000 });
    pool.on("error", () => console.error("Bridge research database connection unavailable"));
    try {
      const { rows: [login] } = await pool.query(`
        select not r.rolsuper and not r.rolbypassrls and not r.rolcreaterole and not r.rolcreatedb
          and pg_has_role(r.oid, 'bridge_research_runtime', 'MEMBER')
          and not pg_has_role(r.oid, 'bridge_research_owner', 'MEMBER')
          and not pg_has_role(r.oid, 'bridge_research_cleanup', 'MEMBER')
          and not pg_has_role(r.oid, 'service_role', 'MEMBER')
          and not has_table_privilege(r.oid, 'public.erp_connections', 'SELECT, INSERT, UPDATE, DELETE')
          and not has_table_privilege(r.oid, 'public.bridge_devices', 'SELECT, INSERT, UPDATE, DELETE')
          and not has_any_column_privilege(r.oid, 'public.erp_connections', 'SELECT, INSERT, UPDATE')
          and not has_any_column_privilege(r.oid, 'public.bridge_devices', 'SELECT, INSERT, UPDATE') as ok
        from pg_roles r where r.rolname = current_user`);
      if (!login?.ok) throw new Error("Bridge research runtime login exceeds its database privileges");
      return pool;
    } catch {
      await pool.end();
      throw new Error("Bridge research database login or migration is unavailable");
    }
  })().catch((error) => { verifiedPool = undefined; throw error; });
  return verifiedPool;
}

export async function callTallyResearchQueue(action: string, input: Record<string, unknown>) {
  const { rows: [row] } = await (await tallyResearchPool()).query("select bridge_research.queue($1,$2) as result", [action, input]);
  return row?.result;
}
