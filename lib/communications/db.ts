import type { Pool } from "pg";
import { productionLocalDB } from "@/lib/server/production-workspace";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Minimal storage adapter for Communications. One implementation of the
 * domain logic runs against either the isolated local Postgres used by tests
 * and local dev (the same pool Production uses) or the Supabase service role.
 * Atomic steps live in SQL functions (migration 055) and go through rpc().
 */

type Primitive = string | number | boolean;
export type Cond =
  | Primitive
  | null
  | { in: Primitive[] }
  | { neq: Primitive }
  | { gte: Primitive }
  | { gt: Primitive }
  | { lt: Primitive }
  | { lte: Primitive }
  | { isNull: boolean };
export type Where = Record<string, Cond>;
export type SelectOptions = { order?: [string, "asc" | "desc"][]; limit?: number; columns?: string };

export interface CommsDB {
  readonly kind: "pg" | "supabase";
  select<T = Record<string, any>>(table: string, where: Where, opts?: SelectOptions): Promise<T[]>;
  insert<T = Record<string, any>>(table: string, rows: Record<string, unknown> | Record<string, unknown>[], opts?: { onConflict?: string[]; ignoreDuplicates?: boolean }): Promise<T[]>;
  update<T = Record<string, any>>(table: string, where: Where, patch: Record<string, unknown>): Promise<T[]>;
  /** Set-returning function: rows. */
  rpcRows<T = Record<string, any>>(fn: string, args: Record<string, unknown>): Promise<T[]>;
  /** Scalar/jsonb/void function: its value. */
  rpcValue<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T>;
}

export class CommsUnavailableError extends Error {
  constructor(message = "Communications storage is not configured.") {
    super(message);
  }
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
function ident(name: string) {
  if (!IDENT.test(name)) throw Error(`Invalid identifier ${name}`);
  return name;
}

// jsonb values (objects and arrays) are passed as JSON text; Communications has no array-typed columns.
const value = (v: unknown) => (v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);

class PgCommsDB implements CommsDB {
  readonly kind = "pg" as const;
  constructor(private pool: Pool) {}

  private where(where: Where, params: unknown[]) {
    const parts: string[] = [];
    for (const [key, cond] of Object.entries(where)) {
      const col = ident(key);
      if (cond === null) parts.push(`${col} is null`);
      else if (typeof cond !== "object") {
        params.push(cond);
        parts.push(`${col} = $${params.length}`);
      } else if ("in" in cond) {
        if (!cond.in.length) parts.push("false");
        else {
          params.push(cond.in);
          parts.push(`${col} = any($${params.length})`);
        }
      } else if ("isNull" in cond) parts.push(`${col} is ${cond.isNull ? "" : "not "}null`);
      else {
        const [op, v] = Object.entries(cond)[0] as [string, Primitive];
        const sql = { neq: "<>", gte: ">=", gt: ">", lt: "<", lte: "<=" }[op];
        if (!sql) throw Error(`Unsupported operator ${op}`);
        params.push(v);
        parts.push(`${col} ${sql} $${params.length}`);
      }
    }
    return parts.length ? ` where ${parts.join(" and ")}` : "";
  }

  async select<T>(table: string, where: Where, opts: SelectOptions = {}) {
    const params: unknown[] = [];
    const columns = opts.columns ? opts.columns.split(",").map((c) => ident(c.trim())).join(",") : "*";
    let sql = `select ${columns} from public.${ident(table)}${this.where(where, params)}`;
    if (opts.order?.length) sql += ` order by ${opts.order.map(([c, d]) => `${ident(c)} ${d === "desc" ? "desc" : "asc"}`).join(", ")}`;
    if (opts.limit) sql += ` limit ${Math.max(1, Math.floor(opts.limit))}`;
    return (await this.pool.query(sql, params)).rows as T[];
  }

  async insert<T>(table: string, rows: Record<string, unknown> | Record<string, unknown>[], opts: { onConflict?: string[]; ignoreDuplicates?: boolean } = {}) {
    const list = Array.isArray(rows) ? rows : [rows];
    if (!list.length) return [];
    const cols = Object.keys(list[0]).map(ident);
    const params: unknown[] = [];
    const values = list.map((r) => `(${cols.map((c) => {
      params.push(value(r[c]));
      return `$${params.length}`;
    }).join(",")})`);
    let sql = `insert into public.${ident(table)} (${cols.join(",")}) values ${values.join(",")}`;
    if (opts.ignoreDuplicates) sql += opts.onConflict?.length ? ` on conflict (${opts.onConflict.map(ident).join(",")}) do nothing` : " on conflict do nothing";
    return (await this.pool.query(`${sql} returning *`, params)).rows as T[];
  }

