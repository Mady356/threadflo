// Joining a business with Google: the address rules, and the real SQL in an in-process Postgres.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";
import { googleRedirectUrl, googleSignInOn, insideAnotherApp, openInChrome } from "../lib/auth/google";
import { isPublicAuthPath, safeAuthNextPath } from "../lib/auth/onboarding";
import { accessLabel, firstScreen, ACCESS } from "../lib/onboarding/access";
import { branchToGive, INVITE_ROLES } from "../lib/onboarding/policy";
import { qrPath } from "../lib/onboarding/qr";
import { readStockChoice, RECORDS_TODAY, STOCK_CHOICES, teamRequestText } from "../lib/onboarding/setup";

const TOKEN = "a".repeat(43), JOIN = `/join/${TOKEN}`, ORIGIN = "https://app.example";

test("off unless the switch is exactly 1", () => {
  for (const value of [undefined, "", "0", "true", " 1"]) assert.equal(googleSignInOn(value), false);
  assert.equal(googleSignInOn("1"), true);
});

test("Google returns only to this app, and carries only an invitation", () => {
  assert.equal(googleRedirectUrl(ORIGIN), `${ORIGIN}/auth/callback`);
  assert.equal(new URL(googleRedirectUrl(ORIGIN, JOIN)).searchParams.get("next"), JOIN);
  for (const next of ["https://evil.example/", `//evil.example${JOIN}`, `${JOIN}/x`, `${JOIN}?next=https://evil.example`, "/sales", "/join/short"]) {
    assert.equal(googleRedirectUrl(ORIGIN, next), `${ORIGIN}/auth/callback`);
    assert.equal(safeAuthNextPath(next), "/");
  }
  assert.equal(safeAuthNextPath(JOIN), JOIN);
  // Reading an invitation is public. Asking to join, and seeing your own request, need a signed-in account.
  assert.equal(isPublicAuthPath(`/api/onboarding/invitations/${TOKEN}`), true);
  for (const path of [`/api/onboarding/invitations/${TOKEN}/request`, "/api/onboarding/request", "/api/onboarding/business", "/api/workspace/setup", "/more/setup"]) assert.equal(isPublicAuthPath(path), false, path);
});

test("a browser inside another app is sent to Chrome or Safari, an installed threadflo is not", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ";
  assert.equal(insideAnotherApp(`${iphone}Mobile/15E148`), true);
  assert.equal(insideAnotherApp(`${iphone}Mobile/15E148`, true), false);
  assert.equal(insideAnotherApp(`${iphone}Version/18.0 Mobile/15E148 Safari/604.1`), false);
  assert.equal(insideAnotherApp("Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 Version/4.0 Chrome/131.0 Mobile Safari/537.36"), true);
  assert.equal(insideAnotherApp("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36"), false);
});

test("access choices are the roles an invitation may carry, and never owner", () => {
  assert.deepEqual(ACCESS.map((item) => item.role), ["staff", "manager", "admin"]);
  for (const { role } of ACCESS) assert.ok((INVITE_ROLES as readonly string[]).includes(role), role);
  assert.ok(!(INVITE_ROLES as readonly string[]).includes("owner"));
  assert.equal(accessLabel("admin"), "Full access");
  assert.equal(accessLabel("staff"), "Staff");
  assert.deepEqual(firstScreen("staff"), { href: "/", label: "Open threadflo" });
  assert.equal(firstScreen("manager").href, "/");
});

test("someone moved from wider access to one kind of work keeps a branch to work in", () => {
  const branches = [{ id: "closed", is_active: false }, { id: "first", is_active: null }, { id: "second", is_active: true }];
  for (const role of ["staff", "sales", "purchase", "production"] as const) {
    assert.equal(branchToGive(role, branches, []), "first", role);
    assert.equal(branchToGive(role, branches, ["second"]), null, "a branch already given is left alone");
    assert.equal(branchToGive(role, branches, ["another-business"]), "first", "a branch in another business does not count");
  }
  for (const role of ["manager", "admin"] as const) assert.equal(branchToGive(role, branches, []), null, role);
  assert.equal(branchToGive("sales", [], []), null);
});

