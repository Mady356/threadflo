// The public address, end to end: the request as a browser sends it, the real route and database client, and the database call
// unpacked the way hosted Supabase does it. The store and the AI answer in this process, so nothing leaves the machine.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { MOST } from "../../lib/online-agent/rules";
import { SAMPLE_SETTINGS } from "../../lib/online-agent/sample";

const SHOP = "00000000-0000-4000-8000-000000000001", STORE = "kesar-lane.myshopify.com", HOST = "kesarlane.example", REF = "abcdefghij0123456789", API = "https://app.threadflo.in/api/shop-chat";
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const lehenga = { id: "gid://shopify/Product/9001", handle: "maroon-lehenga", title: "Maroon Silk Lehenga Set", description: { plain: "Silk blend." }, price_range: { min: { amount: 1250000, currency: "INR" }, max: { amount: 1250000, currency: "INR" } }, options: [{ name: "Size", values: [{ label: "M", available: true }] }] };

async function rig(t: { after: (f: () => void) => void }) {
  const real = globalThis.fetch, env = { ...process.env }; t.after(() => { globalThis.fetch = real; process.env = env; });
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_x", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x", SATVASEEKR_APP_ENV: "development", THREADFLO_ONLINE_AGENT: SHOP, THREADFLO_ONLINE_AGENT_KEY: "agent-key", OPENAI_API_KEY: "bills-key" });
  const pg = new PGlite(), rows = async (sql: string, args: unknown[] = []) => (await pg.query<any>(sql, args)).rows;
  await pg.exec(`create role anon; create role authenticated; create role service_role; create table businesses(id uuid primary key); insert into businesses values ('${SHOP}');
    create table provider_connections(business_id uuid not null, provider text not null, account_id text not null, account_name text, primary key (business_id, provider)); insert into provider_connections values ('${SHOP}', 'shopify', '${STORE}', 'Kesar Lane');`);
  await pg.exec(readFileSync("supabase/migrations/20261225230000_online_agent.sql", "utf8"));
  await rows("insert into online_agents(business_id, shop, domains, live, settings, fee_share, fee_most, month_most) values ($1, $2, $3, true, $4, 200, 10000, 200000)", [SHOP, STORE, [HOST, STORE], SAMPLE_SETTINGS]);
  const args = new Map((await rows("select proname, pg_get_function_identity_arguments(oid) a from pg_proc where proname like 'online\\_agent\\_%'")).map((f) => [f.proname, f.a as string])), ai: { key: string; body: any }[] = []; let down = false;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input)), body = JSON.parse(String(init.body ?? "null")), auth = new Headers(init.headers).get("authorization") ?? "";
    if (url.host === `${REF}.supabase.co`) {
      const name = /\/rpc\/(\w+)$/.exec(url.pathname)?.[1]; if (!name) return json([]); // no sizes matched to Threadflo items
      const given = args.get(name)!.split(", ").filter((a) => a.split(" ")[0] in body);
      try { const v = (await rows(`select public.${name}(${given.map((a) => a.split(" ")[0]).map((n) => `${n} => x.${n}`).join(", ")}) v from json_to_record($1::json) as x(${given.join(", ")})`, [JSON.stringify(body)]))[0]?.v; return json(v === "" ? null : v ?? null); }
      catch (e) { const { code, message } = e as { code: string; message: string }; return json({ code, message }, 400); }
    }
    if (url.host === "api.openai.com") {
      ai.push({ key: auth, body }); if (down) return json({ error: "x" }, 500); const calls = ai.filter((a) => a.body.tools.length > 1).length, [name, said] = body.tools.length === 1 ? ["verdict", { wrong: false, what: "" }] : calls === 1 ? ["search", { words: "red lehenga", most: null }] : ["answer", { say: "This one is ₹12,500.", show: calls === 2 ? ["p1"] : [], choices: [], person: true, wanted: null }];
      return json({ output: [{ type: "function_call", call_id: `c${ai.length}`, name, arguments: JSON.stringify(said) }], usage: { input_tokens: 2000, output_tokens: 100 } });
    }
    if (url.host === HOST && url.pathname === "/api/ucp/mcp") return json({ result: { structuredContent: { products: [lehenga] } } });
    throw Error(`${url.href} should not be asked`);
  }) as typeof fetch;
  const route = await import("../../app/api/shop-chat/route");
  const post = async (body: unknown, headers: Record<string, string> = {}) => { const r = await route.POST(new Request(API, { method: "POST", headers: { origin: `https://${HOST}`, "x-real-ip": "203.0.113.7", "content-type": "text/plain", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) })); return { status: r.status, body: await r.json(), headers: r.headers }; };
  return { rows, ai, post, card: async (shop: string) => (await route.GET(new Request(`${API}?shop=${shop}`))).json(), fail: () => { down = true; } };
}

