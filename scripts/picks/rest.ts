// A stand-in for Supabase on an in-process Postgres, for the picks checks: the real client library speaks to it, so the
// queries are the ones the app sends. Only what those queries use. `serve` answers one request; nothing leaves this machine.
import type { PGlite } from "@electric-sql/pglite";

export type Stand = { pg: PGlite; files: Map<string, Buffer>; log: string[]; fail: string; user?: Record<string, unknown> };
const name = (s: string) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Error(`Not a name: ${s}`); return `"${s}"`; };
const column = (c: string) => { const [, alias, path] = /^(?:([a-z_]+):)?(.+)$/.exec(c)!; return path === "*" ? "*" : path.includes("->") ? `${path.replace(/(->>?)([a-z_]+)/g, "$1'$2'")} as ${name(alias)}` : name(path); };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export async function serve(s: Stand, request: Request): Promise<Response> {
  const url = new URL(request.url), path = decodeURIComponent(url.pathname), query = [...url.searchParams], prefer = request.headers.get("prefer") || "";
  if (path === "/auth/v1/user") return s.user && request.headers.get("authorization")?.length ? json(s.user) : json({ msg: "no session" }, 401);
  if (path.startsWith("/storage/v1/object/")) { const file = s.files.get(path.split("/").slice(5).join("/")); return file ? new Response(new Uint8Array(file)) : json({ message: "missing" }, 404); }
  const args: unknown[] = [], p = (v: unknown) => `$${args.push(v)}`, body = ["POST", "PATCH"].includes(request.method) ? await request.json().catch(() => ({})) : null;
  const run = async (sql: string) => { s.log.push(sql); if (s.fail && sql.includes(s.fail)) throw Error("down"); return (await s.pg.query<Record<string, unknown>>(sql, args)).rows; };
  try {
    const rpc = /^\/rest\/v1\/rpc\/([a-z_0-9]+)$/.exec(path)?.[1];
    if (rpc) { const keys = Object.keys(body as object), [row] = await run(`select ${name(rpc)}(${keys.map((k) => `${name(k)} => ${p((body as Record<string, unknown>)[k])}`).join(",")}) r`); return json(row.r); }
    const table = /^\/rest\/v1\/([a-z_0-9]+)$/.exec(path)?.[1]; if (!table) return json({ message: "not here" }, 404);
    const test = (col: string, op: string, value: string) => op === "eq" ? `${name(col)}::text = ${p(value)}` : op === "neq" ? `${name(col)}::text <> ${p(value)}` : op === "is" ? `${name(col)} is ${value === "null" ? "null" : "not null"}` : op === "gt" || op === "lt" ? `${name(col)} ${op === "gt" ? ">" : "<"} ${p(value)}::timestamptz` : op === "in" ? `${name(col)}::text = any(${p(value.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")))}::text[])` : (() => { throw Error(`Not known: ${op}`); })();
    const where = query.flatMap(([k, v]) => { if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) return []; if (k === "or") return [`(${v.slice(1, -1).split(",").map((c) => { const [a, op, ...rest] = c.split("."); return test(a, op, rest.join(".")); }).join(" or ")})`]; const [op, ...rest] = v.split("."); return [test(k, op, rest.join("."))]; }), cond = where.length ? ` where ${where.join(" and ")}` : "";
    if (request.method === "GET" || request.method === "HEAD") {
      const order = (url.searchParams.get("order") || "").split(",").filter(Boolean).map((o) => { const [c, way] = o.split("."); return `${name(c)}${way === "desc" ? " desc" : ""}`; }), limit = url.searchParams.get("limit"), offset = url.searchParams.get("offset");
      const rows = (await run(`select to_jsonb(found) r from (select ${(url.searchParams.get("select") || "*").split(",").map(column).join(",")} from ${name(table)}${cond}${order.length ? ` order by ${order.join(",")}` : ""}${limit ? ` limit ${Number(limit)}` : ""}${offset ? ` offset ${Number(offset)}` : ""}) found`)).map((x) => x.r);
      return json(rows, 200, prefer.includes("count=exact") ? { "content-range": `0-${Math.max(0, rows.length - 1)}/${rows.length}` } : {});
    }
    if (request.method === "DELETE") { await run(`delete from ${name(table)}${cond}`); return json(null, 204); }
    if (request.method === "PATCH") { const keys = Object.keys(body as object).map(name); await run(`update ${name(table)} set (${keys}) = row(${keys.map((k) => `x.${k}`)}) from json_populate_record(null::${name(table)}, ${p(JSON.stringify(body))}::json) x${cond.replace(/ (where|and|or) "/g, ` $1 ${name(table)}."`)}`); return json(null, 204); }
    const rows = [body].flat() as object[], keys = Object.keys(rows[0]).map(name), target = url.searchParams.get("on_conflict")?.split(",").map(name);
    await run(`insert into ${name(table)}(${keys}) select ${keys} from json_populate_recordset(null::${name(table)}, ${p(JSON.stringify(rows))}::json)${target ? ` on conflict (${target}) do ${prefer.includes("ignore-duplicates") ? "nothing" : `update set ${keys.map((k) => `${k} = excluded.${k}`)}`}` : ""}`);
    return json(null, 201);
  } catch (e) { return json({ message: (e as Error).message }, 500); }
}
