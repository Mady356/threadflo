"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// scripts/inventory-integrity-tests.ts
var import_strict = __toESM(require("node:assert/strict"));
function ownedQty(units, productId) {
  return units.filter((u) => (!productId || u.product_id === productId) && ["in_stock", "reserved", "in_production"].includes(u.status)).reduce((sum, u) => sum + Math.max(0, u.quantity), 0);
}
function applyTransfer(units, productId, fromLocation, toLocation, quantity) {
  let remaining = quantity;
  const next = [];
  for (const unit of units) {
    const movable = unit.product_id === productId && unit.location_id === fromLocation && ["in_stock", "reserved", "in_production"].includes(unit.status) && remaining > 0;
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
function applySale(units, productId, quantity) {
  let remaining = quantity;
  return units.map((unit) => {
    if (unit.product_id !== productId || remaining <= 0 || !["in_stock", "reserved"].includes(unit.status)) return unit;
    const take = Math.min(unit.quantity, remaining);
    remaining -= take;
    const nextQty = unit.quantity - take;
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? "sold" : unit.status };
  });
}
function applyJobReceive(units, productId, receivedQty, locationId) {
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
    ...consumed
  ];
}
function main() {
  const base = [
    { id: "u1", product_id: "p1", location_id: "LOC-A", quantity: 10, status: "in_stock" },
    { id: "u2", product_id: "p1", location_id: "LOC-A", quantity: 5, status: "in_stock" }
  ];
  const afterTransfer = applyTransfer(base, "p1", "LOC-A", "LOC-B", 7);
  import_strict.default.equal(ownedQty(afterTransfer, "p1"), 15);
  import_strict.default.equal(ownedQty(afterTransfer.filter((u) => u.location_id === "LOC-B"), "p1"), 7);
  import_strict.default.ok(afterTransfer.every((u) => u.status !== "transferred" || u.quantity === 0));
  import_strict.default.ok(afterTransfer.filter((u) => u.location_id === "LOC-B").every((u) => u.status === "in_stock"));
  const afterSale = applySale(base, "p1", 3);
  import_strict.default.equal(ownedQty(afterSale, "p1"), 12);
  import_strict.default.equal(afterSale.filter((u) => u.status === "sold").reduce((s, u) => s + u.quantity, 0), 0);
  const available = ownedQty(base, "p1");
  import_strict.default.ok(20 > available);
  const issued = [
    { id: "iss", product_id: "p2", location_id: "LOC-A", quantity: 4, status: "in_production" }
  ];
  const afterReceive = applyJobReceive(issued, "p2", 4, "LOC-MAIN");
  import_strict.default.equal(ownedQty(afterReceive, "p2"), 4);
  import_strict.default.equal(afterReceive.filter((u) => u.status === "in_stock").reduce((s, u) => s + u.quantity, 0), 4);
  import_strict.default.equal(afterReceive.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0), 0);
  console.log(JSON.stringify({ ok: true, transferOwned: ownedQty(afterTransfer, "p1"), saleOwned: ownedQty(afterSale, "p1"), receiveOwned: ownedQty(afterReceive, "p2") }));
}
main();
