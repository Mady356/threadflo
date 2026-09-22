/**
 * Owner analytics + chat persistence tests.
 * Run: npm run test:owner
 */
import assert from "node:assert/strict";
import {
  getInventoryAgeing,
  getSupplierPurchaseConcentration,
  getProductionSummary,
  getOverdueJobs,
  getSalesSummary,
  getBusinessToday,
  getCustomerSummary,
  getCustomerSales,
  getProductSupplier,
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

  const closedOnly = { ...demoInput, jobs: demoInput.jobs.map(j => ({ ...j, status: "returned" as const, completed_at: null })) };
  assert.equal(getProductionSummary(closedOnly).openJobs, 0, "returned jobs without completed_at stay closed");
  assert.equal(getProductionSummary(closedOnly).overdueJobs, getOverdueJobs(closedOnly).length);
  const slipDue = { ...demoInput, jobs: demoInput.jobs.map(j => ({ ...j, due_date: null })), jobIssueSlips: demoInput.jobIssueSlips.map(s => ({ ...s, expected_return_date: "2026-09-01" })) };
  assert.equal(getProductionSummary(slipDue).overdueJobs, getOverdueJobs(slipDue).length, "metrics and rows use the same slip due date");
  assert.ok(getOverdueJobs(slipDue).length > 0);
  const drafts = { ...demoInput, saleEntries: demoInput.saleEntries.map(s => ({ ...s, status: "draft" as const })) };
  assert.equal(getSalesSummary(drafts).monthTotal, 0, "drafts do not count as confirmed sales");
  assert.equal(getCustomerSummary(drafts).topByValue.length, 0);
  assert.equal(getBusinessToday(demoInput).salesTotal, getSalesSummary(demoInput).todayTotal, "Today never displays a monthly total");
  const customerSales = getCustomerSales(demoInput, demoInput.saleEntries[0].customer_id!);
  assert.ok(customerSales.every(s => s.status === "confirmed"));
  assert.equal(getCustomerSales({ ...demoInput, saleEntries: [{ ...demoInput.saleEntries[0], customer_id: null, customer_passport_id: null }] }, "missing").length, 0, "missing IDs cannot match anonymous customers");
  const mappedProduct = demoInput.products[0];
  const sourceInput = { ...demoInput, products: [{ ...mappedProduct, supplier_id: "party-karigar" }], purchases: [{ ...demoInput.purchases[0], id: "purchase-source", supplier_id: "party-supplier", status: "confirmed" as const }], purchaseLines: [{ id: "source-line", product_id: mappedProduct.id, purchase_entry_id: "purchase-source" } as OwnerAnalyticsInput["purchaseLines"][number]] };
  assert.equal(getProductSupplier(sourceInput, sourceInput.products[0])?.id, "party-supplier", "purchase source takes priority over production assignment");
  assert.equal(getProductSupplier({ ...sourceInput, purchases: [], purchaseLines: [] }, sourceInput.products[0]), null, "karigar cannot become a purchase supplier");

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
