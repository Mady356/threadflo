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

// lib/threadflo/business-calendar.ts
var DEFAULT_BUSINESS_TIMEZONE = "Asia/Kolkata";
var formatters = /* @__PURE__ */ new Map();
function formatter(timeZone) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timeZone, format);
  }
  return format;
}
function isValidTimezone(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    formatter(value.trim());
    return true;
  } catch {
    return false;
  }
}
function businessTimezone(configured) {
  return isValidTimezone(configured) ? configured.trim() : DEFAULT_BUSINESS_TIMEZONE;
}
function businessDateAt(instant, timeZone) {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) throw new RangeError("Invalid instant");
  return formatter(businessTimezone(timeZone)).format(date);
}
var ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
function isCalendarDate(value) {
  if (typeof value !== "string") return false;
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.getUTCFullYear() === +match[1] && date.getUTCMonth() === +match[2] - 1 && date.getUTCDate() === +match[3];
}
function businessDateOf(value, timeZone) {
  if (!value) return "";
  if (isCalendarDate(value)) return value;
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? String(value).slice(0, 10) : businessDateAt(instant, timeZone);
}

// lib/inventory/domain.ts
var OWNED_STATUSES = ["in_stock", "reserved", "in_production"];
var SALEABLE_STATUSES = ["in_stock", "reserved"];
function ownedQuantity(units, productId) {
  return units.filter((u) => (!productId || u.product_id === productId) && OWNED_STATUSES.includes(u.status)).reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
}
function saleableQuantity(units, productId, locationId) {
  return units.filter(
    (u) => u.product_id === productId && SALEABLE_STATUSES.includes(u.status) && (!locationId || u.location_id === locationId)
  ).reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
}
function assertNonNegativeOwned(units, context) {
  for (const productId of Array.from(new Set(units.map((u) => u.product_id)))) {
    const qty = ownedQuantity(units, productId);
    if (qty < 0) throw new Error(`Inventory invariant violated (${context}): negative owned qty for ${productId}`);
  }
}
function applyPurchaseInward(units, input) {
  const quantity = Math.max(0, Number(input.quantity) || 0);
  if (quantity <= 0) throw new Error("Purchase quantity must be positive");
  if (!input.newBatch) {
    const existing = units.find((u) => {
      if (u.product_id !== input.productId || u.location_id !== input.locationId || u.status !== "in_stock") return false;
      if (u.cost_price == null) return true;
      return Number(u.cost_price) === Number(input.rate);
    });
    if (existing) {
      const next2 = units.map(
        (u) => u.id === existing.id ? {
          ...u,
          quantity: Math.max(0, Number(u.quantity) || 0) + quantity,
          cost_price: u.cost_price ?? input.rate,
          received_date: input.receivedDate
        } : u
      );
      assertNonNegativeOwned(next2, "purchase_inward_merge");
      return { units: next2, unitId: existing.id, merged: true };
    }
  }
  const unit = {
    id: input.nextId(),
    product_id: input.productId,
    company_entity_id: input.companyEntityId,
    location_id: input.locationId,
    sku: input.sku,
    barcode: input.barcode ?? null,
    quantity,
    status: "in_stock",
    cost_price: input.rate,
    selling_price: input.sellingPrice ?? (input.rate ? Math.round(input.rate * 1.6) : null),
    received_date: input.receivedDate,
    created_at: input.createdAt
  };
  const next = [unit, ...units];
  assertNonNegativeOwned(next, "purchase_inward_new");
  return { units: next, unitId: unit.id, merged: false };
}
function applyGodownTransfer(units, input) {
  let remaining = Math.max(0, Number(input.quantity) || 0);
  if (remaining <= 0) throw new Error("Transfer quantity must be positive");
  const available = saleableQuantity(units, input.productId, input.fromLocationId) + units.filter((u) => u.product_id === input.productId && u.location_id === input.fromLocationId && u.status === "in_production").reduce((s, u) => s + Math.max(0, u.quantity), 0);
  if (remaining > available) {
    throw new Error(`Insufficient stock for transfer: need ${remaining}, available ${available}`);
  }
  const next = [];
  for (const unit of units) {
    const movable = unit.product_id === input.productId && unit.location_id === input.fromLocationId && OWNED_STATUSES.includes(unit.status) && remaining > 0;
    if (!movable) {
      next.push(unit);
      continue;
    }
    const take = Math.min(Math.max(0, unit.quantity), remaining);
    remaining -= take;
    if (take === unit.quantity) {
      next.push({
        ...unit,
        company_entity_id: input.toEntityId,
        location_id: input.toLocationId
      });
    } else {
      next.push({ ...unit, quantity: unit.quantity - take });
      next.push({
        ...unit,
        id: input.nextId(),
        quantity: take,
        company_entity_id: input.toEntityId,
        location_id: input.toLocationId,
        created_at: input.createdAt
      });
    }
  }
  assertNonNegativeOwned(next, "godown_transfer");
  return next;
}
function applyJobIssue(units, input) {
  let remaining = Math.max(0, Number(input.quantity) || 0);
  if (remaining <= 0) throw new Error("Job issue quantity must be positive");
  const available = saleableQuantity(units, input.productId, input.fromLocationId || void 0);
  if (remaining > available) {
    throw new Error(`Insufficient stock for job issue: need ${remaining}, available ${available} (${input.productId})`);
  }
  const next = [];
  for (const unit of units) {
    const movable = unit.product_id === input.productId && SALEABLE_STATUSES.includes(unit.status) && (!input.fromLocationId || unit.location_id === input.fromLocationId) && remaining > 0;
    if (!movable) {
      next.push(unit);
      continue;
    }
    const take = Math.min(Math.max(0, unit.quantity), remaining);
    remaining -= take;
    if (take === unit.quantity) {
      next.push({
        ...unit,
        status: "in_production",
        location_id: input.toLocationId,
        company_entity_id: input.companyEntityId
      });
    } else {
      next.push({ ...unit, quantity: unit.quantity - take });
      next.push({
        ...unit,
        id: input.nextId(),
        quantity: take,
        status: "in_production",
        location_id: input.toLocationId,
        company_entity_id: input.companyEntityId,
        created_at: input.createdAt
      });
    }
  }
  assertNonNegativeOwned(next, "job_issue");
  return next;
}
function applySale(units, lines) {
  const remaining = /* @__PURE__ */ new Map();
  for (const line of lines) {
    const qty = Math.max(0, Number(line.quantity) || 0);
    remaining.set(line.productId, (remaining.get(line.productId) || 0) + qty);
  }
  for (const [productId, need] of Array.from(remaining.entries())) {
    const available = saleableQuantity(units, productId);
    if (need > available) {
      throw new Error(`Insufficient stock for sale: need ${need}, available ${available} (${productId})`);
    }
  }
  const next = units.map((unit) => {
    const need = remaining.get(unit.product_id);
    if (!need || need <= 0 || !SALEABLE_STATUSES.includes(unit.status)) return unit;
    const take = Math.min(Math.max(0, unit.quantity), need);
    remaining.set(unit.product_id, need - take);
    const nextQty = unit.quantity - take;
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? "sold" : unit.status };
  });
  assertNonNegativeOwned(next, "sale");
  return next;
}
function applyJobReceive(units, input) {
  const toConsume = /* @__PURE__ */ new Map();
  for (const line of input.lines) {
    const qty = Math.max(0, Number(line.quantityReceived) || 0);
    if (qty <= 0) continue;
    toConsume.set(line.productId, (toConsume.get(line.productId) || 0) + qty);
  }
  let working = units.map((unit) => {
    const need = toConsume.get(unit.product_id);
    if (!need || need <= 0 || unit.status !== "in_production") return unit;
    const take = Math.min(Math.max(0, unit.quantity), need);
    toConsume.set(unit.product_id, need - take);
    const nextQty = unit.quantity - take;
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? "transferred" : unit.status };
  });
  for (const [productId, leftover] of Array.from(toConsume.entries())) {
    if (leftover > 0) {
      throw new Error(`Cannot receive ${leftover} more than outstanding issued quantity for ${productId}`);
    }
  }
  const receivedUnits = input.lines.filter((line) => Number(line.quantityReceived) > 0).map((line) => ({
    id: input.nextId(),
    product_id: line.productId,
    company_entity_id: line.companyEntityId,
    location_id: line.locationId,
    sku: line.sku,
    barcode: line.barcode ?? null,
    quantity: Number(line.quantityReceived),
    status: "in_stock",
    cost_price: line.costPrice ?? null,
    selling_price: null,
    received_date: line.receivedDate,
    created_at: input.createdAt
  }));
  working = [...receivedUnits, ...working];
  assertNonNegativeOwned(working, "job_receive");
  return working;
}
function applyPurchaseReturn(units, input) {
  let remaining = Math.max(0, Number(input.quantity) || 0);
  if (remaining <= 0) throw new Error("Return quantity must be positive");
  const available = ownedQuantity(units, input.productId);
  if (remaining > available) {
    throw new Error(`Cannot return ${remaining}: only ${available} owned for ${input.productId}`);
  }
  const next = units.map((unit) => {
    if (unit.product_id !== input.productId || remaining <= 0 || !OWNED_STATUSES.includes(unit.status)) return unit;
    const take = Math.min(Math.max(0, unit.quantity), remaining);
    remaining -= take;
    const nextQty = unit.quantity - take;
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? "returned" : unit.status };
  });
  assertNonNegativeOwned(next, "purchase_return");
  return next;
}
function applySalesReturn(units, input) {
  const quantity = Math.max(0, Number(input.quantity) || 0);
  if (quantity <= 0) throw new Error("Sales return quantity must be positive");
  const soldish = units.find((u) => u.product_id === input.productId && u.status === "sold" && u.quantity === 0);
  if (soldish) {
    const restored = units.map(
      (u) => u.id === soldish.id ? {
        ...u,
        quantity,
        status: "in_stock",
        location_id: input.locationId,
        company_entity_id: input.companyEntityId
      } : u
    );
    assertNonNegativeOwned(restored, "sales_return_restore");
    return restored;
  }
  const unit = {
    id: input.nextId(),
    product_id: input.productId,
    company_entity_id: input.companyEntityId,
    location_id: input.locationId,
    sku: input.sku,
    barcode: input.barcode ?? null,
    quantity,
    status: "in_stock",
    cost_price: input.costPrice ?? null,
    selling_price: null,
    received_date: businessDateOf(input.createdAt),
    created_at: input.createdAt
  };
  const next = [unit, ...units];
  assertNonNegativeOwned(next, "sales_return_new");
  return next;
}
function remainingReturnableQuantity(originalLineQty, priorReturnedQty) {
  return Math.max(0, Number(originalLineQty) || 0) - Math.max(0, Number(priorReturnedQty) || 0);
}
function isDuplicatePurchaseKey(existing, input) {
  if (input.extractionId) {
    const hit2 = existing.find((p) => p.raw_ocr_payload?.extraction_id === input.extractionId);
    if (hit2) return "duplicate_extraction";
  }
  const invoice = String(input.invoiceNumber || "").trim().toLowerCase();
  if (!invoice) return null;
  const hit = existing.find(
    (p) => p.status === "confirmed" && p.supplier_id === input.supplierId && String(p.invoice_number || "").trim().toLowerCase() === invoice
  );
  return hit ? "duplicate_supplier_invoice" : null;
}

