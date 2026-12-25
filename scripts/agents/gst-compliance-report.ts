/**
 * Offline CLI: reads a local GST snapshot JSON and prints the review report.
 * It never fetches, files, submits or posts anything.
 *
 *   node --import tsx scripts/agents/gst-compliance-report.ts fixtures/agents/gst-compliance/period-2026-11.json
 */
import { readFileSync } from "node:fs";
import {
  prepareGstComplianceReport,
  type GstComplianceSnapshot,
} from "../../lib/intelligence/gst-compliance/report";

const path = process.argv[2];
if (!path) {
  console.error("Usage: gst-compliance-report.ts <snapshot.json>");
  process.exit(2);
}
const snapshot = JSON.parse(
  readFileSync(path, "utf8"),
) as GstComplianceSnapshot;
console.log(JSON.stringify(prepareGstComplianceReport(snapshot), null, 2));
