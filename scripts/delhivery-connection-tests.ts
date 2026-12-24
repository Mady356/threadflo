/** Delhivery merchant connection: the one tracking read, and the table rules. No network; the database is in-process. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { cleanToken, cleanWaybill, track } from "../lib/integrations/providers/delhivery";

const code = async (fn: () => unknown) => { try { await fn(); return "ok"; } catch (e) { return (e as { code?: string }).code ?? "threw"; } };
const token = "fixture-token-0001", waybill = "12345678901234";
const shipment = { AWB: waybill, Client: "Fixture Caps", Status: { Status: "In Transit", StatusDateTime: "2026-12-20T10:00:00" }, Consignee: { Name: "Private Person", Telephone1: "9999999999" } };

async function main() {
  assert.equal(cleanToken(` Token ${token} `), token, "a pasted header value is accepted");
  for (const bad of ["", "short", "has space inside it", "line\nbreak-token", 5, null]) assert.equal(await code(() => cleanToken(bad)), "token_invalid");
  assert.equal(cleanWaybill("1234 5678 9012 34"), waybill);
  for (const bad of ["", "123", "12345678,87654321", "../orders", undefined]) assert.equal(await code(() => cleanWaybill(bad)), "waybill_invalid");

  const sent: { url: string; init: RequestInit }[] = [];
  const answer = (body: unknown, status = 200) => (async (url: any, init: any) => { sent.push({ url: String(url), init }); return new Response(typeof body === "string" ? body : JSON.stringify(body), { status }); }) as typeof fetch;
  const read = await track(token, waybill, answer({ ShipmentData: [{ Shipment: shipment }] }));
  assert.deepEqual(read, { client: "Fixture Caps", waybill, shipmentStatus: "In Transit", statusAt: "2026-12-20T10:00:00" }, "customer details are dropped");
  assert.equal(sent[0].url, `https://track.delhivery.com/api/v1/packages/json/?waybill=${waybill}`);
  assert.equal(sent[0].init.method, "GET");
  assert.equal(sent[0].init.redirect, "error", "the token cannot follow a redirect to another host");
  assert.equal(new Headers(sent[0].init.headers).get("authorization"), `Token ${token}`);
  assert.ok(!sent[0].url.includes(token));

  const cases: [unknown, number, string][] = [
    [{}, 401, "reauthorise"], [{}, 403, "reauthorise"], [{}, 429, "rate_limited"], [{}, 500, "read_failed"], ["<html>", 200, "read_failed"],
    [{ Success: false, Error: "No such waybill" }, 200, "waybill_not_found"], [{ ShipmentData: [] }, 200, "waybill_not_found"],
    [{ ShipmentData: [{ Shipment: { ...shipment, AWB: "99999999999999" } }] }, 200, "read_failed"],
  ];
  for (const [body, status, expected] of cases) assert.equal(await code(() => track(token, waybill, answer(body, status))), expected, `${status} ${JSON.stringify(body)}`);
  assert.equal(await code(() => track(token, waybill, (async () => { throw Error("offline"); }) as typeof fetch)), "read_failed");

  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create table public.businesses(id uuid primary key);");
  await db.exec(readFileSync("supabase/migrations/20261220100000_provider_connections.sql", "utf8"));
  const business = "77110000-0000-4000-8000-000000000001";
  await db.query("insert into businesses values($1)", [business]);
  const insert = (provider: string, account: string, scope: string[], cipher = "v1:x") =>
    db.query("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values($1,$2,$3,$4,$5)", [business, provider, account, cipher, scope]);
  await insert("shopify", "example-caps.myshopify.com", ["read_products"]);
  await assert.rejects(insert("delhivery", "Fixture Caps", ["unscoped_token"]), "before the migration");
  await db.exec(readFileSync("supabase/migrations/20261223060000_courier_connections.sql", "utf8"));
  await assert.rejects(insert("delhivery", "Fixture Caps", ["read_only"]), "a Delhivery token is never recorded as read-only");
  await assert.rejects(insert("delhivery", "", ["unscoped_token"]));
  await assert.rejects(insert("delhivery", "Fixture Caps", ["unscoped_token"], "plain-token"), "an unencrypted token is refused");
  await insert("delhivery", "Fixture Caps", ["unscoped_token"]);
  await assert.rejects(insert("razorpay", "acc_1", ["read_write"]), "existing rules still hold");
  await assert.rejects(insert("razorpay", "acc_1", ["unscoped_token"]));
  await insert("razorpay", "acc_1", ["read_only"]);
  assert.equal((await db.query("select 1 from provider_connections")).rows.length, 3, "existing rows are kept");
  await assert.rejects(db.exec("set role authenticated; select * from public.provider_connections;"));
  await db.exec("reset role;");
  await db.close();
  console.log("PASS Delhivery connection: one GET to one host, token never in the URL, no customer details kept, clear failures, table rules and migration");
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
