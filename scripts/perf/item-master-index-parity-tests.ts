/**
 * The indexed Item Master derivation must produce exactly what the original
 * scans produced. Randomised records cover duplicate IDs, missing purchases,
 * shared suppliers and codes, multi-product groups, sold stock, v2 identities,
 * stored masters and fractional quantities.
 * Usage: node --import tsx scripts/perf/item-master-index-parity-tests.ts
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import * as next from "../../lib/item-master";
import * as reference from "./item-master-reference";
import type * as T from "../../lib/os-types";

let seed = 20261212;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <V>(values: V[]) => values[Math.floor(rand() * values.length)];
const maybe = <V>(value: V, p = 0.5) => (rand() < p ? value : null);

function world(size: number) {
  const suppliers = Array.from({ length: Math.max(2, size / 20) }, (_, i) => ({ id: `sup-${i}`, name: pick([`Supplier ${i}`, "Shared Name"]) })) as unknown as T.ExternalParty[];
  const supplierIds = [...suppliers.map((s) => s.id), null, "sup-missing"];
  const products = Array.from({ length: size }, (_, i) => ({
    id: pick([`p-${i}`, `p-${i}`, `p-${i}`, `p-${Math.floor(i / 2)}`]),
    title: pick([`Cap ${i % 37}`, `Cap ${i % 37} Navy`, "  Cap!! 7 ", `Kurta ${i}`]),
    supplier_id: pick(supplierIds),
    supplier_item_code: maybe(pick([`A-${i % 11}`, `a ${i % 11}`, "", `X${i}`])),
    barcode: maybe(`B${i % 13}`, 0.2), palki_sku: maybe(`PS${i % 5}`, 0.1), business_product_code: maybe(`BP-${i % 17}`, 0.3),
    supplier_item_description: maybe(`Desc ${i % 9}`, 0.3),
    identity_version: maybe(2, 0.15), canonical_product_id: maybe(`p-${i % 7}`, 0.1),
    item_master_id: maybe(pick([`im-sup-${i % 3}-a-${i % 11}`, "im-missing", `im-v2-p-${i % 7}`]), 0.25),
    created_at: `2026-0${1 + (i % 9)}-1${i % 9}T00:00:00Z`, updated_at: maybe(`2026-10-1${i % 9}T00:00:00Z`),
    category: maybe("Caps"), product_type: maybe("cap"), current_location_id: maybe("loc-1"), colour: maybe("Navy"),
  })) as unknown as T.Product[];
  const purchases = Array.from({ length: size / 4 }, (_, i) => ({
    id: pick([`pu-${i}`, `pu-${i}`, `pu-${Math.floor(i / 2)}`]), supplier_id: pick(supplierIds),
    invoice_date: maybe(`2026-0${1 + (i % 9)}-0${1 + (i % 8)}`), created_at: `2026-0${1 + (i % 9)}-2${i % 8}T00:00:00Z`,
  })) as unknown as T.PurchaseEntry[];
  const purchaseLines = Array.from({ length: size }, (_, i) => ({
    id: `pl-${i}`, purchase_entry_id: pick([...purchases.map((p) => p.id), "pu-missing"]),
    product_id: maybe(pick(products).id, 0.6), mapped_product_passport_id: maybe(`p-${i % 50}`, 0.1),
    supplier_item_code: maybe(`A-${i % 11}`), supplier_item_description: maybe(`Desc ${i % 9}`, 0.3),
    normalized_description: maybe(`norm ${i % 5}`, 0.3), raw_description: pick([`Raw ${i % 23}`, "Freight charge", "", "GST"]),
    mapping_status: pick(["mapped", "mapped", "ignored"]), item_master_id: maybe(`im-sup-${i % 3}-a-${i % 11}`, 0.2),
    quantity: pick([1, 2, 3.5, 0, null]), rate: pick([100, 99.99, null]), unit: maybe("pcs"), hsn_code: maybe("6505"),
  })) as unknown as T.PurchaseLineItem[];
  const inventoryUnits = Array.from({ length: size * 6 }, (_, i) => ({
    id: `u-${i}`, product_id: pick([...products.map((p) => p.id), "p-missing"]),
    status: pick(["in_stock", "in_stock", "sold", "written_off", "reserved"]), quantity: pick([1, 1, 2, 0.5, 0.1, null]),
  })) as unknown as T.InventoryUnit[];
  const existing = reference.buildItemMastersFromRecords({ businessId: "b", products: products.slice(0, size / 3), purchases, purchaseLines: purchaseLines.slice(0, size / 3), inventoryUnits, parties: suppliers })
    .map((m, i) => ({ ...m, notes: i % 3 ? m.notes : "kept", item_name: i % 4 ? m.item_name : "Renamed" }));
  return { products, purchases, purchaseLines, inventoryUnits, parties: suppliers, existing };
}

const RealDate = Date;
function frozen<V>(f: () => V): V {
  const fixed = new RealDate("2030-01-01T00:00:00.000Z").getTime();
  globalThis.Date = class extends RealDate { constructor(...args: unknown[]) { super(...((args.length ? args : [fixed]) as [number])); } static now() { return fixed; } } as DateConstructor;
  try { return f(); } finally { globalThis.Date = RealDate; }
}
let cases = 0;
for (const size of [20, 60, 200, 400]) {
  for (let round = 0; round < 25; round++) {
    const w = world(size);
    for (const existing of [[], w.existing]) {
      const input = { businessId: "b", existing, products: w.products, purchases: w.purchases, purchaseLines: w.purchaseLines, inventoryUnits: w.inventoryUnits, parties: w.parties };
      // Empty groups fall back to "now"; pin the clock so both sides see the same instant.
      const a = frozen(() => reference.buildItemMastersFromRecords(input)), b = frozen(() => next.buildItemMastersFromRecords(input));
      assert.deepEqual(b, a);
      assert.deepEqual(next.linkProductsToItemMasters(w.products, a), reference.linkProductsToItemMasters(w.products, a));
      assert.deepEqual(next.linkPurchaseLinesToItemMasters(w.purchaseLines, w.purchases, w.products, a), reference.linkPurchaseLinesToItemMasters(w.purchaseLines, w.purchases, w.products, a));
      for (const p of w.products.slice(0, 20)) {
        const ref = { supplierId: p.supplier_id, supplierItemCode: p.supplier_item_code, description: p.title };
        assert.equal(next.findItemMasterForReference(a, ref), reference.findItemMasterForReference(a, ref));
      }
      cases++;
    }
  }
}

// Scale check on the cap-seller shape: 2,000 products, 20,400 stock rows.
const big = world(2000);
big.inventoryUnits = Array.from({ length: 20400 }, (_, i) => ({ id: `u${i}`, product_id: big.products[i % 2000].id, status: i % 7 ? "in_stock" : "sold", quantity: 1 })) as unknown as T.InventoryUnit[];
const input = { businessId: "b", products: big.products, purchases: big.purchases, purchaseLines: big.purchaseLines, inventoryUnits: big.inventoryUnits, parties: big.parties };
const time = (f: () => unknown) => { const s = performance.now(); f(); return Math.round(performance.now() - s); };
const before = time(() => reference.linkProductsToItemMasters(big.products, reference.buildItemMastersFromRecords(input)));
const after = time(() => next.linkProductsToItemMasters(big.products, next.buildItemMastersFromRecords(input)));
console.log(`PASS item master index parity: ${cases} randomised cases identical; 2,000 products / 20,400 stock rows build+link ${before} ms -> ${after} ms`);
