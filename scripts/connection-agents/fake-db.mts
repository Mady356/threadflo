/**
 * A made-up database behind the real Supabase client, for tests of the agents on a shop's connections. No network:
 * any address but this one fails the test, so no test can ever call a provider.
 * Import this before anything that reads the environment.
 */
import assert from "node:assert/strict";

Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59997", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" });
delete process.env.THREADFLO_SALES_TEST_DATABASE_URL;

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const business = uuid(1), group = uuid(2), entity = uuid(3), otherEntity = uuid(4), userId = uuid(5), otherBusiness = uuid(99);
export const actor = (role = "owner", businessId = business) => ({ userId, businessId, businessGroupId: group, role, isDemo: false }) as any;
/** The stores a person may see, in place of the real look-up. */
export const stores = async () => [entity];

type Call = { path: string; method: string; body: any };
export type Fake = { tables: Record<string, any[]>; rpc: Record<string, (body: any) => unknown>; calls: Call[]; broken: Set<string>; reset: (tables?: Record<string, any[]>) => void };
const compare: Record<string, (have: string, want: string) => boolean> = { gte: (a, b) => a >= b, lte: (a, b) => a <= b, gt: (a, b) => a > b, lt: (a, b) => a < b, neq: (a, b) => a !== b };

export function installFakeDatabase(): Fake {
  const fake: Fake = { tables: {}, rpc: {}, calls: [], broken: new Set(), reset(tables = {}) { fake.tables = tables; fake.rpc = {}; fake.calls = []; fake.broken = new Set(); } };
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(String(typeof input === "string" || input instanceof URL ? input : input.url));
    assert.equal(url.host, "127.0.0.1:59997", "nothing outside the made-up database is ever called: " + url.host);
    const name = url.pathname.split("/").pop()!, method = init.method ?? "GET", body = init.body ? JSON.parse(String(init.body)) : null;
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
    fake.calls.push({ path: url.pathname + decodeURIComponent(url.search), method, body });
    if (fake.broken.has(name)) return json({ message: "down" }, 500);
    if (url.pathname.includes("/rpc/")) {
      const fn = fake.rpc[name];
      assert.ok(fn, "unexpected function " + name);
      return json(await fn(body));
    }
    assert.equal(method, "GET", name + " is only read");
    let rows = fake.tables[name];
    assert.ok(rows, "unexpected table " + name);
    for (const [key, value] of url.searchParams) {
      if (["select", "limit", "order", "offset"].includes(key)) continue;
      const found = /^(eq|in|gte|lte|gt|lt|neq|is)\.(.*)$/s.exec(value);
      assert.ok(found, `unexpected filter ${key}=${value}`);
      const [, op, want] = found, wanted = op === "in" ? want.slice(1, -1).split(",").map(v => v.replace(/^"|"$/g, "")) : [want];
      rows = rows.filter(row => op === "eq" || op === "in" ? wanted.includes(String(row[key])) : op === "is" ? (want === "null") === (row[key] === null || row[key] === undefined) : compare[op](String(row[key]), want));
    }
    return json(rows);
  }) as typeof fetch;
  return fake;
}
/** True when no call so far asked for a stored token or for every column of a connection. */
export const noTokensRead = (fake: Fake) => fake.calls.every(call => !/ciphertext|provider_connections\?select=\*|accounting_connections\?select=\*|meta_ads_connections\?select=\*/.test(call.path));
