/**
 * Owner analytics + chat persistence tests.
 * Run: npm run test:owner
 */
import assert from "node:assert/strict";
import {
  getInventoryAgeing,
  getSupplierPurchaseConcentration,
  type OwnerAnalyticsInput,
} from "../lib/owner/analytics";
import { buildOwnerInsights } from "../lib/owner/insights";
import { buildInsightExplanation } from "../lib/owner/explain";
import { seedOwnerAnalyticsDemoData } from "../lib/owner/demo-seed";
import { formatOwnerInr } from "../lib/owner/format";
import { answerOwnerQuestion } from "../lib/owner/ask";
import { getReportByKey, OWNER_REPORTS } from "../lib/owner/reports";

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
  assert.ok(OWNER_REPORTS.length >= 8);
  assert.ok(getReportByKey("inventory_ageing"));

  const demo = seedOwnerAnalyticsDemoData(new Date("2026-09-21T12:00:00.000Z"));
  const demoInput: OwnerAnalyticsInput = {
    ...baseInput(),
    products: demo.products,
    inventoryUnits: demo.inventoryUnits,
    movements: demo.movements,
    itemMasters: demo.itemMasters,
    parties: [
      { id: "party-supplier", name: "Rajesh Textiles", party_type: "supplier", phone: "", notes: "", created_at: "" },
      { id: "party-karigar", name: "Ramesh Karigar", party_type: "karigar", phone: "", notes: "", created_at: "" },
      ...demo.parties,
    ],
    saleEntries: demo.saleEntries,
    saleLines: demo.saleLines,
    purchases: [
      ...demo.purchases,
      {
        id: "bad-pur",
        company_entity_id: "ent-advayam",
        supplier_id: "party-karigar",
        invoice_number: "X",
        invoice_date: "2026-01-01",
        gstin_supplier: null,
        gstin_buyer: null,
        hsn_summary: {},
        subtotal: 50000,
        tax_total: 0,
        total: 50000,
        status: "confirmed",
        created_by: "u-warehouse",
        created_at: "2026-01-01T00:00:00.000Z",
      } as OwnerAnalyticsInput["purchases"][number],
    ],
    jobs: demo.jobs,
    jobIssueSlips: demo.jobIssueSlips,
  };

  const ageing = getInventoryAgeing(demoInput, 90);
  assert.ok(ageing.productCount >= 10);

  const supplierConc = getSupplierPurchaseConcentration(demoInput);
  assert.ok(supplierConc.every((row) => row.id !== "party-karigar"), "karigar must not appear in supplier purchase concentration");

  const insights = buildOwnerInsights(demoInput);
  assert.ok(insights.find((i) => i.id === "insight-inventory-ageing-90"));

  const explanation = buildInsightExplanation(demoInput, "insight-inventory-ageing-90");
  assert.ok(explanation);
  assert.ok(explanation!.caveats.some((c) => /associated/i.test(c)));

  const ask = answerOwnerQuestion(demoInput, "Why is this stock not moving?", {
    pageContext: { domain: "inventory", route: "/owner/inventory" },
  });
  assert.equal(ask.role, "satvaseekr");
  assert.ok((ask.references?.length || 0) > 0 || (ask.suggested_actions?.length || 0) > 0);

  const productAsk = answerOwnerQuestion(demoInput, "Why hasn't this moved?", {
    pageContext: { productId: ageing.products[0]?.productId, domain: "inventory" },
  });
  assert.ok(productAsk.references?.some((r) => r.type === "product"));

  console.log(JSON.stringify({
    ok: true,
    ageingProducts: ageing.productCount,
    reports: OWNER_REPORTS.length,
    supplierRows: supplierConc.length,
    askRefs: ask.references?.length || 0,
  }, null, 2));
}

run();
