import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { Pool, types } from "pg";

export type ProductionFixtureDB = {
  native: boolean;
  exec(sql: string): Promise<unknown>;
  query<T>(sql: string, params?: any[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
};
/** Optional real-Postgres adapter, restricted to a fresh, explicitly named
 * loopback fixture database. Never clears/reuses a database or contacts hosted
 * Supabase. PGlite remains the fast default for these same SQL assertions. */
export async function productionFixtureDB(): Promise<ProductionFixtureDB> {
  const configured = process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL;
  if (!configured) {
    const db = new PGlite();
    return {
      native: false,
      exec: (sql) => db.exec(sql),
      query: <T>(sql: string, params?: any[]) => db.query<T>(sql, params),
      close: () => db.close(),
    };
  }
  const url = new URL(configured);
  assert(
    ["127.0.0.1", "localhost"].includes(url.hostname) &&
      /^\/threadflo_production_fixture_[a-z0-9_]+$/.test(url.pathname),
    "Explicit isolated Production fixture database required",
  );
  const pool = new Pool({
    connectionString: configured,
    max: 6,
    types: {
      getTypeParser: (oid: number, format?: any) =>
        oid === 20
          ? (value: string) => Number(value)
          : types.getTypeParser(oid, format),
    },
  });
  const existing = await pool.query(
    "select count(*)::int n from information_schema.tables where table_schema='public'",
  );
  if (existing.rows[0].n !== 0) {
    await pool.end();
    throw Error(
      "Fixture database must be empty; existing data will not be changed",
    );
  }
  return {
    native: true,
    exec: (sql) =>
      pool.query(
        /if not exists\(select 1 from pg_roles/.test(sql) ? sql : sql.replace(
          /create role (anon|authenticated|service_role);/gi,
          (_, role: string) =>
            `do $$begin if not exists(select 1 from pg_roles where rolname='${role.toLowerCase()}') then create role ${role.toLowerCase()};end if;end$$;`,
        ),
      ),
    query: async <T>(sql: string, params?: any[]) => ({
      rows: (await pool.query(sql, params)).rows as T[],
    }),
    close: () => pool.end(),
  };
}
