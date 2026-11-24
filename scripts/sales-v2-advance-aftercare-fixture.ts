import { readFile } from "node:fs/promises";
import { salesV2FinancialFixture } from "./sales-v2-financial-fixture";
export { id } from "./sales-v2-financial-fixture";
/** Financial predecessor fixture only; never edits/reuses a merchant database.
 * The identical forward SQL is also run in an explicitly empty native fixture. */
export async function advanceAftercareFixture() {
  const db = await salesV2FinancialFixture({
    checkoutReceipts: true,
    readProjections: true,
  });
  try {
    await db.exec(
      await readFile(
        "supabase/migrations/20261124213943_sales_v2_advance_aftercare.sql",
        "utf8",
      ),
    );
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}