test("the setup choice asks where records are only when the team does the work", () => {
  assert.deepEqual(readStockChoice({ stockChoice: "fresh", recordsToday: "tally" }), { choice: "fresh", records: null });
  assert.ok(readStockChoice({ stockChoice: "team" }).error);
  assert.ok(readStockChoice({ stockChoice: "anything" }).error);
  assert.deepEqual(readStockChoice({ stockChoice: "team", recordsToday: "paper" }), { choice: "team", records: "paper" });
  assert.match(teamRequestText("tally"), /Records today: Tally/);
});

test("the QR code reads back as the link", () => {
  const link = `${ORIGIN}${JOIN}`, { path, size } = qrPath(link), scale = 4, width = size * scale, pixels = new Uint8ClampedArray(width * width).fill(255);
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) for (let i = 0; i < scale; i++) for (let j = 0; j < scale; j++) pixels[(+y * scale + i) * width + +x * scale + j] = 0;
  assert.equal(new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pixels, width, width)))).getText(), link);
});

// ---- The database
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHOP = id(1), OTHER = id(2), OWNER = id(10), ADMIN = id(11), SELLER = id(12), RIVAL = id(13), ASHA = id(20), STRANGER = id(21);
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, "utf8");

async function database() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create table auth.users(id uuid primary key);
    create table businesses(id uuid primary key default gen_random_uuid(), name text not null, created_at timestamptz default now());
    create table user_profiles(id uuid primary key default gen_random_uuid(), user_id uuid unique not null references auth.users(id), business_id uuid not null references businesses(id), full_name text not null, role text not null, updated_at timestamptz);
    create table business_groups(id uuid primary key, name text, auth_business_id uuid, is_demo boolean);
    create table company_entities(id uuid primary key default gen_random_uuid(), name text, legal_name text, entity_type text, business_group_id uuid, is_active boolean, created_at timestamptz default now());
    create table inventory_locations(id uuid primary key default gen_random_uuid(), company_entity_id uuid, business_group_id uuid, name text, location_type text, is_active boolean);
    create table entity_access(id uuid primary key default gen_random_uuid(), user_id uuid not null, company_entity_id uuid not null, permissions jsonb);
    grant usage on schema auth, public to service_role; alter default privileges grant all on tables to service_role; grant all on all tables in schema public, auth to service_role;`);
  for (const name of ["018_business_onboarding", "20261207002036_merchant_staff_invitation_acceptance", "20261226040000_google_staff_invitations"]) await pg.exec(migration(name));
  await pg.exec(`insert into auth.users select unnest(array['${[OWNER, ADMIN, SELLER, RIVAL, ASHA, STRANGER].join("','")}']::uuid[]);
    insert into businesses(id,name) values('${SHOP}','Shop'),('${OTHER}','Other'); insert into business_groups(id,name,auth_business_id) values('${SHOP}','Shop','${SHOP}'),('${OTHER}','Other','${OTHER}');
    insert into company_entities(name,business_group_id,is_active) values('Shop','${SHOP}',true),('Other','${OTHER}',true);
    insert into user_profiles(user_id,business_id,full_name,role) values('${OWNER}','${SHOP}','Owner','owner'),('${ADMIN}','${SHOP}','Admin','admin'),('${SELLER}','${SHOP}','Seller','sales'),('${RIVAL}','${OTHER}','Rival','owner');
    insert into business_memberships(business_id,user_id,role) values('${SHOP}','${OWNER}','owner');`);
  await pg.exec("set role service_role");
  let n = 100;
  const one = async (sql: string, args: unknown[] = []) => (await pg.query(sql, args)).rows[0] as Record<string, any>;
  return {
    pg, one,
    invite: async (role = "sales", phone: string | null = null, expires = "7 days") => { const link = id(++n); await pg.query(`insert into business_invitations(id,business_id,phone_e164,full_name,role,invited_by,token_hash,expires_at) values($1,$2,$3,'Asha Verma',$4,$5,$7,now()+$6::interval)`, [link, SHOP, phone, role, OWNER, expires, link]); return link; },
    ask: async (link: string, who: string, phone = "+919800000001") => (await one("select request_staff_invitation($1,$2,$3,$4,$5) as r", [link, who, " Asha@Example.com ", "Asha V", phone])).r,
    decide: async (link: string, who: string | null, by = OWNER, letIn: boolean | null = true, business = SHOP) => (await one("select decide_staff_request($1,$2,$3,$4,$5) as r", [business, link, who, by, letIn])).r,
    phonePath: async (link: string, who: string, phone: string | null) => (await one("select accept_staff_phone_invitation($1,$2,$3) as r", [link, who, phone])).r,
  };
}

test("asking gives no access; letting in gives exactly what the link says", async () => {
  const { one, invite, ask, decide } = await database(), link = await invite();
  assert.deepEqual(await ask(link, ASHA), { status: "requested" });
  assert.equal((await one("select count(*)::int as n from user_profiles where user_id=$1", [ASHA])).n + (await one("select count(*)::int as n from business_memberships where user_id=$1", [ASHA])).n, 0);
  const row = await one("select requested_email,requested_phone,requested_name from business_invitations where id=$1", [link]);
  assert.deepEqual(row, { requested_email: "asha@example.com", requested_phone: "+919800000001", requested_name: "Asha V" });
  await assert.rejects(ask(link, STRANGER), /staff_invite_used/);
  assert.deepEqual(await ask(link, ASHA, "+919800000002"), { status: "requested" }, "she can correct her number while she waits");
  assert.deepEqual(await decide(link, ASHA), { status: "accepted" }); assert.deepEqual(await decide(link, ASHA), { status: "accepted" }, "twice is safe");
  assert.deepEqual(await one("select role,mobile_number from business_memberships where user_id=$1 and business_id=$2", [ASHA, SHOP]), { role: "sales", mobile_number: "+919800000002" });
  assert.deepEqual(await one("select business_id,role,full_name from user_profiles where user_id=$1", [ASHA]), { business_id: SHOP, role: "sales", full_name: "Asha Verma" });
  assert.equal((await one("select count(*)::int as n from entity_access where user_id=$1", [ASHA])).n, 1);
  await assert.rejects(ask(link, STRANGER), /staff_invite_used/); await assert.rejects(decide(link, ASHA, OWNER, false), /staff_request_closed/);
});

test("only an owner or someone with full access here decides, about the person on screen", async () => {
  const { invite, ask, decide } = await database(), link = await invite(); await ask(link, ASHA);
  for (const by of [SELLER, RIVAL, ASHA, STRANGER]) await assert.rejects(decide(link, ASHA, by), /staff_decision_denied/);
  await assert.rejects(decide(link, ASHA, RIVAL, true, OTHER), /staff_invite_missing/);
  await assert.rejects(decide(link, STRANGER), /staff_request_changed/); await assert.rejects(decide(link, null), /staff_request_changed/);
  await assert.rejects(decide(link, ASHA, OWNER, null), /staff_decision_denied/);
  assert.deepEqual(await decide(link, ASHA, ADMIN, false), { status: "declined" });
  await assert.rejects(ask(link, ASHA), /staff_invite_closed/); await assert.rejects(decide(link, ASHA), /staff_request_closed/);
});

test("a link that ran out, or never was, does nothing; people already inside do not use one up", async () => {
  const { one, invite, ask, decide } = await database(), late = await invite("sales", null, "-1 second"), link = await invite();
  await assert.rejects(ask(late, ASHA), /staff_invite_closed/); await assert.rejects(ask("no such link", ASHA), /staff_invite_missing/); await assert.rejects(decide(link, ASHA), /staff_request_changed/);
  for (const phone of ["", "98111", "+91 98111"]) await assert.rejects(ask(link, ASHA, phone), /staff_request_phone/);
  assert.deepEqual(await ask(link, SELLER), { status: "member" }); assert.equal((await one("select status from business_invitations where id=$1", [link])).status, "pending");
});

test("an owner of another business keeps it, and can go back to it", async () => {
  const { one, invite, ask, decide } = await database(), link = await invite("purchase"); await ask(link, RIVAL); await decide(link, RIVAL);
  assert.deepEqual(await one("select business_id,role from user_profiles where user_id=$1", [RIVAL]), { business_id: OTHER, role: "owner" });
  assert.equal((await one("select role from business_memberships where user_id=$1 and business_id=$2", [RIVAL, OTHER])).role, "owner");
  assert.equal((await one("select role from business_memberships where user_id=$1 and business_id=$2", [RIVAL, SHOP])).role, "purchase");
});

test("the phone path and the Google path never stand in for each other", async () => {
  const { invite, ask, phonePath } = await database(), google = await invite(), phone = await invite("sales", "+919800000011");
  for (const number of ["+919800000011", "", null]) await assert.rejects(phonePath(google, ASHA, number), /staff_invite_phone/);
  await assert.rejects(ask(phone, ASHA), /staff_invite_phone/); await assert.rejects(phonePath(phone, ASHA, "+919800000012"), /staff_invite_phone/);
  assert.equal((await phonePath(phone, ASHA, "919800000011")).role, "sales");
});

test("signed-in people cannot reach any of it directly", async () => {
  const { pg } = await database();
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`reset role; grant usage on schema public to ${role}; set role ${role}`);
    for (const sql of ["select * from business_setup", "select mobile_number from business_memberships", "select requested_phone from business_invitations",
      `select request_staff_invitation('x','${ASHA}','a@b.c','x','+919800000001')`, `select decide_staff_request('${SHOP}','${SHOP}','${ASHA}','${OWNER}',true)`]) await assert.rejects(pg.query(sql), /permission denied/, `${role}: ${sql}`);
  }
});

test("inside another app, Android is handed to Chrome with the same link and an iPhone is not", () => {
  const android = "Mozilla/5.0 (Linux; Android 14; wv) Instagram 300", iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Instagram 300";
  assert.equal(openInChrome(`${ORIGIN}${JOIN}`, android), `intent://app.example${JOIN}#Intent;scheme=https;package=com.android.chrome;end`);
  assert.equal(openInChrome(`${ORIGIN}${JOIN}`, iphone), "");
  // Nothing after a # can change where the phone is sent, and only a secure page is handed over.
  assert.equal(openInChrome(`${ORIGIN}/welcome#Intent;package=evil;end`, android), "intent://app.example/welcome#Intent;scheme=https;package=com.android.chrome;end");
  assert.equal(openInChrome("http://app.example/welcome", android), "");
});

test("the button keeps Google's own colours, words and mark", () => {
  const css = readFileSync("components/auth/start.css", "utf8"), button = readFileSync("components/auth/GoogleButton.tsx", "utf8"), rule = css.match(/\.tf-app \.tf-google \{[^}]*\}/)![0];
  assert.match(rule, /border: 1px solid #747775/); assert.match(rule, /background: #fff/); assert.match(rule, /color: #1f1f1f/);
  assert.match(button, /"\/icons\/google-g\.png"/); assert.match(button, /Continue with Google/);
});

test("every answer the setup screen offers is one the database keeps", () => {
  const sql = readFileSync("supabase/migrations/20261226040000_google_staff_invitations.sql", "utf8");
  for (const [column, choices] of [["records_today", RECORDS_TODAY], ["stock_choice", STOCK_CHOICES]] as const) {
    const kept = sql.match(new RegExp(`check \\(${column} in \\(([^)]*)\\)`))![1].split(",").map((v) => v.trim().replaceAll("'", ""));
    assert.deepEqual([...kept].sort(), choices.map((c) => c.value).sort());
  }
});
