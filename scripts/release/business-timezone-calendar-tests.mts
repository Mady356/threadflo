/**
 * Business-timezone calendar for every transaction function, against the real database.
 *
 * Product decision (12 Dec 2026): transactions default to the branch's configured business timezone
 * (company_entities.reporting_timezone), and to Asia/Kolkata when none is configured. This suite moves the
 * database clock with libfaketime across Indian midnight, month-end, calendar-year end and the Indian
 * financial-year boundary, and checks that every database default and range check follows the business day.
 *
 * Setup is the same as accounting-midnight-tests.mts (a loopback PostgreSQL cluster started as a non-root user
 * under libfaketime with FAKETIME_TIMESTAMP_FILE and FAKETIME_NO_CACHE=1):
 *
 *   THREADFLO_FAKETIME_ADMIN_URL=postgres://postgres@127.0.0.1:55498/postgres THREADFLO_FAKETIME_FILE=/tmp/faketime \
 *     node --import tsx scripts/release/business-timezone-calendar-tests.mts [--root=<checkout>] [--evidence=<file.json>]
 *
 * Every case runs inside a transaction that is rolled back. Synthetic data only.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { applyFullChain } from "../full-chain-schema.mjs";
import { addCalendarDays, businessDateAt } from "../../lib/threadflo/business-calendar";

const admin = new URL(process.env.THREADFLO_FAKETIME_ADMIN_URL || "");
const clock = process.env.THREADFLO_FAKETIME_FILE || "";
assert(["127.0.0.1", "localhost"].includes(admin.hostname), "loopback PostgreSQL required");
assert(clock, "THREADFLO_FAKETIME_FILE required");
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const root = arg("root") || ".";
const evidence = arg("evidence");
// --observe runs against an older chain and records which defaults still follow UTC instead of failing.
const observe = process.argv.includes("--observe");
const differences: string[] = [];
const expect = (actual: unknown, wanted: unknown, message: string) => {
  try { assert.deepEqual(actual, wanted, message); }
  catch (e) { if (!observe) throw e; differences.push(`${message}: got ${JSON.stringify(actual)}, business day wants ${JSON.stringify(wanted)}`); }
};

/** Instants where the UTC date and the Indian date differ, or where a month or financial year turns. */
export const instants: [string, string][] = [
  ["2026-12-12T18:29:59Z", "23:59:59 IST, last second of 12 Dec"],
  ["2026-12-12T18:30:00Z", "00:00 IST on 13 Dec, UTC still 12 Dec"],
  ["2026-12-12T21:20:00Z", "02:50 IST, the merchant-day failure time"],
  ["2026-12-12T23:59:59Z", "05:29:59 IST, last second of the gap"],
  ["2026-12-13T00:00:00Z", "05:30 IST, UTC and IST agree"],
  ["2026-11-30T18:29:59Z", "23:59:59 IST on 30 Nov, month-end"],
  ["2026-11-30T18:30:00Z", "00:00 IST on 1 Dec, UTC still November"],
  ["2026-12-31T18:30:00Z", "00:00 IST on 1 Jan 2027, UTC still 2026"],
  ["2027-03-31T18:29:59Z", "23:59:59 IST on 31 Mar, last second of FY 2026-27"],
  ["2027-03-31T18:30:00Z", "00:00 IST on 1 Apr, FY 2027-28 begins; UTC still 31 Mar"],
  ["2027-03-31T23:00:00Z", "04:30 IST on 1 Apr; 00:00 in London (BST)"],
];

