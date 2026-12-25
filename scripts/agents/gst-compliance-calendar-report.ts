/**
 * Offline CLI: reads a calendar input JSON and prints due dates and e-way
 * warnings. With no `rules` in the file it uses the reviewed table, which is
 * empty until supplied, and abstains.
 *
 *   node --import tsx scripts/agents/gst-compliance-calendar-report.ts fixtures/agents/gst-compliance/compliance-calendar-synthetic.json
 */
import { readFileSync } from "node:fs";
import {
  prepareComplianceCalendar,
  type CalendarInput,
} from "../../lib/intelligence/gst-compliance/compliance-calendar";

const path = process.argv[2];
if (!path) {
  console.error("Usage: gst-compliance-calendar-report.ts <input.json>");
  process.exit(2);
}
const input = JSON.parse(readFileSync(path, "utf8")) as CalendarInput;
console.log(JSON.stringify(prepareComplianceCalendar(input), null, 2));
