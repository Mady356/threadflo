/**
 * Owner analytics unit tests (deterministic calculations).
 * Run: npx tsx scripts/owner-analytics-tests.ts
 */
import assert from "node:assert/strict";
import {
  getInventoryAgeing,
  getInventorySummary,
  getProductionSummary,
  getSalesSummary,
  type OwnerAnalyticsInput,
} from "../lib/owner/analytics";
import { buildOwnerInsights } from "../lib/owner/insights";
import { buildInsightExplanation } from "../lib/owner/explain";
import { seedOwnerAnalyticsDemoData, mergeOwnerDemoOverlay } from "../lib/owner/demo-seed";
import { formatOwnerInr } from "../lib/owner/format";
import { answerOwnerQuestion } from "../lib/owner/ask";

function baseInput(asOf = new Date("2026-09-21T12:00:00.000Z")): OwnerAnalyticsInput {
  return {
    businessId: "grp-generic",
    products: [],
    inventoryUnits: [],
    movements: [],
    itemMasters: [],
    parties: [],
    saleEntries: [],
    saleLines: [],
    purchases: [],
    purchaseLines: [],
    jobs: [],
    jobIssueSlips: [],
    customerPassports: [],
    asOf,
  };
}

function run() {
  assert.equal(formatOwnerInr(420000), "₹4.2L");
  assert.equal(formatOwnerInr(2840000), "₹28.4L");

  const empty = getInventoryAgeing(baseInput(), 90);
  assert.equal(empty.productCount, 0);
  assert.equal(empty.totalValue, 0);

  const demo = seedOwnerAnalyticsDemoData(new Date("2026-09-21T12:00:00.000Z"));
  const input = mergeOwnerDemoOverlay({
    ...baseInput(),
    ...demo,
    products: demo.products,
    inventoryUnits: demo.inventoryUnits,
  });

  // Force overlay merge by keeping thin real data path — call analytics on demo directly
  const demoInput: OwnerAnalyticsInput = {
    ...baseInput(),
    products: demo.products,
    inventoryUnits: demo.inventoryUnits,
    movements: demo.movements,
    itemMasters: demo.itemMasters,
    parties: [
      { id: "party-supplier", name: "Rajesh Textiles", party_type: "supplier", phone: "", created_at: "" } as OwnerAnalyticsInput["parties"][number],
      ...demo.parties,
    ],
    saleEntries: demo.saleEntries,
    saleLines: demo.saleLines,
    purchases: demo.purchases,
    jobs: demo.jobs,
    jobIssueSlips: demo.jobIssueSlips,
  };

  const ageing = getInventoryAgeing(demoInput, 90);
  assert.ok(ageing.productCount >= 10, `expected aged products, got ${ageing.productCount}`);
  assert.ok(ageing.totalValue > 100_000, `expected meaningful ageing value, got ${ageing.totalValue}`);
  assert.ok(ageing.byCategory.length > 0);
  assert.ok(ageing.bySupplier.length > 0);

  const inventory = getInventorySummary(demoInput);
  assert.ok(inventory.totalValue > ageing.totalValue || inventory.slowShare > 0);

  const insights = buildOwnerInsights(demoInput);
  const ageingInsight = insights.find((i) => i.id === "insight-inventory-ageing-90");
  assert.ok(ageingInsight, "ageing insight should exist");
  assert.equal(ageingInsight!.explanationAvailable, true);

  const explanation = buildInsightExplanation(demoInput, "insight-inventory-ageing-90");
  assert.ok(explanation);
  assert.ok(explanation!.analysis.includes("calculated") || explanation!.analysis.includes("Satvaseekr"));
  assert.ok(explanation!.caveats.some((c) => /associated/i.test(c)));
  assert.ok(!/caused the inventory problem/i.test(explanation!.analysis));

  const production = getProductionSummary(demoInput);
  assert.ok(production.overdueJobs >= 1);

  const sales = getSalesSummary(demoInput);
  assert.ok(sales.monthTotal >= 0);

  const ask = answerOwnerQuestion(demoInput, "Why is this stock not moving?");
  assert.equal(ask.role, "satvaseekr");
  assert.ok(ask.text.includes("90"));

  const pushback = answerOwnerQuestion(demoInput, "You're ignoring wedding season and eight-week lead time.");
  assert.ok(/not verified|business context/i.test(pushback.text));

  console.log(JSON.stringify({
    ok: true,
    ageingProducts: ageing.productCount,
    ageingValue: ageing.totalValue,
    insights: insights.map((i) => i.id),
    overdueJobs: production.overdueJobs,
    inventoryValue: inventory.totalValue,
  }, null, 2));
}

run();
