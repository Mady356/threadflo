import assert from "node:assert/strict";
import { databaseCalendarDate } from "../lib/server/database-date";
const previous = process.env.TZ;
try {
  for (const timezone of ["Asia/Kolkata", "UTC", "America/Los_Angeles"]) {
    process.env.TZ = timezone;
    const date = new Date(2026, 10, 24);
    assert.equal(databaseCalendarDate(date), "2026-11-24");
    assert.equal(databaseCalendarDate("2026-11-24"), "2026-11-24");
  }
  assert.throws(() => databaseCalendarDate(new Date("invalid")));
} finally {
  if (previous === undefined) delete process.env.TZ;
  else process.env.TZ = previous;
}
console.log(
  "PASS PostgreSQL DATE calendar projection in IST/UTC/Los Angeles; positive offsets never move an original accounting date to yesterday.",
);
