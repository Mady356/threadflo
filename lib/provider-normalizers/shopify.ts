/**
 * Shopify Admin GraphQL (adapter shopify.research 0.2.0, API 2026-10) to canonical records.
 * Shopify quantities are what the Shopify app records, never a warehouse count.
 * Shopify orders stay external commerce evidence; nothing here creates a Threadflo sale.
 */
import { mapSourceQuantity } from "../canonical/measures";
import { present } from "../canonical/presence";
import type { NormalizedRecord } from "../canonical/normalize";
import { emitter, field, hasMorePages, nodes, obj, scalarText, utcOrNull, type Emitter, type Normalizer, type Obj, type SourceEvidence } from "./common";

const ID = "shopify.admin-graphql";
const VERSION = "1.0.0";

const text = (o: Obj | null, key: string) => (o ? scalarText(o[key] ?? null) : null);
const ref = (role: string, externalId: string | null, semanticsEstablished = true) =>
  externalId ? [{ role, externalId, semanticsEstablished }] : [];

/** Shopify MoneyBag: shop currency is the merchant's books; presentment currency is what the buyer saw. */
function bag(e: Emitter, parent: Obj, key: string, basis: "gross" | "tax", path: string) {
  const f = field(parent, key);
  if (f.state !== "value") return e.money(f, null, basis, path);
  const shop = obj(obj(f.value)?.shopMoney);
  if (!shop) { e.issue(path, "money_bag_without_shop_money"); return { state: "unknown" as const }; }
  return e.money(field(shop, "amount"), text(shop, "currencyCode"), basis, path);
}

function sumBags(e: Emitter, items: Obj[] | null, key: string, basis: "gross" | "tax", path: string, currency: string | null): NormalizedRecord["money"][string] {
  if (!items) return { state: "missing" };
  let total = BigInt(0);
  let template: Extract<NormalizedRecord["money"][string], { state: "value" }> | null = null;
  for (const item of items) {
    const amount = bag(e, item, key, basis, path);
    if (amount.state !== "value") return { state: "unknown" };
    if (template && (template.value.currency !== amount.value.currency)) { e.issue(path, "mixed_currency"); return { state: "unknown" }; }
    template ??= amount;
    total += amount.value.minor;
  }
  // An empty list Shopify returned is an explicit zero, in the order's currency.
  if (!template) return e.money({ state: "value", value: "0" }, currency, basis, path);
  return present({ ...template.value, minor: total });
}

function sameId(e: Emitter, source: SourceEvidence, payload: Obj): string | null {
  const id = text(payload, "id");
  if (id !== source.nativeId) { e.issue("id", "payload_id_differs_from_native_id"); return null; }
  return id;
}

