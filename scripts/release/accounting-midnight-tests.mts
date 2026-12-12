/**
 * India accounting calendar around midnight, against the real database functions.
 *
 * Needs a disposable loopback PostgreSQL cluster started under libfaketime with a timestamp file, so that
 * transaction_timestamp() can be moved across the IST and UTC day boundaries:
 *
 *   echo "2026-12-12 12:00:00" > /tmp/faketime  (frozen clock, re-read on each call)
 *   TZ=UTC LD_PRELOAD=/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1 FAKETIME_TIMESTAMP_FILE=/tmp/faketime \
 *     FAKETIME_NO_CACHE=1 pg_ctl -D <data> -o "-p 55498" start
 *   THREADFLO_FAKETIME_ADMIN_URL=postgres://postgres@127.0.0.1:55498/postgres THREADFLO_FAKETIME_FILE=/tmp/faketime \
 *     node --import tsx scripts/release/accounting-midnight-tests.mts [--root=<checkout with supabase/migrations>] [--expect-utc]
 *
 * For each instant it asks Sales (confirm, payment, return) and Purchase return to accept the IST date as today,
 * refuse the IST next day as invalid_accounting_date, and treat the IST previous day as a backdate that a manager may
 * not record. It also checks the API calendar (collectionToday) at the same instants.
 * --expect-utc runs the same cases against an older chain and reports which ones still follow UTC.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { applyFullChain } from "../full-chain-schema.mjs";
import { collectionToday } from "../../lib/threadflo/sales-collection";

const admin = new URL(process.env.THREADFLO_FAKETIME_ADMIN_URL || "");
const clock = process.env.THREADFLO_FAKETIME_FILE || "";
assert(["127.0.0.1", "localhost"].includes(admin.hostname), "loopback PostgreSQL required");
assert(clock, "THREADFLO_FAKETIME_FILE required");
const root = process.argv.find((a) => a.startsWith("--root="))?.split("=")[1] || ".";
const expectUtc = process.argv.includes("--expect-utc");

const instants = [
  "2026-12-12T18:29:59Z", // 23:59:59 IST on the 12th
  "2026-12-12T18:30:00Z", // 00:00:00 IST on the 13th, UTC still the 12th
  "2026-12-12T18:30:01Z",
  "2026-12-12T21:20:00Z", // 02:50 IST, the merchant-day failure time
  "2026-12-12T23:59:59Z", // 05:29:59 IST, last second of the gap
  "2026-12-13T00:00:00Z", // 05:30 IST, both calendars agree again
];
const day = (d: Date, delta = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + delta)).toISOString().slice(0, 10);
const istDate = (iso: string, delta = 0) => day(new Date(Date.parse(iso) + 330 * 60_000), delta);

async function main() {
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query("drop database if exists threadflo_midnight with (force)");
  await c.query("create database threadflo_midnight");
  await c.end();
  const db = new pg.Client({ connectionString: Object.assign(new URL(admin), { pathname: "/threadflo_midnight" }).toString() });
  await db.connect();
  writeFileSync(clock, "2026-12-10 12:00:00\n");
  console.log(`chain: ${(await applyFullChain(db, { root })).length} migrations from ${root}`);

  const group = randomUUID(), manager = randomUUID(), purchase = randomUUID();
  await db.query("insert into businesses(id, name) values ($1, 'Synthetic Midnight Caps')", [group]);
  await db.query("insert into business_groups(id, name, auth_business_id) values ($1, 'Synthetic Midnight Caps', $1)", [group]);
  await db.query("insert into auth.users(id, email) values ($1, 'manager@example.invalid')", [manager]);
  await db.query("insert into user_profiles(user_id, business_id, full_name, role) values ($1, $2, 'Synthetic Manager', 'manager')", [manager, group]);
  await db.query("insert into purchase_entries(id, business_group_id, invoice_date) values ($1, $2, '2026-12-01')", [purchase, group]);

  const outcome = async (sql: string, params: unknown[]) => {
    await db.query("begin");
    try { await db.query(sql, params); return "accepted"; }
    catch (e) {
      const m = (e as Error).message;
      return ["invalid_accounting_date", "backdate_not_authorised"].find((k) => m.includes(k)) || "accepted";
    } finally { await db.query("rollback"); }
  };
  const sales = (action: string, date: string) => outcome(
    `select public.sales_visit_before_v2_finance($1,$1,$2,$3,0,$4,$5,'{}'::jsonb,$6::jsonb,'{}'::jsonb,false)`,
    [group, manager, randomUUID(), randomUUID(), action, JSON.stringify({ requestHash: "midnight", accountingDate: date })]);
  const purchaseReturn = (date: string) => outcome(
    `select public.bridge_commit_purchase_return($1,$1,$2,$3,$3,$3,1,$4,$3,'midnight',1,false,$5::date,$6,'midnight')`,
    [group, manager, randomUUID(), purchase, date, randomUUID()]);

  const utcFollowers = new Set<string>();
  let checks = 0;
  for (const at of instants) {
    writeFileSync(clock, `${at.replace("T", " ").replace("Z", "")}\n`);
    const dbNow = (await db.query("select to_char(transaction_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') t")).rows[0].t;
    assert.equal(dbNow.slice(0, 16), at.slice(0, 16), `database clock follows faketime (${dbNow})`);
    const [yesterday, today, tomorrow] = [istDate(at, -1), istDate(at), istDate(at, 1)];

    const RealDate = Date;
    globalThis.Date = class extends RealDate { constructor(...a: any[]) { super(...(a.length ? a : [at])); } } as DateConstructor;
    try { assert.equal(collectionToday(), today, `API calendar at ${at}`); } finally { globalThis.Date = RealDate; }
    checks++;

    const cases: [string, (d: string) => Promise<string>][] = [
      ["sales confirm", (d) => sales("confirm", d)], ["sales payment", (d) => sales("payment", d)],
      ["sales return", (d) => sales("return", d)], ["purchase return", purchaseReturn],
    ];
    for (const [name, call] of cases) {
      const got = { today: await call(today), tomorrow: await call(tomorrow), yesterday: await call(yesterday) };
      const want = { today: "accepted", tomorrow: "invalid_accounting_date", yesterday: "backdate_not_authorised" };
      if (expectUtc) { if (JSON.stringify(got) !== JSON.stringify(want)) utcFollowers.add(name); }
      else assert.deepEqual(got, want, `${name} at ${at} (IST ${today})`);
      checks += 3;
    }
    console.log(`${expectUtc ? "RAN " : "PASS"} ${at} = IST ${today}: Sales confirm/payment/return and Purchase return accept ${today}, refuse ${tomorrow}, hold ${yesterday} as a backdate`);
  }
  if (expectUtc) console.log(`still on the UTC calendar somewhere between 00:00 and 05:30 IST: ${[...utcFollowers].join(", ") || "none"}`);
  else console.log(`PASS ${checks} midnight checks`);
  await db.end();
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