test("a question from the store's page is answered on the agent's own key, stored, counted, and shown to that page only", async (t) => {
  const { rows, ai, post, card } = await rig(t), { status, body, headers } = await post({ shop: STORE, say: "a red lehenga", country: "IN", currency: "INR", language: "en" });
  assert.equal(status, 200); assert.deepEqual(Object.keys(body).sort(), ["chat", "choices", "pieces", "ref", "say", "whatsapp"]); assert.equal(body.say, "This one is ₹12,500."); assert.equal(body.pieces[0].handle, "maroon-lehenga"); assert.match(body.whatsapp, /^https:\/\/wa\.me\/919800000001\?text=/); assert.equal(headers.get("cache-control"), "no-store"); assert.equal(headers.get("set-cookie"), null);
  assert.deepEqual([...new Set(ai.map((a) => a.key))], ["Bearer agent-key"]); assert.ok(ai.every((a) => a.body.store === false)); assert.deepEqual(ai.map((a) => a.body.tools.length), [5, 5, 1]);
  const [chat] = await rows("select asks, talk, shown, cost, busy_until from online_agent_chats"); assert.deepEqual([chat.asks, chat.talk.length, chat.shown, chat.busy_until], [1, 2, [lehenga.id], null]); assert.equal(chat.cost, 900); assert.equal((await rows("select cost from online_agent_days where who = ''"))[0].cost, 900);
  assert.equal((await post({ shop: STORE, chat: body.chat, added: true })).status, 200); assert.equal((await post({ shop: STORE, chat: body.chat, say: "and in green?" })).body.chat, body.chat); assert.deepEqual((await rows("select asks, adds from online_agent_chats")), [{ asks: 2, adds: 1 }]);
  assert.equal((await card(STORE)).name, "Kesar Lane assistant"); assert.deepEqual(await card("other.myshopify.com"), { on: false }); assert.deepEqual(await card("'; drop table x"), { on: false });
});
test("anything else is turned away before the AI is asked", async (t) => {
  const { ai, post, rows } = await rig(t), say = "hi", try_ = async (body: unknown, headers?: Record<string, string>) => { const r = await post(body, headers); return [r.status, r.body.code]; };
  assert.deepEqual(await try_({ shop: STORE, say }, { origin: "https://evil.example" }), [404, "off"]); assert.deepEqual(await try_({ shop: STORE, say }, { origin: "null" }), [404, "off"]); assert.deepEqual(await try_({ shop: STORE, say, trial: SHOP, p_trial: true, host: HOST }, { origin: "https://evil.example" }), [404, "off"]);
  assert.deepEqual(await try_({ shop: "other.myshopify.com", say }), [404, "off"]); assert.deepEqual(await try_({ shop: STORE, say: { a: 1 } }), [400, "empty"]); assert.deepEqual(await try_("not json"), [400, "bad"]); assert.deepEqual(await try_("null"), [400, "bad"]); assert.deepEqual(await try_({ shop: STORE, say: "x".repeat(9000) }), [413, "long"]);
  assert.equal(ai.length, 0); assert.equal((await rows("select count(*)::int n from online_agent_chats"))[0].n, 0);
});
test("without the agent's own key nobody is answered, and a failing AI leaves the chat usable and its cost counted", async (t) => {
  const { ai, post, rows, fail } = await rig(t); delete process.env.THREADFLO_ONLINE_AGENT_KEY; const none = await post({ shop: STORE, say: "hi" }); assert.deepEqual([none.status, none.body.code], [503, "down"]); assert.equal(ai.length, 0); assert.equal((await rows("select cost from online_agent_days where who = ''"))[0].cost, 0);
  process.env.THREADFLO_ONLINE_AGENT_KEY = "agent-key"; fail(); assert.equal((await post({ shop: STORE, say: "hi" })).status, 503); assert.equal((await rows("select cost from online_agent_days where who = ''"))[0].cost, MOST.unknown); assert.deepEqual(await rows("select busy_until from online_agent_chats where busy_until is not null"), []);
});
test("the daily clean-up answers only the timer that knows the secret", async (t) => {
  const { rows } = await rig(t), { GET } = await import("../../app/api/online-agent/daily/route"), call = async (authorization?: string) => (await GET(new Request("https://app.threadflo.in/api/online-agent/daily", { headers: authorization ? { authorization } : {} }))).status;
  delete process.env.CRON_SECRET; assert.equal(await call("Bearer "), 401); assert.equal(await call("Bearer undefined"), 401); process.env.CRON_SECRET = "a-long-secret"; process.env.THREADFLO_ONLINE_AGENT = ""; assert.equal(await call(), 401); assert.equal(await call("Bearer a-long-secreT"), 401);
  await rows("insert into online_agent_chats(business_id, key_hash, ref, last_at, talk) values ($1, repeat('a', 64), 'abcdefgh2345', now() - interval '31 days', '[{\"who\":\"shopper\"}]')", [SHOP]); assert.equal(await call("Bearer a-long-secret"), 200); assert.deepEqual((await rows("select talk from online_agent_chats"))[0].talk, []);
});
