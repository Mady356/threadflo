/**
 * Validate synthetic demo Owner metrics against demo_manifest.json oracle.
 * Run: npm run test:demo-oracle
 */
import assert from "node:assert/strict";
import {
  getCustomerSummary,
  getInventoryAgeing,
  getInventorySummary,
  getProductionSummary,
  getSalesSummary,
  type OwnerAnalyticsInput,
} from "../lib/owner/analytics";
import { buildSyntheticDemoBundle } from "../lib/demo/map-synthetic-demo";
import { SYNTHETIC_DEMO_AS_OF, SYNTHETIC_DEMO_BUSINESS_ID } from "../lib/demo/synthetic-tenant";
import manifest from "../satvaseekr_demo_seed/demo_manifest.json";

function toInput(bundle: ReturnType<typeof buildSyntheticDemoBundle>): OwnerAnalyticsInput {
  return {
    businessId: bundle.businessGroup.id,
    products: bundle.products || [],
    inventoryUnits: bundle.inventoryUnits || [],
    movements: bundle.movements || [],
    itemMasters: bundle.itemMasters || [],
    parties: bundle.parties || [],
    saleEntries: bundle.saleEntries || [],
    saleLines: bundle.saleLines || [],
    purchases: bundle.purchases || [],
    purchaseLines: bundle.purchaseLines || [],
    jobs: bundle.jobs || [],
    jobIssueSlips: bundle.jobIssueSlips || [],
    customerPassports: bundle.customerPassports || [],
    asOf: new Date(bundle.analyticsAsOf),
  };
}

function report(label: string, expected: number, actual: number, tol = 1) {
  const ok = Math.abs(expected - actual) <= tol;
  const mark = ok ? "OK" : "DIFF";
  console.log(`  [${mark}] ${label}: expected=${expected} actual=${actual}`);
  return ok;
}

function main() {
  console.log("Synthetic demo oracle validation");
  console.log(`  business=${SYNTHETIC_DEMO_BUSINESS_ID} as_of=${SYNTHETIC_DEMO_AS_OF}`);

  const bundle = buildSyntheticDemoBundle();
  assert.equal(bundle.businessGroup.id, SYNTHETIC_DEMO_BUSINESS_ID);
  assert.equal(bundle.businessGroup.is_demo, true);
  assert.equal(bundle.locations.length, manifest.counts.locations);
  assert.equal(bundle.parties?.filter((p) => p.party_type === "supplier").length, manifest.counts.purchase_suppliers);
  assert.equal(
    bundle.parties?.filter((p) => p.metadata?.entity_role === "external_worker" || (p.notes || "").includes("external worker")).length,
    manifest.counts.external_workers,
  );
  assert.equal(bundle.parties?.filter((p) => p.party_type === "customer").length, manifest.counts.customers);
  assert.equal(bundle.itemMasters?.length, manifest.counts.item_masters);
  assert.equal(bundle.products?.length, manifest.counts.product_passports);
  assert.equal(bundle.purchases?.length, manifest.counts.purchase_invoices);
  assert.equal(bundle.jobs?.length, manifest.counts.job_issues);
  assert.equal(bundle.saleEntries?.length, manifest.counts.sales_invoices);
  assert.equal(bundle.movements?.length, manifest.counts.inventory_movements);

  const input = toInput(bundle);
  const inventory = getInventorySummary(input);
  const ageing = getInventoryAgeing(input, 90);
  const production = getProductionSummary(input);
  const sales = getSalesSummary(input);
  const customers = getCustomerSummary(input);
  const expected = manifest.expected_owner_metrics;

  console.log("\nOwner metrics vs demo_manifest.json:");
  const checks = [
    report("total_owned_inventory_value_inr", expected.total_owned_inventory_value_inr, Math.round(inventory.totalValue)),
    report("owned_inventory_units", expected.owned_inventory_units, inventory.totalUnits),
    report("inventory_ageing_90d_value_inr", expected.inventory_ageing_90d_value_inr, Math.round(ageing.totalValue)),
    report("inventory_ageing_90d_batch_count", expected.inventory_ageing_90d_batch_count, ageing.productCount),
    report("open_job_count", expected.open_job_count, production.openJobs),
    report("overdue_job_count", expected.overdue_job_count, production.overdueJobs),
    report("due_next_7_days_count", expected.due_next_7_days_count, production.dueThisWeek),
    report("items_with_external_workers", expected.items_with_external_workers, production.itemsOutside),
    report("sales_this_month_inr", expected.sales_this_month_inr, Math.round(sales.monthTotal)),
    report("sales_today_inr", expected.sales_today_inr, Math.round(sales.todayTotal)),
    report("customers_with_completed_sales", expected.customers_with_completed_sales, customers.topByValue.length),
    report("sales_invoices", expected.sales_invoices, (bundle.saleEntries || []).length),
  ];

  console.log("\nCategory inventory value:");
  for (const [name, value] of Object.entries(expected.inventory_value_by_category_inr)) {
    const row = inventory.byCategory.find((c) => c.name === name);
    report(`category:${name}`, value, Math.round(row?.value || 0));
  }

  const failed = checks.filter((ok) => !ok).length;
  if (failed) {
    console.error(`\n${failed} metric check(s) differed from oracle — see DIFF lines above.`);
    process.exitCode = 1;
  } else {
    console.log("\nAll primary Owner metrics match the oracle.");
  }
}

main();
