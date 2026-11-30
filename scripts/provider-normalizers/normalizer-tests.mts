/**
 * Field-level normalizer checks plus a regression over the existing synthetic Shiprocket fixture.
 *   node --import tsx scripts/provider-normalizers/normalizer-tests.mts
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { syntheticShiprocket } from "../../lib/research/adapters/shiprocket";
import { createGuardedHttp } from "../../lib/research/http";
import { createRequire } from "node:module";
import type { JsonValue } from "../../lib/research/json";
import { NORMALIZERS, normalizerFor, recordHash, shipmentStage, type SourceEvidence } from "../../lib/provider-normalizers/index";
import { shiprocketFixtureCredentials, shiprocketFixtureTransport } from "../research/shiprocket-fixtures";

// tsx loads lib/*.ts as CommonJS under the normalizers; use that same json module instance so instanceof RawNumber holds.
const { RawNumber, canonicalJson, parseLossless } = createRequire(import.meta.url)("../../lib/research/json.ts") as typeof import("../../lib/research/json");
const passed: string[] = [];
async function check(label: string, work: () => unknown | Promise<unknown>) { await work(); passed.push(label); console.log(`PASS ${label}`); }

const src = (provider: string, objectType: string, nativeId: string, payload: JsonValue, extra: Partial<SourceEvidence> = {}): SourceEvidence => ({
  businessId: "biz_test", provider, providerAccountId: "acct_1", datasetKey: "ds", objectType, nativeId, identityScope: "account", parentKey: null,
  sourceVersionId: "ver_1", sourceRecordVersion: null, sourceCreatedAt: null, sourceUpdatedAt: "2026-11-01T00:00:00Z", collectedAt: "2026-11-02T00:00:00Z",
  completeness: "summary", evidenceQuality: "source_native", synthetic: true, payload, ...extra,
});
const run = (s: SourceEvidence) => normalizerFor(s.provider, s.objectType)!.normalize(s, "2026-11-02T00:00:01Z");
const bag = (amount: string, currencyCode = "INR") => ({ shopMoney: { amount, currencyCode } });
const order = (extra: Record<string, JsonValue> = {}) => ({
  id: "gid://shopify/Order/1", currencyCode: "INR", processedAt: "2026-11-01T00:00:00Z", totalPriceSet: bag("100.00"), currentTotalPriceSet: bag("100.00"),
  totalTaxSet: bag("0.00"), lineItems: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }, ...extra,
});

await check("zero, provider null, missing and masked stay distinct", () => {
  const out = run(src("shopify", "order", "gid://shopify/Order/1", order({ totalShippingPriceSet: null, cancelReason: "‹masked text · 8 chars›" })));
  const o = out.records[0];
  assert.equal(o.money.tax.state, "value");
  assert.equal(o.money.tax.state === "value" && o.money.tax.value.minor, BigInt(0));
  assert.equal(o.money.shipping.state, "provider_null");
  assert.equal(o.money.discount_in_total.state, "missing");
  assert.equal(o.attributes.cancel_reason.state, "withheld");
});

await check("Shopify money parses to exact minor units; excess scale and unknown currency are issues, not guesses", () => {
  const out = run(src("shopify", "order", "gid://shopify/Order/1", order({ totalPriceSet: bag("10.005"), totalTaxSet: bag("1.00", "XTS") })));
  assert.equal(out.records[0].money.total.state, "unknown");
  assert.equal(out.records[0].money.tax.state, "unknown");
  assert.deepEqual(out.issues.map((i) => i.reason).sort(), ["currency_exponent_unknown:XTS", "money_rejected:scale_exceeded"]);
  const ok = run(src("shopify", "order", "gid://shopify/Order/1", order({ totalPriceSet: bag("1180.00") })));
  assert.equal(ok.records[0].money.total.state === "value" && ok.records[0].money.total.value.minor, BigInt(118000));
});

await check("truncated nested line pages are marked incomplete, never filled", () => {
  const out = run(src("shopify", "order", "gid://shopify/Order/1", order({ lineItems: { pageInfo: { hasNextPage: true, endCursor: "x" }, nodes: [] } }), { completeness: "partial" }));
  assert.equal(out.records[0].attributes.lines_complete.state === "value" && out.records[0].attributes.lines_complete.value, "false");
  assert.equal(out.records[0].completeness, "partial");
});

await check("a payload whose id disagrees with Connect's native id is refused for review", () => {
  const out = run(src("shopify", "order", "gid://shopify/Order/2", order()));
  assert.equal(out.records.length, 0);
  assert.deepEqual(out.issues.map((i) => i.reason), ["payload_id_differs_from_native_id"]);
  assert.equal(out.issues[0].sourceVersionId, "ver_1");
});

await check("Shopify quantity names map to Agent 2's kinds; unknown names are reported", () => {
  const out = run(src("shopify", "inventory_item", "gid://shopify/InventoryItem/1", {
    id: "gid://shopify/InventoryItem/1", sku: "A", tracked: true,
    inventoryLevels: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "gid://shopify/InventoryLevel/1", location: { id: "gid://shopify/Location/1" }, updatedAt: "2026-11-01T00:00:00Z",
      quantities: [{ name: "on_hand", quantity: 5 }, { name: "available", quantity: 4 }, { name: "mystery", quantity: 1 }] }] },
  }));
  assert.deepEqual(out.records.map((r) => r.quantityKind), ["recorded", "available_to_sell"]);
  assert.deepEqual(out.issues.map((i) => i.reason), ["quantity_name_unmapped"]);
  assert.ok(out.records.every((r) => r.identity!.scope === "parent" && r.identity!.parentKey === "gid://shopify/InventoryLevel/1"));
});

await check("Razorpay: failed payments keep null fees as provider_null; refunds are separate; settlements are not bank receipts", () => {
  const p = run(src("razorpay", "payment", "pay_1", { id: "pay_1", amount: 1000, currency: "INR", status: "failed", captured: false, fee: null, tax: null, created_at: 1762000000 }));
  assert.equal(p.records[0].money.fee.state, "provider_null");
  assert.equal(p.records[0].attributes.capture_stage.state === "value" && p.records[0].attributes.capture_stage.value, "failed");
  assert.equal(p.records[0].occurredAt, "2025-11-01T12:26:40Z");
  const big = run(src("razorpay", "payment", "pay_2", { id: "pay_2", amount: new RawNumber("90071992547409930"), currency: "INR", status: "captured" }));
  assert.equal(big.records[0].money.amount.state === "value" && big.records[0].money.amount.value.minor, BigInt("90071992547409930"));
  const missing = run(src("razorpay", "refund", "rfnd_1", { id: "rfnd_1", currency: "INR", payment_id: "pay_1" }));
  assert.deepEqual(missing.issues.map((i) => i.reason), ["contract_amount_missing_not_zero"]);
  const s = run(src("razorpay", "settlement", "setl_1", { id: "setl_1", amount: 100, currency: "INR", fees: 0, tax: 0, utr: "‹masked text · 10 chars›" }));
  assert.equal(s.records[0].attributes.bank_receipt_verified.state === "value" && s.records[0].attributes.bank_receipt_verified.value, "not_verified");
  assert.equal(s.records[0].attributes.bank_reference_reported.state, "withheld");
});

await check("Razorpay Shopify-order notes are references with unestablished semantics, never identity", () => {
  const p = run(src("razorpay", "payment", "pay_1", { id: "pay_1", amount: 1, currency: "INR", status: "captured", notes: { shopify_order_id: "gid://shopify/Order/9" } }));
  assert.deepEqual(p.records[0].referencedKeys.find((k) => k.role === "shopify_order"), { role: "shopify_order", externalId: "gid://shopify/Order/9", semanticsEstablished: false });
  assert.equal(p.records[0].identity!.externalId, "pay_1");
});

await check("Shiprocket stages keep booking, dispatch, attempt, delivery, RTO, return and cancellation apart", () => {
  assert.deepEqual(["NEW", "PICKED UP", "UNDELIVERED", "DELIVERED", "RTO DELIVERED", "RETURN DELIVERED", "CANCELED", "LOST?"].map((s) => shipmentStage(s)),
    ["booked", "dispatched", "delivery_attempted", "delivered", "rto", "return", "cancelled", "unknown"]);
  assert.equal(shipmentStage("DELIVERED", { isRto: true }), "rto");
  const s = run(src("shiprocket", "shipment", "1", { id: "1", status: "DELIVERED", payment_method: "COD" }));
  assert.equal(s.records[0].money.freight.state, "missing");
  assert.equal(s.records[0].money.cod_amount.state, "missing");
  assert.equal(s.records[0].attributes.cod_remittance.state === "value" && s.records[0].attributes.cod_remittance.value, "not_reported_by_dataset");
});

await check("normalization is deterministic: the same source version hashes the same", () => {
  const a = run(src("shopify", "order", "gid://shopify/Order/1", order()));
  const b = normalizerFor("shopify", "order")!.normalize(src("shopify", "order", "gid://shopify/Order/1", order(), { collectedAt: "2026-11-09T00:00:00Z" }), "2026-11-09T00:00:01Z");
  assert.equal(recordHash(a.records[0]), recordHash(b.records[0]));
});

await check("regression: the existing synthetic Shiprocket fixture normalizes without errors and drops its PII", async () => {
  const ctx = { connection: { id: "c", tenantId: "t", externalAccountId: "SYN-SR-A", host: null }, credentials: shiprocketFixtureCredentials("A"), http: createGuardedHttp(syntheticShiprocket.manifest, shiprocketFixtureTransport()) };
  let records = 0;
  const reasons = new Set<string>();
  for (const dataset of ["orders", "shipments", "tracking", "returns", "ndr", "weight_discrepancies"]) {
    const page = await syntheticShiprocket.fetchPage(ctx, { dataset, mode: "full", cursor: null, pageSize: 25, positionKey: "t" } as never);
    for (const r of page.records) {
      const payload = parseLossless(canonicalJson(r.payload));
      const out = normalizerFor("shiprocket", r.objectType)!.normalize(src("shiprocket", r.objectType, r.externalId, payload), "2026-11-02T00:00:01Z");
      records += out.records.length;
      out.issues.forEach((i) => reasons.add(i.reason));
      const text = canonicalJson(JSON.parse(JSON.stringify(out.records, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
      for (const pii of ["customer@example.test", "9999900001", "Synthetic Customer", "Synthetic address"]) assert.ok(!text.includes(pii), pii);
    }
  }
  assert.ok(records > 20);
  assert.deepEqual([...reasons].sort(), ["no_canonical_kind:weight_discrepancy", "tracking_unavailable"]);
});

await check("every registered normalizer is versioned and the module imports no operational write path", () => {
  for (const n of NORMALIZERS) assert.match(n.version, /^\d+\.\d+\.\d+$/);
  const dir = new URL("../../lib/provider-normalizers/", import.meta.url);
  for (const file of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".ts"))) {
    const text = readFileSync(new URL(file, dir), "utf8");
    assert.ok(!/supabase|sales_visits|inventory_units|apply_stock_delta|lib\/sales|service_role/i.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")), file);
  }
});

console.log(`\n${passed.length} normalizer checks passed. Synthetic inputs only.`);