async function main() {
  const c = new pg.Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query("drop database if exists threadflo_business_tz with (force)");
  await c.query("create database threadflo_business_tz");
  await c.end();
  const db = new pg.Client({ connectionString: Object.assign(new URL(admin), { pathname: "/threadflo_business_tz" }).toString() });
  await db.connect();
  writeFileSync(clock, "2026-12-10 12:00:00\n");
  console.log(`chain: ${(await applyFullChain(db, { root })).length} migrations from ${root}`);
  assert.match((await db.query("show timezone")).rows[0].TimeZone, /^(Etc\/)?UTC$/, "database session runs in UTC like Supabase");

  const group = randomUUID(), owner = randomUUID(), india = randomUUID(), london = randomUUID(), invalid = randomUUID();
  const location = randomUUID(), product = randomUUID(), supplier = randomUUID();
  await db.query("insert into businesses(id, name) values ($1, 'Synthetic Calendar Caps')", [group]);
  await db.query("insert into business_groups(id, name, auth_business_id) values ($1, 'Synthetic Calendar Caps', $1)", [group]);
  await db.query("insert into auth.users(id, email) values ($1, 'owner@example.invalid')", [owner]);
  await db.query("insert into user_profiles(user_id, business_id, full_name, role) values ($1, $2, 'Synthetic Owner', 'owner')", [owner, group]);
  await db.query(`insert into company_entities(id, name, business_group_id, reporting_timezone) values
    ($1, 'Jaipur branch (not configured)', $4, null), ($2, 'London branch', $4, 'Europe/London'), ($3, 'Misconfigured branch', $4, 'Mars/Olympus')`,
    [india, london, invalid, group]);
  await db.query("insert into inventory_locations(id, company_entity_id, business_group_id, name) values ($1, $2, $3, 'Shop')", [location, india, group]);
  await db.query("insert into products(id, title, status, business_group_id, current_entity_id) values ($1, 'Synthetic cap', 'active', $2, $3)", [product, group, india]);
  await db.query("insert into external_parties(id, name, party_type, business_group_id) values ($1, 'Synthetic supplier', 'supplier', $2)", [supplier, group]);

  const rolledBack = async <T,>(run: () => Promise<T>) => {
    await db.query("begin");
    try { return await run(); } finally { await db.query("rollback"); }
  };
  const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
  const refused = async (sql: string, params: unknown[]) => {
    await db.query("begin");
    try { await db.query(sql, params); return null; }
    catch (e) { return (e as Error).message; }
    finally { await db.query("rollback"); }
  };

  const rows: Record<string, unknown>[] = [];
  let checks = 0;
  for (const [at, label] of instants) {
    writeFileSync(clock, `${at.replace("T", " ").replace("Z", "")}\n`);
    const dbNow = (await one("select to_char(transaction_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') t")).t;
    assert.equal(dbNow.slice(0, 16), at.slice(0, 16), `database clock follows faketime (${dbNow})`);
    const ist = businessDateAt(at, "Asia/Kolkata"), londonDay = businessDateAt(at, "Europe/London"), utc = at.slice(0, 10);
    const row: Record<string, unknown> = { at, label, utc, ist };

    // 1. The helper: unconfigured and invalid branches use India; a configured branch uses its own zone.
    if (!observe) {
    const today = await one("select business_today(null)::text n, business_today($1)::text i, business_today($2)::text l, business_today($3)::text x, current_date::text u",
      [india, london, invalid]);
    assert.deepEqual([today.n, today.i, today.l, today.x], [ist, ist, londonDay, ist], `business_today at ${at}`);
    assert.equal(today.u, utc, "the session calendar is still UTC; only business functions move");
    checks += 4;
    }

    // 2. Purchase receipt without an invoice date is dated on the business day, with its accounting entry.
    const purchase = await rolledBack(async () => {
      const r = await one(`select commit_purchase_inward($1,$2,$3,$4,'TZ-'||$5::text,null,100,0,100,false,$6::jsonb) r`,
        [group, owner, india, supplier, randomUUID(), JSON.stringify([{ product_id: product, location_id: location, quantity: 2, rate: 50 }])]);
      const id = r.r.purchaseId || r.r.purchase_id || r.r.id;
      const p = await one("select invoice_date::text d from purchase_entries where id=$1", [id]);
      const a = await one("select string_agg(distinct transaction_date::text, ',') d from accounting_transactions where related_entity_id=$1", [id]);
      // 3. A sale of one of those pieces without a sale date, in the same business day.
      const s = await one(`select commit_sale($1,$2,$3,'Walk-in','TZ-S',null,50,false,$4::jsonb) r`,
        [group, owner, india, JSON.stringify([{ product_id: product, location_id: location, quantity: 1, rate: 50, line_total: 50 }])]);
      const sid = s.r.saleId || s.r.sale_id || s.r.id;
      const sale = await one("select sale_date::text d from sale_entries where id=$1", [sid]);
      const sa = await one("select string_agg(distinct transaction_date::text, ',') d from accounting_transactions where related_entity_id=$1", [sid]);
      return { invoice: p.d, purchaseAccounting: a.d, sale: sale.d, saleAccounting: sa.d };
    });
    expect(purchase, { invoice: ist, purchaseAccounting: ist, sale: ist, saleAccounting: ist }, `purchase and sale defaults at ${at}`);
    row.purchaseAndSale = purchase;
    checks += 4;

    // 4. Supplier payment: today (business day) accepted, tomorrow refused, on a purchase dated yesterday.
    const paid = await rolledBack(async () => {
      const id = randomUUID();
      await db.query(`insert into purchase_entries(id, business_group_id, company_entity_id, supplier_id, invoice_number, invoice_date, status, subtotal, total)
        values ($1,$2,$3,$4,'TZ-PAY',$5,'confirmed',100,100)`, [id, group, india, supplier, addCalendarDays(ist, -1)]);
      await db.query("savepoint s");
      const tomorrow = await db.query("select bridge_record_supplier_payment($1,$2,$3,$4,10,'Cash',$5)", [group, owner, id, randomUUID(), addCalendarDays(ist, 1)])
        .then(() => "accepted", (e) => (e as Error).message);
      await db.query("rollback to savepoint s");
      const todayResult = await db.query("select bridge_record_supplier_payment($1,$2,$3,$4,10,'Cash',$5) r", [group, owner, id, randomUUID(), ist])
        .then(() => "accepted", (e) => (e as Error).message);
      return { today: todayResult, tomorrow: /invalid_payment/.test(tomorrow) ? "refused" : tomorrow };
    });
    expect(paid, { today: "accepted", tomorrow: "refused" }, `supplier payment at ${at}`);
    row.supplierPayment = paid;
    checks += 2;

    // 5. Production overdue: a job due on the business day is not overdue; one due the day before is.
    const overdue = await rolledBack(async () => {
      for (const [due, name] of [[ist, "due today"], [addCalendarDays(ist, -1), "due yesterday"]]) {
        await db.query(`insert into production_jobs(id, stage, status, business_group_id, company_entity_id, due_date, workspace, workspace_search, created_by)
          values ($1,'Embroidery','issued',$2,$3,$4,$5::jsonb,$6,$7)`, [randomUUID(), group, india, due, JSON.stringify({ name }), name, owner]);
      }
      const page = await one("select production_home_page_for_actor($1,$2,$2,$3,'Overdue','',0,20,true) r", [owner, group, india]);
      return page.r.counts.Overdue === page.r.total ? page.r.total : `counts ${JSON.stringify(page.r.counts)} total ${page.r.total}`;
    });
    expect(overdue, 1, `production overdue count at ${at}`);
    row.productionOverdue = overdue;
    checks += 1;

    // 6. A purchase return inserted without an accounting date uses the purchase branch's business day.
    const returned = await rolledBack(async () => {
      const id = randomUUID();
      await db.query(`insert into purchase_entries(id, business_group_id, company_entity_id, supplier_id, invoice_number, invoice_date, status, total)
        values ($1,$2,$3,$4,'TZ-RET',$5,'confirmed',100)`, [id, group, london, supplier, addCalendarDays(ist, -1)]);
      const r = await one("insert into purchase_returns(id, purchase_entry_id, supplier_id, reason, status, total_amount) values ($1,$2,$3,'Damaged','posted',10) returning accounting_date::text d",
        [randomUUID(), id, supplier]);
      return r.d;
    });
    expect(returned, londonDay, `purchase return trigger follows the purchase branch's zone at ${at}`);
    row.londonBranchPurchaseReturn = returned;
    checks += 1;

    // 7. An explicit, authorised historical date is kept exactly as given.
    const kept = await rolledBack(async () => {
      const r = await one(`select commit_purchase_inward($1,$2,$3,$4,'TZ-HIST',$5::date,100,0,100,false,$6::jsonb) r`,
        [group, owner, india, supplier, "2025-03-31", JSON.stringify([{ product_id: product, location_id: location, quantity: 1, rate: 100 }])]);
      return (await one("select invoice_date::text d from purchase_entries where id=$1", [r.r.purchaseId || r.r.purchase_id || r.r.id])).d;
    });
    expect(kept, "2025-03-31", "explicit historical date preserved");
    checks += 1;

    rows.push(row);
    console.log(`PASS ${at} (${label}): UTC ${utc}, business day ${ist}${londonDay !== ist ? `, London branch ${londonDay}` : ""}`);
  }
  void refused;
  if (observe) { console.log(differences.join("\n")); console.log(`OBSERVED ${differences.length} cases that do not follow the business day`); }
  console.log(`PASS ${checks} business-timezone checks across ${instants.length} instants`);
  if (evidence) writeFileSync(evidence, JSON.stringify({ checks, instants: rows }, null, 2) + "\n");
  await db.end();
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
