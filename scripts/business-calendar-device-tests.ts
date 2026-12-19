/**
 * Device timezone independence of the business calendar.
 *
 * Re-runs itself with the process timezone set to India, UTC, London and California, freezes the clock at
 * Indian midnight, month-end, calendar-year end and financial-year end, and checks that every client default
 * for a transaction date (Sales/Purchase/Production voucher, payment, refund) is the Indian business day.
 * It also reports what the replaced formulas produced, so the before/after is visible.
 *
 * Usage: node --import tsx scripts/business-calendar-device-tests.ts
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  addCalendarDays, businessDateAt, businessDateOf, businessDaysFromToday, businessTimezone, businessToday,
  calendarMonth, indianFinancialYear, isCalendarDate,
} from "../lib/threadflo/business-calendar";

const devices = ["Asia/Kolkata", "UTC", "Europe/London", "America/Los_Angeles"];
const instants = [
  "2026-12-12T18:29:59Z", "2026-12-12T18:30:00Z", "2026-12-12T21:20:00Z", "2026-12-12T23:59:59Z", "2026-12-13T00:00:00Z",
  "2026-11-30T18:30:00Z", "2026-12-31T18:30:00Z", "2027-03-31T18:29:59Z", "2027-03-31T18:30:00Z", "2027-03-31T23:30:00Z",
  "2026-12-13T07:59:59Z", // 13:29 IST; 23:59:59 on the 12th in California
  "2026-12-13T08:00:00Z", // 00:00 on the 13th in California
];

async function child(device: string) {
  const { newVoucher } = await import("../lib/threadflo/data");
  const { collectionToday } = await import("../lib/threadflo/sales-collection");
  const { refundToday } = await import("../lib/threadflo/sales-refunds");
  const { accountingToday } = await import("../lib/threadflo/accounting-date");
  const RealDate = Date;
  const rows = [];
  for (const at of instants) {
    const frozen = RealDate.parse(at);
    globalThis.Date = class extends RealDate {
      constructor(...a: any[]) { super(...((a.length ? a : [frozen]) as [])); }
      static now() { return frozen; }
    } as DateConstructor;
    try {
      const state = { companyEntities: [{ id: "e", gstin: "08AAAAA0000A1Z5", default_godown_id: "g" }], locations: [{ id: "g", company_entity_id: "e" }], activeEntityId: "e", activeUser: { id: "u" } };
      const voucher = newVoucher(state, "si").h, purchase = newVoucher(state, "pe").h;
      const d = new Date();
      rows.push({
        at, device,
        sale: voucher.date, saleAccounting: voucher.acc_date, purchase: purchase.date,
        payment: collectionToday(), refund: refundToday(), accounting: accountingToday(), today: businessToday(), dueIn7: businessDaysFromToday(7),
        // The two formulas this change replaced.
        beforeDeviceLocal: new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
        beforeUtc: new Date().toISOString().slice(0, 10),
      });
    } finally { globalThis.Date = RealDate; }
  }
  process.stdout.write(JSON.stringify(rows));
}

function parent() {
  // Pure calendar helpers.
  assert.equal(businessTimezone(null), "Asia/Kolkata");
  assert.equal(businessTimezone("Mars/Olympus"), "Asia/Kolkata");
  assert.equal(businessTimezone(" Europe/London "), "Europe/London");
  assert.equal(addCalendarDays("2027-03-31", 1), "2027-04-01");
  assert.equal(addCalendarDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addCalendarDays("2026-03-29", 1), "2026-03-30", "no DST shift");
  assert.deepEqual(calendarMonth("2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(indianFinancialYear("2027-03-31"), { label: "2026-27", from: "2026-04-01", to: "2027-03-31" });
  assert.deepEqual(indianFinancialYear("2027-04-01"), { label: "2027-28", from: "2027-04-01", to: "2028-03-31" });
  assert.equal(isCalendarDate("2026-02-30"), false);
  assert.equal(businessDateOf("2026-12-12T19:00:00Z"), "2026-12-13", "timestamp shown on the Indian day");
  assert.equal(businessDateOf("2026-12-12"), "2026-12-12", "stored date kept");
  assert.equal(businessDateOf("not a date"), "not a date");
  assert.equal(businessDateOf(null), "");
  let checks = 13;

  const summary: Record<string, { followsBusinessDay: number; beforeDeviceLocalWrong: number; beforeUtcWrong: number }> = {};
  const all: unknown[] = [];
  for (const device of devices) {
    const run = spawnSync(process.execPath, ["--import", "tsx", __filename, "--child"], { env: { ...process.env, TZ: device }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const rows = JSON.parse(run.stdout) as Record<string, string>[];
    summary[device] = { followsBusinessDay: 0, beforeDeviceLocalWrong: 0, beforeUtcWrong: 0 };
    for (const row of rows) {
      const ist = businessDateAt(row.at, "Asia/Kolkata");
      for (const key of ["sale", "saleAccounting", "purchase", "payment", "refund", "accounting", "today"]) {
        assert.equal(row[key], ist, `${key} on a ${device} device at ${row.at}`);
        checks++;
      }
      assert.equal(row.dueIn7, addCalendarDays(ist, 7));
      checks++;
      summary[device].followsBusinessDay++;
      if (row.beforeDeviceLocal !== ist) summary[device].beforeDeviceLocalWrong++;
      if (row.beforeUtc !== ist) summary[device].beforeUtcWrong++;
      all.push({ ...row, ist });
    }
  }
  console.table(summary);
  if (process.env.THREADFLO_CALENDAR_EVIDENCE) require("node:fs").writeFileSync(process.env.THREADFLO_CALENDAR_EVIDENCE, JSON.stringify(all, null, 2) + "\n");
  console.log(`PASS ${checks} device-timezone calendar checks (${devices.length} device zones x ${instants.length} instants)`);
}

if (process.argv.includes("--child")) child(process.env.TZ || "").catch((e) => { console.error(e); process.exit(1); });
else parent();
