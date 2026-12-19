import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const local = createRequire(import.meta.url);
const { merchantAgentPilot, requirePilot } = local(
  "../lib/server/merchant-agent-pilot",
) as typeof import("../lib/server/merchant-agent-pilot");
const stock = local(
  "../app/api/intelligence/product-stock/route",
) as typeof import("../app/api/intelligence/product-stock/route");
const orders = local(
  "../app/api/intelligence/order-operations/route",
) as typeof import("../app/api/intelligence/order-operations/route");
const { runStockBatch, scheduleStockReviews } = local(
  "../lib/server/product-stock-worker",
) as typeof import("../lib/server/product-stock-worker");
const { monitorOnce, queueDueReconciliation } = local(
  "../lib/server/order-operations",
) as typeof import("../lib/server/order-operations");
const business = "00000000-0000-4000-8000-000000000001";
const none = { stock: false, orders: false };
test("default off, strict parsing, independent settings and business isolation", () => {
  delete process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID;
  process.env.THREADFLO_PRODUCT_STOCK_PILOT = "1";
  process.env.THREADFLO_ORDER_OPERATIONS_PILOT = "1";
  assert.deepEqual(merchantAgentPilot(business), none);
  for (const id of ["*", "invalid", business + ",*", " " + business]) {
    process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID = id;
    assert.deepEqual(merchantAgentPilot(id), none);
  }
  process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID = business;
  for (const a of ["", "0", "true", "1", "1 "])
    for (const b of ["", "0", "true", "1", "1 "]) {
      process.env.THREADFLO_PRODUCT_STOCK_PILOT = a;
      process.env.THREADFLO_ORDER_OPERATIONS_PILOT = b;
      assert.deepEqual(merchantAgentPilot(business), {
        stock: a === "1",
        orders: b === "1",
      });
      assert.deepEqual(merchantAgentPilot(undefined), none);
      assert.throws(() => requirePilot("stock", business.slice(0, -1) + "2"), {
        status: 404,
      });
    }
});
test("off routes refuse even malformed and spoofed requests before auth, body or storage", async () => {
  delete process.env.THREADFLO_PRODUCT_STOCK_PILOT;
  delete process.env.THREADFLO_ORDER_OPERATIONS_PILOT;
  process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID = business;
  for (const route of [orders, stock])
    for (const method of ["GET", "POST"] as const) {
      const request = new Request(
        "http://localhost/?business=" + business + "&enabled=1",
        {
          method,
          headers: { "x-business-id": business },
          body: method === "POST" ? "invalid" : undefined,
        },
      );
      const response = await route[method](request);
      assert.equal(response.status, 404);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
      assert.equal(request.bodyUsed, false);
    }
  await assert.rejects(runStockBatch(), { status: 404 });
  await assert.rejects(scheduleStockReviews(), { status: 404 });
  await assert.rejects(monitorOnce(), { status: 404 });
  await assert.rejects(queueDueReconciliation(1), { status: 404 });
});