// scripts/inventory-integrity-tests.ts
var seq = 0;
var nextId = () => `u-${++seq}`;
function baseUnits() {
  return [
    {
      id: "u1",
      product_id: "p1",
      company_entity_id: "ent",
      location_id: "LOC-A",
      sku: "SKU-1",
      quantity: 10,
      status: "in_stock",
      created_at: "2026-01-01T00:00:00Z"
    },
    {
      id: "u2",
      product_id: "p1",
      company_entity_id: "ent",
      location_id: "LOC-A",
      sku: "SKU-1",
      quantity: 5,
      status: "in_stock",
      created_at: "2026-01-01T00:00:00Z"
    }
  ];
}
function main() {
  const afterTransfer = applyGodownTransfer(baseUnits(), {
    productId: "p1",
    fromLocationId: "LOC-A",
    toLocationId: "LOC-B",
    toEntityId: "ent",
    quantity: 7,
    createdAt: "2026-01-02T00:00:00Z",
    nextId
  });
  import_strict.default.equal(ownedQuantity(afterTransfer, "p1"), 15);
  import_strict.default.equal(ownedQuantity(afterTransfer.filter((u) => u.location_id === "LOC-B"), "p1"), 7);
  import_strict.default.throws(
    () => applyGodownTransfer(baseUnits(), {
      productId: "p1",
      fromLocationId: "LOC-A",
      toLocationId: "LOC-B",
      toEntityId: "ent",
      quantity: 99,
      createdAt: "2026-01-02T00:00:00Z",
      nextId
    })
  );
  const afterSale = applySale(baseUnits(), [{ productId: "p1", quantity: 3 }]);
  import_strict.default.equal(ownedQuantity(afterSale, "p1"), 12);
  import_strict.default.throws(() => applySale(baseUnits(), [{ productId: "p1", quantity: 20 }]));
  const repurchase = applyPurchaseInward(baseUnits(), {
    productId: "p1",
    companyEntityId: "ent",
    locationId: "LOC-A",
    quantity: 4,
    rate: 100,
    receivedDate: "2026-01-03",
    createdAt: "2026-01-03T00:00:00Z",
    sku: "SKU-1",
    nextId
  });
  import_strict.default.equal(repurchase.merged, true);
  import_strict.default.equal(ownedQuantity(repurchase.units, "p1"), 19);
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
    nextId
  });
  import_strict.default.equal(newBatch.merged, false);
  import_strict.default.equal(ownedQuantity(newBatch.units, "p1"), 17);
  const afterIssue = applyJobIssue(baseUnits(), {
    productId: "p1",
    quantity: 4,
    fromLocationId: "LOC-A",
    toLocationId: "LOC-TRANSIT",
    companyEntityId: "ent",
    createdAt: "2026-01-04T00:00:00Z",
    nextId
  });
  import_strict.default.equal(ownedQuantity(afterIssue, "p1"), 15);
  import_strict.default.equal(
    afterIssue.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0),
    4
  );
  import_strict.default.equal(
    afterIssue.filter((u) => u.status === "in_stock").reduce((s, u) => s + u.quantity, 0),
    11
  );
  const issued = [
    {
      id: "iss",
      product_id: "p2",
      company_entity_id: "ent",
      location_id: "LOC-A",
      sku: "P2",
      quantity: 4,
      status: "in_production",
      created_at: "2026-01-01T00:00:00Z"
    }
  ];
  const afterReceive = applyJobReceive(issued, {
    lines: [
      {
        productId: "p2",
        quantityReceived: 4,
        locationId: "LOC-MAIN",
        companyEntityId: "ent",
        sku: "P2",
        receivedDate: "2026-01-05"
      }
    ],
    createdAt: "2026-01-05T00:00:00Z",
    nextId
  });
  import_strict.default.equal(ownedQuantity(afterReceive, "p2"), 4);
  import_strict.default.equal(afterReceive.filter((u) => u.status === "in_stock").reduce((s, u) => s + u.quantity, 0), 4);
  import_strict.default.equal(afterReceive.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0), 0);
  import_strict.default.throws(
    () => applyJobReceive(issued, {
      lines: [{ productId: "p2", quantityReceived: 5, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-05" }],
      createdAt: "2026-01-05T00:00:00Z",
      nextId
    })
  );
  const partial = applyJobReceive(issued, {
    lines: [{ productId: "p2", quantityReceived: 1, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-05" }],
    createdAt: "2026-01-05T00:00:00Z",
    nextId
  });
  import_strict.default.equal(partial.filter((u) => u.status === "in_production").reduce((s, u) => s + u.quantity, 0), 3);
  const remainder = applyJobReceive(partial, {
    lines: [{ productId: "p2", quantityReceived: 3, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-06" }],
    createdAt: "2026-01-06T00:00:00Z",
    nextId
  });
  import_strict.default.equal(ownedQuantity(remainder, "p2"), 4);
  import_strict.default.throws(
    () => applyJobReceive(remainder, {
      lines: [{ productId: "p2", quantityReceived: 1, locationId: "LOC-MAIN", companyEntityId: "ent", sku: "P2", receivedDate: "2026-01-07" }],
      createdAt: "2026-01-07T00:00:00Z",
      nextId
    })
  );
  const afterPret = applyPurchaseReturn(baseUnits(), { productId: "p1", quantity: 6 });
  import_strict.default.equal(ownedQuantity(afterPret, "p1"), 9);
  import_strict.default.throws(() => applyPurchaseReturn(baseUnits(), { productId: "p1", quantity: 99 }));
  import_strict.default.equal(remainingReturnableQuantity(10, 4), 6);
  import_strict.default.equal(remainingReturnableQuantity(10, 10), 0);
  const soldUnits = applySale(baseUnits(), [{ productId: "p1", quantity: 15 }]);
  import_strict.default.equal(ownedQuantity(soldUnits, "p1"), 0);
  const restored = applySalesReturn(soldUnits, {
    productId: "p1",
    quantity: 5,
    locationId: "LOC-A",
    companyEntityId: "ent",
    sku: "SKU-1",
    createdAt: "2026-01-08T00:00:00Z",
    nextId
  });
  import_strict.default.equal(ownedQuantity(restored, "p1"), 5);
  import_strict.default.equal(
    isDuplicatePurchaseKey(
      [{ supplier_id: "s1", invoice_number: "INV-1", status: "confirmed" }],
      { supplierId: "s1", invoiceNumber: "INV-1" }
    ),
    "duplicate_supplier_invoice"
  );
  import_strict.default.equal(
    isDuplicatePurchaseKey(
      [{ supplier_id: "s1", invoice_number: "INV-1", status: "draft" }],
      { supplierId: "s1", invoiceNumber: "INV-1" }
    ),
    null
  );
  import_strict.default.equal(
    isDuplicatePurchaseKey(
      [{ supplier_id: "s1", invoice_number: "X", status: "confirmed", raw_ocr_payload: { extraction_id: "ex-1" } }],
      { supplierId: "s1", extractionId: "ex-1" }
    ),
    "duplicate_extraction"
  );
  console.log(
    JSON.stringify({
      ok: true,
      transferOwned: ownedQuantity(afterTransfer, "p1"),
      saleOwned: ownedQuantity(afterSale, "p1"),
      receiveOwned: ownedQuantity(afterReceive, "p2"),
      repurchaseOwned: ownedQuantity(repurchase.units, "p1"),
      returnOwned: ownedQuantity(afterPret, "p1"),
      restoredOwned: ownedQuantity(restored, "p1")
    })
  );
}
main();
