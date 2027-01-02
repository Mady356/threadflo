import type { PGlite } from "@electric-sql/pglite";

/** The parts of the database client this code uses, over real SQL, as the server's own role. */
export function client(pg: PGlite, log: string[], removed: string[]): any {
  const run = async (sql: string, args: unknown[]) => { log.push(sql); try { return { data: (await pg.query(sql, args)).rows as any[], error: null }; } catch (error) { return { data: null, error }; } };
  const json = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v);
  return {
    from(table: string) {
      const args: unknown[] = [], where: string[] = []; let cols = "*", tail = "", verb = "select", values: any, conflict = "", one = false; const p = (v: unknown) => `$${args.push(json(v))}`;
      const q: any = { select: (c: string) => { cols = c; return q; }, insert: (v: any) => { verb = "insert"; values = v; return q; }, update: (v: any) => { verb = "update"; values = v; return q; }, upsert: (v: any, o: any) => { verb = "insert"; values = v; conflict = o.onConflict; return q; },
        eq: (c: string, v: unknown) => { where.push(`${c} = ${p(v)}`); return q; }, is: (c: string, _null: null) => { where.push(`${c} is null`); return q; }, neq: (c: string, v: unknown) => { where.push(`${c} <> ${p(v)}`); return q; }, gte: (c: string, v: unknown) => { where.push(`${c} >= ${p(v)}`); return q; }, lt: (c: string, v: unknown) => { where.push(`${c} < ${p(v)}`); return q; }, in: (c: string, v: unknown[]) => { where.push(`${c}::text = any(${p(v)}::text[])`); return q; }, ilike: (c: string, v: unknown) => { where.push(`${c} ilike ${p(v)}`); return q; }, match: (m: object) => { for (const [c, v] of Object.entries(m)) q.eq(c, v); return q; },
        order: (c: string, o?: any) => { tail = ` order by ${c}${o?.ascending === false ? " desc" : ""}`; return q; }, limit: (n: number) => { tail += ` limit ${n}`; return q; }, maybeSingle: () => { one = true; return q; },
        then: (ok: any, no: any) => { const names: string[] = values ? Object.keys(values) : [], cond = () => (where.length ? ` where ${where.join(" and ")}` : "");
          const sql = verb === "select" ? `select ${cols} from ${table}${cond()}${tail}` : verb === "update" ? `update ${table} set ${names.map((k) => `${k} = ${p(values[k])}`).join(", ")}${cond()} returning ${cols}` : `insert into ${table}(${names.join(",")}) values(${names.map((k) => p(values[k])).join(",")})${conflict ? ` on conflict(${conflict}) do update set ${names.map((k) => `${k} = excluded.${k}`).join(", ")}` : ""} returning ${cols}`;
          return run(sql, args).then((r) => (one && r.data ? { data: r.data[0] ?? null, error: null } : r)).then((r) => (r.data ? { ...r, data: JSON.parse(JSON.stringify(r.data)) } : r)).then(ok, no); } };
      return q;
    },
    /** Answers as the real one does: a list from a function that returns many, one value from the rest. */
    rpc: async (name: string, a: object) => {
      const about = (await pg.query<{ many: boolean; args: string }>("select proretset as many, pg_get_function_arguments(oid) as args from pg_proc where proname = $1", [name])).rows[0];
      const keys = Object.keys(a), r = await run(`select * from ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")})`, Object.entries(a).map(([k, v]) => (about.args.includes(`${k} jsonb`) ? JSON.stringify(v) : v)));
      if (!r.data) return r;
      const rows = JSON.parse(JSON.stringify(r.data)).map((x: any) => (name in x ? x[name] : x));
      return { data: about.many ? rows : rows[0] ?? null, error: null };
    },
    storage: { from: () => ({ upload: async (f: string) => { log.push(`upload ${f}`); return { error: null }; }, remove: async (f: string[]) => { removed.push(...f); return { error: null }; }, createSignedUrl: async (f: string) => ({ data: { signedUrl: `https://files.test/${f}` }, error: null }) }) },
  };
}
