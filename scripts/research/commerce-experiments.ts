import assert from "node:assert/strict";
import { RawNumber } from "../../lib/research/json";
import { ambiguous, cod, feeInvoiceId, gid, orderId } from "./commerce-fixture-data";

type Evidence = Record<string, any>;
type Read = (provider: "shopify" | "razorpay", dataset: string) => Promise<Evidence[]>;

function minorInteger(value: unknown): bigint {
  const text = value instanceof RawNumber ? value.source : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "";
  assert.match(text, /^-?\d+$/);
  return BigInt(text);
}
function majorToMinor(amount: string, currency: string): bigint {
  const precision = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 0;
  const parts = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount);
  assert.ok(parts && (parts[3]?.length ?? 0) <= precision, "amount exceeds currency precision");
  return BigInt(parts[1] + parts[2] + (parts[3] ?? "").padEnd(precision, "0"));
}

export async function runCommerceExperiments(read: Read, versions: Evidence[], feeInvoice: Evidence) {
  const shop = (dataset: string) => read("shopify", dataset);
  const razor = (dataset: string) => read("razorpay", dataset);
  const results: { id: string; synthetic: string; merchant: "BLOCKED" }[] = [];
  const result = (id: string, synthetic: string) => results.push({ id, synthetic, merchant: "BLOCKED" });
  const [products, variants, inventory, orders, fulfillments, returns, customers, checkouts, journeys, discounts,
    rzpOrders, payments, refunds, entries, settlements] = await Promise.all([
      shop("products"), shop("variants"), shop("inventory"), shop("orders"), shop("order_fulfillments"), shop("order_returns"),
      shop("customers"), shop("abandoned_checkouts"), shop("order_journeys"), shop("discounts"),
      razor("orders"), razor("payments"), razor("refunds"), razor("settlement_reconciliation"), razor("settlements"),
    ]);
  const primary = orders.find((x) => x.id === orderId)!;
  const line = primary.lineItems.nodes[0];
  const amount = (money: { currencyCode: string; amount: string }) => majorToMinor(money.amount, money.currencyCode);
  const total = (rows: Evidence[], field: string) => rows.reduce((sum, row) => sum + minorInteger(row[field]), BigInt(0));

  assert.equal(new Set(products.map((p) => p.vendor)).size, 2);
  assert.equal(variants.length, 2);
  assert.equal(variants.filter((v) => v.sku).length, 1);
  assert.equal(variants.filter((v) => v.barcodes.nodes.length).length, 1);
  assert.equal(new Set(variants.map((v) => v.id)).size, 2);
  assert.ok(rzpOrders.some((v) => v.id instanceof RawNumber && v.id.source === "90071992547409931337"));
  result("E01", "2 distinct provider variants and supplier-scoped products, 1 SKU and 1 barcode populated. Large native ID round-trips.");

  const enrichment = products.find((p) => p.id === gid("Product", 7))!;
  assert.equal(enrichment.media.nodes.length, 1);
  assert.match(enrichment.description, /Merchant claim/);
  assert.equal(enrichment.metafields.nodes[0].value, "cotton");
  result("E02", "Image reference, description and merchant-supplied cotton claim preserved. No image rights or material verification inferred.");

  const tracked = inventory.find((x) => x.tracked)!;
  const levels = tracked.inventoryLevels.nodes as Evidence[];
  assert.equal(new Set(levels.map((l) => l.location.id)).size, 2);
  const states = Object.fromEntries(levels[0].quantities.map((q: Evidence) => [q.name, q.quantity]));
  assert.equal(states.on_hand, 12);
  assert.equal(states.available, 7);
  assert.equal(states.committed, 3);
  assert.equal(states.reserved, 2);
  assert.ok(inventory.some((i) => !i.tracked && !i.inventoryLevels.nodes.length));
  result("E03", "Two locations. Warehouse observes 12 on hand, 7 available, 3 committed and 2 reserved. Untracked inventory stays distinct.");

  assert.equal(primary.lineItems.nodes.length, 12);
  assert.equal(line.sku, "OLD-KURTA");
  assert.equal(line.quantity, 3);
  assert.equal(line.currentQuantity, 2);
  assert.equal(fulfillments[0].fulfillments.length, 2);
  assert.equal(fulfillments[0].fulfillments[0].events.nodes[0].status, "DELIVERED");
  assert.equal(fulfillments[0].fulfillments[0].events.nodes.length, 12);
  assert.ok(orders.some((x) => x.cancelledAt && x.cancelReason === "CUSTOMER"));
  result("E04", "Twelve paged historical lines, original quantity 3/current 2 on the edited line, one cancellation and two separate fulfillments.");

  const closeInTime = (iso: string, epoch: number) => Math.abs(Date.parse(iso) - epoch * 1000) <= 86_400_000;
  const stableMatches = primary.transactions.flatMap((tx: Evidence) => payments.filter((p) =>
    tx.gateway === "razorpay" && ["CAPTURE", "SALE"].includes(tx.kind) && tx.status === "SUCCESS" && /^pay_[a-z0-9_]+$/.test(tx.paymentId) && tx.paymentId === p.id &&
    tx.amountSet.shopMoney.currencyCode === p.currency && amount(tx.amountSet.shopMoney) === minorInteger(p.amount) &&
    closeInTime(tx.processedAt, p.created_at)));
  assert.deepEqual(stableMatches.map((p: Evidence) => p.id), ["pay_first", "pay_second"]);
  const unresolved = orders.find((o) => o.id === ambiguous)!;
  const receipts = rzpOrders.filter((o) => o.receipt === unresolved.name && o.currency === unresolved.totalPriceSet.shopMoney.currencyCode &&
    minorInteger(o.amount) === amount(unresolved.totalPriceSet.shopMoney) && closeInTime(unresolved.createdAt, o.created_at));
  assert.equal(receipts.length, 2);
  assert.equal(orders.find((o) => o.id === cod)!.transactions.length, 0);
  assert.ok(payments.some((p) => p.id === "pay_direct" && !p.order_id));
  result("E05", "Two typed amount, currency and time corroborated candidates for one order. Two indistinguishable receipt candidates stay ambiguous. COD and direct payment stay separate.");

  const attempts = payments.filter((p) => p.order_id === "order_primary");
  const collected = attempts.filter((p) => p.status === "captured" && p.captured === true);
  const authorization = primary.transactions.find((tx: Evidence) => tx.kind === "AUTHORIZATION");
  const capture = primary.transactions.find((tx: Evidence) => tx.parentTransaction?.id === authorization.id);
  assert.ok(amount(authorization.amountSet.shopMoney) > amount(capture.amountSet.shopMoney));
  assert.equal(attempts.length, 4);
  assert.equal(attempts.filter((p) => p.status === "failed").length, 2);
  assert.equal(total(collected, "amount"), BigInt(79950));
  assert.ok(total(collected, "amount") < minorInteger(rzpOrders.find((o) => o.id === "order_primary")!.amount));
  assert.equal(amount({ amount: "1250", currencyCode: "JPY" }), minorInteger(payments.find((p) => p.id === "pay_yen")!.amount));
  assert.equal(amount({ amount: "12.340", currencyCode: "KWD" }), minorInteger(payments.find((p) => p.id === "pay_dinar")!.amount));
  result("E06", "Four attempts, two failed and two captured. Captured INR 799.50 against INR 950.00 requested; one capture is smaller than its Shopify authorization. JPY and KWD exponents verified in fixtures.");

  const settlement = settlements[0];
  const batch = entries.filter((entry) => entry.settlement_id === settlement.id && entry.currency === settlement.currency);
  assert.equal(batch.length, 5);
  const gross = total(batch.filter((r) => r.type === "payment"), "amount");
  const deductions = total(batch, "debit");
  const fees = total(batch, "fee");
  const tax = total(batch, "tax");
  const adjustments = total(batch.filter((r) => r.type === "adjustment"), "credit");
  const net = gross - deductions - fees + adjustments;
  assert.equal(net, total(batch, "credit") - total(batch, "debit"));
  assert.equal(net, minorInteger(settlement.amount));
  assert.equal(tax, minorInteger(settlement.tax));
  assert.equal(net - tax, BigInt(72876));
  result("E07", "Five entries. INR 799.50 gross − 50.00 refunds − 18.86 tax-inclusive fees + 1.00 adjustment = 731.64 net. Net credits less debits give the same result. Deducting tax twice gives 728.76.");

  assert.equal(returns[0].returns.nodes[0].totalQuantity, 2);
  assert.equal(returns[0].returns.nodes[0].exchangeLineItems.nodes[0].processedQuantity, 0);
  assert.equal(returns[0].refunds[0].refundLineItems.nodes[0].restocked, false);
  assert.equal(total(refunds.filter((r) => r.status === "processed"), "amount"), BigInt(5000));
  assert.deepEqual(refunds.filter((r) => r.status !== "processed").map((r) => r.status).sort(), ["failed", "pending"]);
  result("E08", "Two return units requested, one refund line without restocking, two processed partial gateway refunds, one pending and one failed. Physical receipt remains unknown.");

  const knownCustomer = customers[0].id;
  assert.equal(orders.filter((o) => o.customer?.id === knownCustomer).length, 2);
  assert.equal(customers[0].numberOfOrders, "2");
  result("E09", "Two Shopify orders share one shop-scoped customer reference. Contact fields and person-level inference are excluded.");

  assert.equal(checkouts.length, 2);
  assert.equal(checkouts.filter((row) => row.completedAt).length, 1);
  assert.equal(new Set(checkouts.map((row) => row.customer.id)).size, 1);
  result("E10", "Two checkout observations with one completed flag and one repeated synthetic customer reference. Order recovery joins and unmet demand are unproven.");

  const associated = journeys.find((j) => j.id === orderId)!.customerJourneySummary;
  assert.equal(associated.firstVisit.utmParameters.campaign, "kurta-launch");
  assert.equal(associated.lastVisit.utmParameters, null);
  assert.equal(journeys.find((j) => j.id === cod)!.customerJourneySummary.ready, false);
  result("E11", "One ready Shopify order journey with a first-visit UTM campaign, direct last visit and a separate not-ready journey. No causal attribution.");

  const applications = new Map(primary.discountApplications.nodes.map((d: Evidence) => [d.index, d.code]));
  const lineAllocation = line.discountAllocations[0];
  const shipAllocation = primary.shippingLines.nodes[0].discountAllocations[0];
  assert.equal(applications.get(lineAllocation.discountApplication.index), "STUDIO");
  assert.equal(applications.get(shipAllocation.discountApplication.index), "SHIP");
  assert.equal(amount(lineAllocation.allocatedAmountSet.shopMoney), BigInt(2000));
  assert.equal(amount(shipAllocation.allocatedAmountSet.shopMoney), BigInt(1000));
  assert.equal(discounts.length, 2);
  result("E12", "INR 20.00 item and INR 10.00 shipping allocations reference separate order application indexes. Promotion definitions stay separate from observed use.");

  assert.equal(feeInvoice.id, feeInvoiceId);
  assert.equal(feeInvoice.settlement_id, settlement.id);
  assert.equal(minorInteger(feeInvoice.total), fees);
  assert.equal(minorInteger(feeInvoice.fee) + minorInteger(feeInvoice.tax), fees);
  result("E13", "Fixture fee invoice and settlement deductions share INR 18.86 of cost evidence. The PDF checksum is verified separately.");

  const channels = await Promise.all(["payment_links", "qr_codes", "invoices", "subscriptions", "qr_payments"].map(razor));
  assert.ok(channels.every((data) => data.length === 1));
  assert.equal(channels[0][0].payments[0].payment_id, "pay_second");
  assert.equal(channels[2][0].payment_id, "pay_direct");
  assert.equal(channels[4][0].id, "pay_direct");
  const publications = await shop("publications");
  assert.ok(publications.some((p) => p.channels.nodes.some((channel: Evidence) => channel.handle === "pos")));
  result("E14", "Five channel collections observed, including a QR-to-payment relationship. The invoice links a Shopify-independent payment. POS collection and partner entitlements remain unverified.");

  assert.ok(versions.length >= 2);
  assert.ok(versions.every((version) => version.id === orderId));
  assert.deepEqual(new Set(versions.map((version) => version.edited)), new Set([true, false]));
  assert.equal(new Set(versions.map((version) => version.lineItems.nodes[0].id)).size, 1);
  result("E15", "Two observed order versions retain the same order and line IDs across an edit. Unobserved changes cannot be reconstructed.");
  return results;
}
