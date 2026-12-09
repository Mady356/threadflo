import { dateAdd } from "../lib/intelligence/reports";
import { CANONICAL_CONTRACT_VERSION, type NormalizedRecord } from "../lib/canonical/normalize";
import { money } from "../lib/canonical/money";
import { present } from "../lib/canonical/presence";

export const CAP_ACCOUNT = "gid://shopify/Shop/2029";
export const CAP_LOCATION = "gid://shopify/Location/3001";
export const CAP_VARIANT = "gid://shopify/ProductVariant/4001";
export const CAP_OTHER_VARIANT = "gid://shopify/ProductVariant/4002";
const CAP_ITEM = "gid://shopify/InventoryItem/5001";

export function capHistory(today: string, count = 180) {
  return Array.from({ length: count }, (_, i) => {
    const date = dateAdd(today, i - count);
    const unavailable = i >= 43 && i <= 48;
    return { date, sold: unavailable ? 0 : [4, 7, 6, 6, 3, 8, 5, 3, 4, 4, 7][i % 11],
      availability: unavailable ? "unavailable" as const : "available" as const,
      openingAvailable: unavailable ? 0 : 100,
      knownAt: dateAdd(date, 1) + "T00:00:00.000Z", recordId: `fixture:availability:${date}` };
  });
}

export function capProjection(businessId: string, today: string, version: (n: number) => string) {
  const at = (n: number) => dateAdd(today, n) + "T00:00:00.000Z";
  function record(n: number, externalId: string, kind: NormalizedRecord["kind"], objectType: string, data: Partial<NormalizedRecord>): NormalizedRecord {
    return {
      contractVersion: CANONICAL_CONTRACT_VERSION, businessId, provider: "shopify", providerAccountId: CAP_ACCOUNT, kind, objectType, datasetKey: null,
      identity: { businessId, provider: "shopify", providerAccountId: CAP_ACCOUNT, scope: "account", datasetKey: null, objectType, parentKey: null, externalId },
      referencedKeys: [], occurredAt: at(-1), sourceUpdatedAt: at(0), collectedAt: at(0), normalizedAt: at(0),
      sourceVersionId: version(n), sourceRecordVersion: null, normalizerId: "product-stock-fixture", normalizerVersion: "1",
      currency: "USD", timezone: "UTC", financialBasis: "unknown", completeness: "summary", evidenceQuality: "file_import",
      originalRef: { sourceVersionId: version(n) }, money: {}, quantity: {}, quantityKind: null, attributes: {}, ...data,
    };
  }
  const link = (role: string, externalId: string) => ({ role, externalId, semanticsEstablished: true });
  const firstVariant = record(1, CAP_VARIANT, "catalogue_variant", "variant", {
    referencedKeys: [link("inventory_item", CAP_ITEM), link("product", "gid://shopify/Product/72")],
    attributes: { title: present("Field Cap · Slate"), sku: present("FIELD-SLATE"), inventory_tracked: present("true") },
  });
  const secondVariant = record(2, CAP_OTHER_VARIANT, "catalogue_variant", "variant", {
    referencedKeys: [link("inventory_item", CAP_ITEM + "2"), link("product", "gid://shopify/Product/72")],
    attributes: { title: present("Field Cap · Sand"), sku: present("FIELD-SAND"), inventory_tracked: present("true") },
  });
  const snapshot = (n: number, item: string, amount: bigint) => record(n, `stock-level-${n}`, "inventory_snapshot", "inventory_level", {
    quantityKind: "available_to_sell", quantity: { amount: present({ amount, scale: 0, unit: "unit" }) },
    attributes: { inventory_item_ref: present(item), location_ref: present(CAP_LOCATION) },
  });
  const orderId = "gid://shopify/Order/820";
  const order = record(5, orderId, "commerce_order", "order", { attributes: { lines_complete: present("true") } });
  const line = (n: number, variant: string, qty: bigint, currency = "USD") => record(n, `gid://shopify/Line/${n}`, "commerce_line", "line", {
    referencedKeys: [link("order", orderId), link("variant", variant)],
    quantity: { current: present({ amount: qty, scale: 0, unit: "unit" }), ordered: present({ amount: qty, scale: 0, unit: "unit" }) },
    money: { original_total: present(money(qty * 2400n, currency, 2, "gross")) },
  });
  return { rows: [firstVariant, secondVariant, snapshot(3, CAP_ITEM, 3n), snapshot(4, CAP_ITEM + "2", 20n), order, line(6, CAP_VARIANT, BigInt(capHistory(today).at(-1)!.sold)), line(7, CAP_OTHER_VARIANT, 2n)],
    conflict: snapshot(8, CAP_ITEM, 34n), mixedCurrency: line(9, CAP_VARIANT, 1n, "EUR") };
}