  async update<T>(table: string, where: Where, patch: Record<string, unknown>) {
    const params: unknown[] = [];
    const sets = Object.entries(patch).map(([k, v]) => {
      params.push(value(v));
      return `${ident(k)} = $${params.length}`;
    });
    if (!sets.length) return [];
    const sql = `update public.${ident(table)} set ${sets.join(", ")}${this.where(where, params)} returning *`;
    return (await this.pool.query(sql, params)).rows as T[];
  }

  private call(fn: string, args: Record<string, unknown>) {
    const entries = Object.entries(args);
    return {
      sql: `${ident(fn)}(${entries.map(([k], i) => `${ident(k)} => $${i + 1}`).join(", ")})`,
      params: entries.map(([, v]) => value(v)),
    };
  }

  async rpcRows<T>(fn: string, args: Record<string, unknown>) {
    const { sql, params } = this.call(fn, args);
    return (await this.pool.query(`select * from ${sql}`, params)).rows as T[];
  }

  async rpcValue<T>(fn: string, args: Record<string, unknown>) {
    const { sql, params } = this.call(fn, args);
    return (await this.pool.query(`select ${sql} as v`, params)).rows[0]?.v as T;
  }
}

class SupabaseCommsDB implements CommsDB {
  readonly kind = "supabase" as const;
  private get client() {
    return createSupabaseAdminClient();
  }

  private apply(query: any, where: Where) {
    for (const [key, cond] of Object.entries(where)) {
      ident(key);
      if (cond === null) query = query.is(key, null);
      else if (typeof cond !== "object") query = query.eq(key, cond);
      else if ("in" in cond) query = query.in(key, cond.in);
      else if ("isNull" in cond) query = cond.isNull ? query.is(key, null) : query.not(key, "is", null);
      else if ("neq" in cond) query = query.neq(key, cond.neq);
      else if ("gte" in cond) query = query.gte(key, cond.gte);
      else if ("gt" in cond) query = query.gt(key, cond.gt);
      else if ("lt" in cond) query = query.lt(key, cond.lt);
      else if ("lte" in cond) query = query.lte(key, cond.lte);
    }
    return query;
  }

  private check<T>(result: { data: T; error: { message: string; code?: string } | null }, what: string): T {
    if (result.error) {
      const err = new CommsUnavailableError(`Communications storage failed (${what}). Verify migration 055.`);
      (err as any).code = result.error.code;
      throw err;
    }
    return result.data;
  }

  async select<T>(table: string, where: Where, opts: SelectOptions = {}) {
    let query = this.apply(this.client.from(ident(table)).select(opts.columns || "*"), where);
    for (const [c, d] of opts.order || []) query = query.order(ident(c), { ascending: d !== "desc" });
    if (opts.limit) query = query.limit(opts.limit);
    return (this.check(await query, `select ${table}`) || []) as T[];
  }

  async insert<T>(table: string, rows: Record<string, unknown> | Record<string, unknown>[], opts: { onConflict?: string[]; ignoreDuplicates?: boolean } = {}) {
    const query = opts.ignoreDuplicates
      ? this.client.from(ident(table)).upsert(rows as any, { onConflict: opts.onConflict?.join(","), ignoreDuplicates: true })
      : this.client.from(ident(table)).insert(rows as any);
    return (this.check(await query.select(), `insert ${table}`) || []) as T[];
  }

  async update<T>(table: string, where: Where, patch: Record<string, unknown>) {
    const query = this.apply(this.client.from(ident(table)).update(patch as any), where);
    return (this.check(await query.select(), `update ${table}`) || []) as T[];
  }

  async rpcRows<T>(fn: string, args: Record<string, unknown>) {
    return (this.check(await this.client.rpc(ident(fn), args), fn) || []) as T[];
  }

  async rpcValue<T>(fn: string, args: Record<string, unknown>) {
    return this.check(await this.client.rpc(ident(fn), args), fn) as T;
  }
}

let override: CommsDB | null = null;

/** Local isolated Postgres when configured (tests, dev:comms), else Supabase, else unavailable. */
export function commsDB(): CommsDB {
  if (override) return override;
  const local = productionLocalDB();
  if (local) return new PgCommsDB(local);
  if (hasSupabaseAdminClient()) return new SupabaseCommsDB();
  throw new CommsUnavailableError();
}

export function commsConfigured() {
  try {
    commsDB();
    return true;
  } catch {
    return false;
  }
}

export function pgCommsDB(pool: Pool): CommsDB {
  return new PgCommsDB(pool);
}

export function setCommsDBForTests(db: CommsDB | null) {
  override = db;
}
