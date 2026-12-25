/**
 * Offline CLI: matches a GSTR-2B file against a purchase register and prints
 * the review result. It never fetches, files or sends anything.
 *
 *   node --import tsx scripts/agents/gst-itc-matcher-report.ts \
 *     fixtures/agents/gst-compliance/itc-2026-11/gstr2b.json \
 *     fixtures/agents/gst-compliance/itc-2026-11/purchase-register.csv [YYYY-MM]
 */
import { readFileSync } from "node:fs";
import { matchItc } from "../../lib/intelligence/gst-compliance/itc-matcher";

const [gstr2bPath, purchasesPath, purchasesPeriod] = process.argv.slice(2);
if (!gstr2bPath || !purchasesPath) {
  console.error(
    "Usage: gst-itc-matcher-report.ts <gstr2b.json> <purchase-register.csv|json> [YYYY-MM]",
  );
  process.exit(2);
}
const read = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
console.log(
  JSON.stringify(
    matchItc({
      gstr2b: read(gstr2bPath),
      purchases: read(purchasesPath),
      purchasesPeriod,
    }),
    null,
    2,
  ),
);
