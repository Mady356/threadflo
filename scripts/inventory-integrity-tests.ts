/**
 * Inventory integrity tests against the shared domain layer.
 * Run: npm run test:inventory
 */
import assert from "node:assert/strict";
import {
  applyGodownTransfer,
  applyJobIssue,
  applyJobReceive,
  applyPurchaseInward,
  applyPurchaseReturn,
  applySale,
  applySalesReturn,
  isDuplicatePurchaseKey,
  ownedQuantity,
  remainingReturnableQuantity,
  type InventoryUnitLike,
} from "../lib/inventory/domain";

let seq = 0;
const nextId = () => `u-${++seq}`;

function baseUnits(): InventoryUnitLike[] {
  return [
    {
      id: "u1",
      product_id: "p1",
      company_entity_id: "ent",
      location_id: "LOC-A",
      sku: "SKU-1",
      quantity: 10,
      status: "in_stock",
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "u2",
      product_id: "p1",
      company_entity_id: "ent",
      location_id: "LOC-A",
      sku: "SKU-1",
      quantity: 5,
      status: "in_stock",
      created_at: "2026-01-01T00:00:00Z",
    },
  ];
}

function main() {
  // Transfer preserves owned qty
  const afterTransfer = applyGodownTransfer(baseUnits(), {
    productId: "p1",
    fromLocationId: "LOC-A",
    toLocationId: "LOC-B",
    toEntityId: "ent",
    quantity: 7,
    createdAt: "2026-01-02T00:00:00Z",
    nextId,
  });
  assert.equal(ownedQuantity(afterTransfer, "p1"), 15);
  assert.equal(ownedQuantity(afterTransfer.filter((u) => u.location_id === "LOC-B"), "p1"), 7);

  // Insufficient transfer throws
  assert.throws(() =>
    applyGodownTransfer(baseUnits(), {
      productId: "p1",
      fromLocationId: "LOC-A",
      toLocationId: "LOC-B",
      toEntityId: "ent",
      quantity: 99,
      createdAt: "2026-01-02T00:00:00Z",
      nextId,
    }),
  );

  // Partial sale
  const afterSale = applySale(baseUnits(), [{ productId: "p1", quantity: 3 }]);
  assert.equal(ownedQuantity(afterSale, "p1"), 12);
  assert.throws(() => applySale(baseUnits(), [{ productId: "p1", quantity: 20 }]));

  // Repurchase merges into existing in_stock at same location
  const repurchase = applyPurchaseInward(baseUnits(), {
    productId: "p1",
    companyEntityId: "ent",
    locationId: "LOC-A",
    quantity: 4,
    rate: 100,
    receivedDate: "2026-01-03",
    createdAt: "2026-01-03T00:00:00Z",
    sku: "SKU-1",
    nextId,
  });
  assert.equal(repurchase.merged, true);
  assert.equal(ownedQuantity(repurchase.units, "p1"), 19);

  // New batch does not merge
  const newBatch = applyPurchaseInward(baseUnits(), {
    productId: "p1",
    companyEntityId: "ent",
    locationId: "LOC-A",
    quantity: 2,
    rate: 100,
    receivedDate: "2026-01-03",
    createdAt: "2026-01-03T00:00:00Z",
    sku: "SKU-1",
    newBatch: true,
    nextId,
  });
  assert.equal(newBatch.merged, false);
  assert.equal(ownedQuantity(newBatch.units, "p1"), 17);

  // Job issue only moves issued qty into production
  const afterIssue = applyJobIssue(baseUnits(), {
    productId: "p1",
    quantity: 4,
    fromLocationId: "LOC-A",
    toLocationId: "LOC-TRANSIT",
    companyEntityId: "ent",
    createdAt: "2026-01-04T00:00:00Z",
    nextId,
  });
  assert.equal(ownedQuantity(afterIssue, "p1"), 15);
  assert.equal(
    afterIssue.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0),
    4,
  );
  assert.equal(
    afterIssue.filter((u) => u.status === "in_stock").reduce((s, u) => s + u.quantity, 0),
    11,
  );

  // Job receive consumes issued then adds in_stock (no double count)
  const issued: InventoryUnitLike[] = [
    {
      id: "iss",
      product_id: "p2",
      company_entity_id: "ent",
      location_id: "LOC-A",
      sku: "P2",
      quantity: 4,
      status: "in_production",
      created_at: "2026-01-01T00:00:00Z",
    },
  ];
  const afterReceive = applyJobReceive(issued, {
    lines: [
      {
        productId: "p2",
        quantityReceived: 4,
        locationId: "LOC-MAIN",
        companyEntityId: "ent",
        sku: "P2",
        receivedDate: "2026-01-05",
      },
    ],
    createdAt: "2026-01-05T00:00:00Z",
    nextId,
  });
  assert.equal(ownedQuantity(afterReceive, "p2"), 4);
  assert.equal(afterReceive.filter((u) => u.status === "in_stock").reduce((s, u) => s + u.quantity, 0), 4);
  assert.equal(afterReceive.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0), 0);

  // Over-receive throws
  assert.throws(() =>
    applyJobReceive(issued, {
      lines: [{ productId: "p2", quantityReceived: 5, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-05" }],
      createdAt: "2026-01-05T00:00:00Z",
      nextId,
    }),
  );

  // Partial receive then remainder
  const partial = applyJobReceive(issued, {
    lines: [{ productId: "p2", quantityReceived: 1, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-05" }],
    createdAt: "2026-01-05T00:00:00Z",
    nextId,
  });
  assert.equal(partial.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0), 3);
  const remainder = applyJobReceive(partial, {
    lines: [{ productId: "p2", quantityReceived: 3, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-06" }],
    createdAt: "2026-01-06T00:00:00Z",
    nextId,
  });
  assert.equal(ownedQuantity(remainder, "p2"), 4);
  assert.throws(() =>
    applyJobReceive(remainder, {
      lines: [{ productId: "p2", quantityReceived: 1, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-07" }],
      createdAt: "2026-01-07T00:00:00Z",
      nextId,
    }),
  );

  // Purchase return respects owned qty
  const afterPret = applyPurchaseReturn(baseUnits(), { productId: "p1", quantity: 6 });
  assert.equal(ownedQuantity(afterPret, "p1"), 9);
  assert.throws(() => applyPurchaseReturn(baseUnits(), { productId: "p1", quantity: 99 }));
  assert.equal(remainingReturnableQuantity(10, 4), 6);
  assert.equal(remainingReturnableQuantity(10, 10), 0);

  // Sales return restores stock
  const soldUnits = applySale(baseUnits(), [{ productId: "p1", quantity: 15 }]);
  assert.equal(ownedQuantity(soldUnits, "p1"), 0);
  const restored = applySalesReturn(soldUnits, {
    productId: "p1",
    quantity: 5,
    locationId: "LOC-A",
    companyEntityId: "ent",
    sku: "SKU-1",
    createdAt: "2026-01-08T00:00:00Z",
    nextId,
  });
  assert.equal(ownedQuantity(restored, "p1"), 5);

  // Duplicate purchase key detection
  assert.equal(
    isDuplicatePurchaseKey(
      [{ supplier_id: "s1", invoice_number: "INV-1", status: "confirmed" }],
      { supplierId: "s1", invoiceNumber: "INV-1" },
    ),
    "duplicate_supplier_invoice",
  );
  assert.equal(
    isDuplicatePurchaseKey(
      [{ supplier_id: "s1", invoice_number: "INV-1", status: "draft" }],
      { supplierId: "s1", invoiceNumber: "INV-1" },
    ),
    null,
  );
  assert.equal(
    isDuplicatePurchaseKey(
      [{ supplier_id: "s1", invoice_number: "X", status: "confirmed", raw_ocr_payload: { extraction_id: "ex-1" } }],
      { supplierId: "s1", extractionId: "ex-1" },
    ),
    "duplicate_extraction",
  );

  console.log(
    JSON.stringify({
      ok: true,
      transferOwned: ownedQuantity(afterTransfer, "p1"),
      saleOwned: ownedQuantity(afterSale, "p1"),
      receiveOwned: ownedQuantity(afterReceive, "p2"),
      repurchaseOwned: ownedQuantity(repurchase.units, "p1"),
      returnOwned: ownedQuantity(afterPret, "p1"),
      restoredOwned: ownedQuantity(restored, "p1"),
    }),
  );
}

main();
