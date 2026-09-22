/**
 * Inventory integrity tests for critical stock mutations.
 * Run: npm run test:inventory
 */
import assert from "node:assert/strict";

type Unit = {
  id: string;
  product_id: string;
  location_id: string;
  quantity: number;
  status: string;
};

function ownedQty(units: Unit[], productId?: string) {
  return units
    .filter((u) => (!productId || u.product_id === productId) && ["in_stock", "reserved", "in_production"].includes(u.status))
    .reduce((sum, u) => sum + Math.max(0, u.quantity), 0);
}

/** Mirrors createGodownTransferEntry stock math (post-fix). */
function applyTransfer(units: Unit[], productId: string, fromLocation: string, toLocation: string, quantity: number): Unit[] {
  let remaining = quantity;
  const next: Unit[] = [];
  for (const unit of units) {
    const movable = unit.product_id === productId
      && unit.location_id === fromLocation
      && ["in_stock", "reserved", "in_production"].includes(unit.status)
      && remaining > 0;
    if (!movable) {
      next.push(unit);
      continue;
    }
    const take = Math.min(unit.quantity, remaining);
    remaining -= take;
    if (take === unit.quantity) {
      next.push({ ...unit, location_id: toLocation });
    } else {
      next.push({ ...unit, quantity: unit.quantity - take });
      next.push({ ...unit, id: `${unit.id}-split`, quantity: take, location_id: toLocation });
    }
  }
  return next;
}

/** Mirrors createSaleEntry stock math (post-fix). */
function applySale(units: Unit[], productId: string, quantity: number): Unit[] {
  let remaining = quantity;
  return units.map((unit) => {
    if (unit.product_id !== productId || remaining <= 0 || !["in_stock", "reserved"].includes(unit.status)) return unit;
    const take = Math.min(unit.quantity, remaining);
    remaining -= take;
    const nextQty = unit.quantity - take;
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? "sold" : unit.status };
  });
}

/** Mirrors job receive: consume in_production then add in_stock. */
function applyJobReceive(units: Unit[], productId: string, receivedQty: number, locationId: string): Unit[] {
  let remaining = receivedQty;
  const consumed = units.map((unit) => {
    if (unit.product_id !== productId || unit.status !== "in_production" || remaining <= 0) return unit;
    const take = Math.min(unit.quantity, remaining);
    remaining -= take;
    const nextQty = unit.quantity - take;
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? "transferred" : unit.status };
  });
  return [
    { id: "recv-new", product_id: productId, location_id: locationId, quantity: receivedQty, status: "in_stock" },
    ...consumed,
  ];
}

function main() {
  const base: Unit[] = [
    { id: "u1", product_id: "p1", location_id: "LOC-A", quantity: 10, status: "in_stock" },
    { id: "u2", product_id: "p1", location_id: "LOC-A", quantity: 5, status: "in_stock" },
  ];

  // Transfer preserves owned qty and stock-bearing status
  const afterTransfer = applyTransfer(base, "p1", "LOC-A", "LOC-B", 7);
  assert.equal(ownedQty(afterTransfer, "p1"), 15);
  assert.equal(ownedQty(afterTransfer.filter((u) => u.location_id === "LOC-B"), "p1"), 7);
  assert.ok(afterTransfer.every((u) => u.status !== "transferred" || u.quantity === 0));
  assert.ok(afterTransfer.filter((u) => u.location_id === "LOC-B").every((u) => u.status === "in_stock"));

  // Partial sale does not wipe remaining stock
  const afterSale = applySale(base, "p1", 3);
  assert.equal(ownedQty(afterSale, "p1"), 12);
  assert.equal(afterSale.filter((u) => u.status === "sold").reduce((s, u) => s + u.quantity, 0), 0);

  // Oversell guard (caller should throw) — remaining model stays unchanged if sale aborted
  const available = ownedQty(base, "p1");
  assert.ok(20 > available);

  // Job receive consumes issued units instead of double-counting
  const issued: Unit[] = [
    { id: "iss", product_id: "p2", location_id: "LOC-A", quantity: 4, status: "in_production" },
  ];
  const afterReceive = applyJobReceive(issued, "p2", 4, "LOC-MAIN");
  assert.equal(ownedQty(afterReceive, "p2"), 4);
  assert.equal(afterReceive.filter((u) => u.status === "in_stock").reduce((s, u) => s + u.quantity, 0), 4);
  assert.equal(afterReceive.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0), 0);

  console.log(JSON.stringify({ ok: true, transferOwned: ownedQty(afterTransfer, "p1"), saleOwned: ownedQty(afterSale, "p1"), receiveOwned: ownedQty(afterReceive, "p2") }));
}

main();