function order(source: SourceEvidence, normalizedAt: string) {
  const e = emitter(source, { id: `${ID}.order`, version: VERSION }, normalizedAt);
  const o = obj(source.payload);
  if (!o) { e.issue("$", "payload_not_object"); return e.done(); }
  const orderId = sameId(e, source, o);
  if (!orderId) return e.done();
  const currency = text(o, "currencyCode");
  const lines = nodes(o.lineItems);
  const linesComplete = lines !== null && !hasMorePages(o.lineItems);
  const refunds = nodes(o.refunds);
  e.emit("commerce_order", "order", { scope: "account", externalId: orderId }, {
    occurredAt: utcOrNull(o.processedAt) ?? utcOrNull(o.createdAt),
    currency,
    // Shopify's order total is the amount charged, so it already contains tax and discounts.
    financialBasis: "tax_inclusive",
    money: {
      total: bag(e, o, "totalPriceSet", "gross", "totalPriceSet"),
      current_total: bag(e, o, "currentTotalPriceSet", "gross", "currentTotalPriceSet"),
      tax: bag(e, o, "totalTaxSet", "tax", "totalTaxSet"),
      shipping: bag(e, o, "totalShippingPriceSet", "gross", "totalShippingPriceSet"),
      discount_in_total: bag(e, o, "totalDiscountsSet", "gross", "totalDiscountsSet"),
    },
    attributes: {
      order_name: e.text(field(o, "name")),
      financial_status: e.text(field(o, "displayFinancialStatus")),
      fulfillment_status: e.text(field(o, "displayFulfillmentStatus")),
      cancelled_at: e.text(field(o, "cancelledAt")),
      cancel_reason: e.text(field(o, "cancelReason")),
      source_name: e.text(field(o, "sourceName")),
      edited: e.text(field(o, "edited")),
      payment_gateways: Array.isArray(o.paymentGatewayNames) ? present(JSON.stringify(o.paymentGatewayNames)) : e.text(field(o, "paymentGatewayNames")),
      lines_complete: present(String(linesComplete)),
      refund_count: refunds ? present(String(refunds.length)) : { state: "missing" },
    },
  });
  for (const line of lines ?? []) {
    const lineId = text(line, "id");
    const variantId = text(obj(line.variant), "id");
    const sku = text(line, "sku");
    e.emit("commerce_line", "order_line", { scope: "account", externalId: lineId }, {
      occurredAt: utcOrNull(o.processedAt) ?? utcOrNull(o.createdAt),
      currency,
      // Line prices follow the shop's taxesIncluded setting, which is a different record (shop). Not assumed here.
      financialBasis: "unknown",
      referencedKeys: [...ref("order", orderId), ...ref("variant", variantId), ...ref("product", text(obj(line.product), "id")), ...ref("sku", sku, false)],
      quantity: {
        ordered: e.count(field(line, "quantity"), "unit", "lineItems.quantity"),
        current: e.count(field(line, "currentQuantity"), "unit", "lineItems.currentQuantity"),
      },
      money: {
        unit_price: bag(e, line, "originalUnitPriceSet", "gross", "lineItems.originalUnitPriceSet"),
        original_total: bag(e, line, "originalTotalSet", "gross", "lineItems.originalTotalSet"),
        discounted_total: bag(e, line, "discountedTotalSet", "gross", "lineItems.discountedTotalSet"),
        discount_allocated: sumBags(e, nodes(line.discountAllocations), "allocatedAmountSet", "gross", "lineItems.discountAllocations", currency),
        tax: sumBags(e, nodes(line.taxLines), "priceSet", "tax", "lineItems.taxLines", currency),
      },
      attributes: { sku: e.text(field(line, "sku")), title: e.text(field(line, "title")), variant_title: e.text(field(line, "variantTitle")) },
    });
  }
  for (const refund of refunds ?? []) {
    e.emit("refund", "refund", { scope: "account", externalId: text(refund, "id") }, {
      occurredAt: utcOrNull(refund.createdAt), currency, financialBasis: "tax_inclusive",
      referencedKeys: ref("order", orderId),
      money: { amount: bag(e, refund, "totalRefundedSet", "gross", "refunds.totalRefundedSet") },
      attributes: { refund_source: present("commerce_platform") },
    });
  }
  return e.done();
}

function variantRecord(e: Emitter, v: Obj, productId: string | null, objectType: string) {
  const inventoryItem = obj(v.inventoryItem);
  return e.emit("catalogue_variant", objectType, { scope: "account", externalId: text(v, "id") }, {
    occurredAt: utcOrNull(v.createdAt),
    referencedKeys: [...ref("product", productId), ...ref("inventory_item", text(inventoryItem, "id")), ...ref("sku", text(v, "sku"), false)],
    attributes: {
      sku: e.text(field(v, "sku")),
      title: e.text(field(v, "title")),
      // Variant prices carry no currency in this payload. Kept as the source decimal, not as money.
      price_decimal: e.text(field(v, "price")),
      compare_at_price_decimal: e.text(field(v, "compareAtPrice")),
      options: Array.isArray(v.selectedOptions) ? present(JSON.stringify(v.selectedOptions)) : { state: "missing" },
      inventory_policy: e.text(field(v, "inventoryPolicy")),
      inventory_tracked: inventoryItem ? e.text(field(inventoryItem, "tracked")) : { state: "missing" },
      barcodes: nodes(v.barcodes) ? present(JSON.stringify(nodes(v.barcodes)!.map((b) => ({ type: b.type ?? null, value: b.value ?? null })))) : { state: "missing" },
    },
  });
}

function imageRefs(media: Obj[] | null) {
  if (!media) return { state: "missing" as const };
  return present(JSON.stringify(media.map((m) => ({ id: m.id ?? null, type: m.mediaContentType ?? null, image: text(obj(m.image), "id") }))));
}

