import { readFile } from "node:fs/promises";
import { salesProductionBridgeFixture } from "./sales-v2-production-bridge-fixture";

/** Fresh, named loopback fixtures only. Never reset a populated database or
 * replay hosted migrations. The combined fixture checks those boundaries. */
async function main() {
  const db = await salesProductionBridgeFixture();
  try {
    for (const migration of [
      "20261124073300_production_preferred_worker_plan",
      "20261124075506_sales_v2_customer_custody_receipts",
      "20261124093950_sales_v2_source_comparison_reads",
      "20261124100639_production_execution_attachments",
      "20261124110444_sales_v2_worklist_reservation_projection",
      "20261124125013_sales_customer_service_worklist",
      "20261124213943_sales_v2_advance_aftercare",
      "20261124214554_sales_v2_source_lot_reservations",
      "20261124215002_sales_v2_return_balance_first",
      "20261124220511_sales_v2_advance_management_transfers",
    ]) {
      await db.exec(
        await readFile(`supabase/migrations/${migration}.sql`, "utf8"),
      );
    }
    console.log(
      `PASS fresh ${db.native ? "native PostgreSQL" : "PGlite"} final Sales API fixture including reviewed advance/lot/return follow-ups; no API business or workflow records seeded, no reset or hosted connection.`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
