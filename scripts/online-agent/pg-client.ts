/** Just enough of the database client for these tests: the calls the online agent makes, as real SQL in an in-process Postgres. */
import { PGlite, types } from "@electric-sql/pglite";

const iso = (v: string) => new Date(v).toISOString().replace("Z", "+00:00"), parsers = { [types.TIMESTAMPTZ]: iso, [types.DATE]: (v: string) => v };
export function pgClient(pg: PGlite): any {
  const run = async (sql: string, args: unknown[]) => { try { return { data: (await pg.query<any>(sql, args, { parsers })).rows, error: null }; } catch (error) { return { data: null, error }; } };
  const from = (table: string) => {
    const where: string[] = [], args: unknown[] = []; let verb = "select", cols = "*", tail = "", head = false, values: Record<string, unknown> = {}, back = "";
    const p = (v: unknown) => `$${args.push(v)}`, add = (sql: string) => { where.push(sql); return q; }, by = (op: string) => (c: string, v: unknown) => add(`${c} ${op} ${p(v)}`);
    const exec = async () => {
      const keys = Object.keys(values), set = verb === "update" ? keys.map((k) => `${k} = ${p(values[k])}`).join(", ") : "", put = verb === "insert" ? keys.map((k) => p(values[k])).join(", ") : "", cond = where.length ? ` where ${where.join(" and ")}` : "", end = back ? ` returning ${back}` : "";
      const r = await run(verb === "insert" ? `insert into ${table}(${keys}) values (${put})${end}` : verb === "update" ? `update ${table} set ${set}${cond}${end}` : `select ${head ? "count(*)::int as n" : cols} from ${table}${cond}${tail}`, args);
      return head && r.data ? { count: r.data[0].n, data: null, error: null } : r;
    };
    const q: any = {
      select: (c = "*", o: { head?: boolean } = {}) => { if (verb === "select") { cols = c; head = Boolean(o.head); } else back = c; return q; }, insert: (v: any) => { verb = "insert"; values = v; return q; }, update: (v: any) => { verb = "update"; values = v; return q; },
      eq: by("="), gt: by(">"), gte: by(">="), lt: by("<"), in: (c: string, v: unknown[]) => add(`${c} = any(${p(v)})`), is: (c: string, v: unknown) => add(`${c} is ${v}`), not: (c: string, op: string, v: unknown) => add(`${c} ${op} not ${v}`),
      match: (o: Record<string, unknown>) => { for (const [c, v] of Object.entries(o)) by("=")(c, v); return q; }, or: (s: string) => add(`(${s.split(",").map((x) => { const [c, , v] = x.split("."); return `${c} = ${p(v)}`; }).join(" or ")})`),
      order: (c: string, o: { ascending?: boolean } = {}) => { tail += ` order by ${c}${o.ascending === false ? " desc" : ""}`; return q; }, limit: (n: number) => { tail += ` limit ${n}`; return q; },
      maybeSingle: async () => { const r = await exec(); return { data: r.data?.[0] ?? null, error: r.error }; }, then: (yes: any, no: any) => exec().then(yes, no),
    };
    return q;
  };
  return { from, rpc: async (name: string, o: Record<string, unknown>) => { const r = await run(`select public.${name}(${Object.keys(o).map((k, i) => `${k} => $${i + 1}`).join(", ")}) as v`, Object.values(o)); return { data: r.data?.[0]?.v ?? null, error: r.error }; } };
}