function product(source: SourceEvidence, normalizedAt: string) {
  const e = emitter(source, { id: `${ID}.product`, version: VERSION }, normalizedAt);
  const p = obj(source.payload);
  if (!p) { e.issue("$", "payload_not_object"); return e.done(); }
  const productId = sameId(e, source, p);
  if (!productId) return e.done();
  const variants = nodes(p.variants);
  e.emit("catalogue_product", "product", { scope: "account", externalId: productId }, {
    occurredAt: utcOrNull(p.createdAt),
    attributes: {
      title: e.text(field(p, "title")), handle: e.text(field(p, "handle")), status: e.text(field(p, "status")),
      vendor: e.text(field(p, "vendor")), product_type: e.text(field(p, "productType")),
      image_refs: imageRefs(nodes(p.media)),
      variants_complete: present(String(variants !== null && !hasMorePages(p.variants))),
    },
  });
  for (const v of variants ?? []) variantRecord(e, v, productId, "variant");
  return e.done();
}

function variant(source: SourceEvidence, normalizedAt: string) {
  const e = emitter(source, { id: `${ID}.variant`, version: VERSION }, normalizedAt);
  const v = obj(source.payload);
  if (!v) { e.issue("$", "payload_not_object"); return e.done(); }
  if (sameId(e, source, v)) variantRecord(e, v, text(obj(v.product), "id"), "variant");
  return e.done();
}

function inventoryItem(source: SourceEvidence, normalizedAt: string) {
  const e = emitter(source, { id: `${ID}.inventory`, version: VERSION }, normalizedAt);
  const item = obj(source.payload);
  if (!item) { e.issue("$", "payload_not_object"); return e.done(); }
  const itemId = sameId(e, source, item);
  if (!itemId) return e.done();
  const levels = nodes(item.inventoryLevels);
  if (!levels) e.issue("inventoryLevels", "levels_missing");
  const levelsComplete = String(levels !== null && !hasMorePages(item.inventoryLevels));
  for (const level of levels ?? []) {
    const levelId = text(level, "id");
    const locationId = text(obj(level.location), "id");
    for (const q of nodes(level.quantities) ?? []) {
      const name = text(q, "name") ?? "";
      const mapped = mapSourceQuantity("shopify", name);
      if (!mapped.mapped) { e.issue(`inventoryLevels.quantities.${name}`, "quantity_name_unmapped"); continue; }
      e.emit("inventory_snapshot", "inventory_quantity", { scope: "parent", parentKey: levelId, externalId: name }, {
        // When Shopify last changed this level; the snapshot's effective time.
        occurredAt: utcOrNull(level.updatedAt),
        quantityKind: mapped.kind,
        referencedKeys: [...ref("inventory_item", itemId), ...ref("location", locationId), ...ref("sku", text(item, "sku"), false)],
        quantity: { amount: e.count(field(q, "quantity"), "unit", `quantities.${name}`) },
        attributes: {
          source_quantity_name: present(name),
          location_ref: locationId ? present(locationId) : { state: "missing" },
          inventory_item_ref: itemId ? present(itemId) : { state: "missing" },
          sku: e.text(field(item, "sku")),
          tracked: e.text(field(item, "tracked")),
          levels_complete: present(levelsComplete),
          measurement: present("provider_app_quantity_not_physical_count"),
        },
      });
    }
  }
  return e.done();
}

/** Datasets with no canonical kind in contract 1.0.0. Recorded for review, never dropped. */
function noKind(kind: string) {
  return (source: SourceEvidence, normalizedAt: string) => {
    const e = emitter(source, { id: `${ID}.${kind}`, version: VERSION }, normalizedAt);
    e.issue("$", `no_canonical_kind:${kind}`);
    return e.done();
  };
}

const handlers: Record<string, (source: SourceEvidence, normalizedAt: string) => ReturnType<typeof order>> = {
  order, product, variant, inventory_item: inventoryItem, location: noKind("location"), discount: noKind("discount"),
};

export const shopifyNormalizers: Normalizer[] = Object.entries(handlers).map(([objectType, run]) => ({
  id: `${ID}.${objectType === "inventory_item" ? "inventory" : objectType}`, version: VERSION, provider: "shopify", objectTypes: [objectType],
  normalize: run,
}));
