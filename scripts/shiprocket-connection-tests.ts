/** Shiprocket merchant connection: the three requests, the password rule and the table rules. No network. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { cleanLogin, readShipments, signIn, tokenEnd } from "../lib/integrations/providers/shiprocket";

const code = async (fn: () => unknown) => { try { await fn(); return "ok"; } catch (e) { return (e as { code?: string }).code ?? "threw"; } };
const login = { email: "threadflo@example.test", password: "fixture-password" };

async function main() {
  assert.deepEqual(cleanLogin({ email: ` ${login.email} `, password: " keeps spaces " }), { email: login.email, password: " keeps spaces " });
  assert.equal(await code(() => cleanLogin({ email: "owner", password: "x" })), "email_invalid");
  assert.equal(await code(() => cleanLogin({ email: login.email, password: "" })), "login_refused");

  const sent: { url: string; init: RequestInit }[] = [];
  const answer = (body: unknown, status = 200) => (async (url: any, init: any) => { sent.push({ url: String(url), init }); return new Response(typeof body === "string" ? body : JSON.stringify(body), { status }); }) as typeof fetch;
  const session = await signIn(login, answer({ token: "fixture.token.value", company_id: 1234567, id: 99, email: login.email }));
  assert.deepEqual(session, { token: "fixture.token.value", company: "1234567" }, "the company, not the API user, is the account");
  assert.equal(sent[0].url, "https://apiv2.shiprocket.in/v1/external/auth/login");
  assert.ok(!JSON.stringify(session).includes(login.password));
  for (const status of [400, 401, 403, 422]) assert.equal(await code(() => signIn(login, answer({ message: login.password }, status))), "login_refused");
  assert.equal(await code(() => signIn(login, answer({}, 429))), "rate_limited");
  assert.equal(await code(() => signIn(login, answer({}, 500))), "read_failed");
  assert.equal(await code(() => signIn(login, answer({ token: "fixture.token.value" }))), "read_failed", "no company means no connection");
  await assert.rejects(signIn(login, (async () => { throw Error(login.password); }) as typeof fetch), (e: Error) => !e.message.includes(login.password));

  sent.length = 0;
  const read = await readShipments("fixture.token.value", answer({ data: [{ id: 1, status: "IN TRANSIT", customer_name: "Private Person", customer_phone: "9999999999" }], meta: { pagination: { total: 1248 } } }));
  assert.deepEqual(read, { shipments: 1248, latestStatus: "IN TRANSIT" }, "buyer details are dropped");
  assert.equal(sent[0].url, "https://apiv2.shiprocket.in/v1/external/shipments?page=1&per_page=1");
  assert.equal(sent[0].init.method, "GET"); assert.equal(sent[0].init.redirect, "error");
  assert.deepEqual(await readShipments("t", answer({ data: [], meta: { pagination: { total: 0 } } })), { shipments: 0, latestStatus: null });
  assert.equal(await code(() => readShipments("t", answer({}, 401))), "reauthorise");
  assert.equal(await code(() => readShipments("t", answer({}, 403))), "shipments_not_allowed");
  assert.equal(await code(() => readShipments("t", answer("<html>"))), "read_failed");

  const now = Date.parse("2026-12-23T06:00:00Z"), limit = "2027-01-02T06:00:00.000Z";
  const jwt = (exp: unknown) => `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;
  assert.equal(tokenEnd("opaque", now), limit);
  assert.equal(tokenEnd(jwt(now / 1000 + 3600), now), "2026-12-23T07:00:00.000Z");
  assert.equal(tokenEnd(jwt(now / 1000 + 999 * 86400), now), limit, "never later than 240 hours");

  const source = readFileSync("lib/integrations/providers/shiprocket.ts", "utf8");
  assert.deepEqual([...source.matchAll(/send\("([^"?]+)/g)].map((m) => m[1]).sort(), ["/auth/login", "/auth/logout", "/shipments"], "no other Shiprocket request exists");

  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create table public.businesses(id uuid primary key);");
  for (const file of ["20261220100000_provider_connections", "20261223060000_courier_connections"]) await db.exec(readFileSync(`supabase/migrations/${file}.sql`, "utf8"));
  const business = "77110000-0000-4000-8000-000000000001";
  await db.query("insert into businesses values($1)", [business]);
  const insert = (account: string, scope: string[]) => db.query("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values($1,'shiprocket',$2,'v1:x',$3)", [business, account, scope]);
  await assert.rejects(insert("1234567", ["read_only"])); await assert.rejects(insert("owner@example.test", ["unscoped_token"]));
  await insert("1234567", ["unscoped_token"]);
  await db.close();
  console.log("PASS Shiprocket connection: three requests only, password never returned or echoed, buyer details dropped, 10-day limit, clear failures, table rules");
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
