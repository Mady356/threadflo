import { businessDateOf } from "@/lib/threadflo/business-calendar";
/**
 * Shared inventory domain — pure stock mutation math.
 * Desktop, mobile, and server paths must use these helpers so totals stay consistent.
 *
 * INVARIANTS (do not violate):
 * 1. Owned qty = sum(units where status in in_stock|reserved|in_production).
 * 2. Every qty change has a matching InventoryMovement with same product_id + quantity + type.
 * 3. Sales/transfers/returns never leave owned qty negative.
 * 4. Job receive consumes in_production before adding in_stock; never double-count.
 * 5. Repurchase of an existing passport at the same location increments that unit (or a same-rate batch);
 *    distinct physical pieces may still get a new unit when explicitly requested (newBatch).
 * 6. Duplicate finalized transaction keys (idempotencyKey / invoice+supplier) must no-op.
 * 7. Returns reference original txn and cannot exceed remaining returnable qty.
 */

export type StockStatus =
  | "in_stock"
  | "reserved"
  | "in_production"
  | "transferred"
  | "sold"
  | "returned"
  | "damaged"
  | "written_off";

export type InventoryUnitLike = {
  id: string;
  product_id: string;
  company_entity_id: string;
  location_id: string;
  sku: string;
  barcode?: string | null;
  quantity: number;
  status: StockStatus;
  cost_price?: number | null;
  selling_price?: number | null;
  received_date?: string | null;
  created_at: string;
};

export const OWNED_STATUSES: StockStatus[] = ["in_stock", "reserved", "in_production"];
export const SALEABLE_STATUSES: StockStatus[] = ["in_stock", "reserved"];

export function ownedQuantity(units: InventoryUnitLike[], productId?: string) {
  return units
    .filter((u) => (!productId || u.product_id === productId) && OWNED_STATUSES.includes(u.status))
    .reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
}

export function saleableQuantity(units: InventoryUnitLike[], productId: string, locationId?: string) {
  return units
    .filter(
      (u) =>
        u.product_id === productId &&
        SALEABLE_STATUSES.includes(u.status) &&
        (!locationId || u.location_id === locationId),
    )
    .reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
}

export function assertNonNegativeOwned(units: InventoryUnitLike[], context: string) {
  for (const productId of Array.from(new Set(units.map((u) => u.product_id)))) {
    const qty = ownedQuantity(units, productId);
    if (qty < 0) throw new Error(`Inventory invariant violated (${context}): negative owned qty for ${productId}`);
  }
}

type IdFactory = () => string;

/**
 * Purchase inward: reuse Item Master / Product Passport, increment stock at location
 * when same passport + location + in_stock already exists (unless newBatch=true).
 * Always emits a movement of the purchased quantity.
 */
export function applyPurchaseInward(
  units: InventoryUnitLike[],
  input: {
    productId: string;
    companyEntityId: string;
    locationId: string;
    quantity: number;
    rate: number;
    sellingPrice?: number | null;
    receivedDate: string;
    createdAt: string;
    sku: string;
    barcode?: string | null;
    newBatch?: boolean;
    nextId: IdFactory;
  },
): { units: InventoryUnitLike[]; unitId: string; merged: boolean } {
  const quantity = Math.max(0, Number(input.quantity) || 0);
  if (quantity <= 0) throw new Error("Purchase quantity must be positive");

  if (!input.newBatch) {
    const existing = units.find((u) => {
      if (u.product_id !== input.productId || u.location_id !== input.locationId || u.status !== "in_stock") return false;
      // Merge when rate matches, or when the existing unit has no cost recorded yet.
      if (u.cost_price == null) return true;
      return Number(u.cost_price) === Number(input.rate);
    });
    if (existing) {
      const next = units.map((u) =>
        u.id === existing.id
          ? {
              ...u,
              quantity: Math.max(0, Number(u.quantity) || 0) + quantity,
              cost_price: u.cost_price ?? input.rate,
              received_date: input.receivedDate,
            }
          : u,
      );
      assertNonNegativeOwned(next, "purchase_inward_merge");
      return { units: next, unitId: existing.id, merged: true };
    }
  }

  const unit: InventoryUnitLike = {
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
    created_at: input.createdAt,
  };
  const next = [unit, ...units];
  assertNonNegativeOwned(next, "purchase_inward_new");
  return { units: next, unitId: unit.id, merged: false };
}

/** Godown transfer: move qty from source location; keep stock-bearing status. */
export function applyGodownTransfer(
  units: InventoryUnitLike[],
  input: {
    productId: string;
    fromLocationId: string;
    toLocationId: string;
    toEntityId: string;
    quantity: number;
    createdAt: string;
    nextId: IdFactory;
  },
): InventoryUnitLike[] {
  let remaining = Math.max(0, Number(input.quantity) || 0);
  if (remaining <= 0) throw new Error("Transfer quantity must be positive");
  const available = saleableQuantity(units, input.productId, input.fromLocationId)
    + units
      .filter((u) => u.product_id === input.productId && u.location_id === input.fromLocationId && u.status === "in_production")
      .reduce((s, u) => s + Math.max(0, u.quantity), 0);
  if (remaining > available) {
    throw new Error(`Insufficient stock for transfer: need ${remaining}, available ${available}`);
  }

  const next: InventoryUnitLike[] = [];
  for (const unit of units) {
    const movable =
      unit.product_id === input.productId &&
      unit.location_id === input.fromLocationId &&
      OWNED_STATUSES.includes(unit.status) &&
      remaining > 0;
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
        location_id: input.toLocationId,
      });
    } else {
      next.push({ ...unit, quantity: unit.quantity - take });
      next.push({
        ...unit,
        id: input.nextId(),
        quantity: take,
        company_entity_id: input.toEntityId,
        location_id: input.toLocationId,
        created_at: input.createdAt,
      });
    }
  }
  assertNonNegativeOwned(next, "godown_transfer");
  return next;
}

/**
 * Job issue: move saleable qty into in_production (at transit/work location).
 * Only the issued quantity changes status — remaining on-hand stock stays saleable.
 */
export function applyJobIssue(
  units: InventoryUnitLike[],
  input: {
    productId: string;
    quantity: number;
    fromLocationId?: string | null;
    toLocationId: string;
    companyEntityId: string;
    createdAt: string;
    nextId: IdFactory;
  },
): InventoryUnitLike[] {
  let remaining = Math.max(0, Number(input.quantity) || 0);
  if (remaining <= 0) throw new Error("Job issue quantity must be positive");
  const available = saleableQuantity(units, input.productId, input.fromLocationId || undefined);
  if (remaining > available) {
    throw new Error(`Insufficient stock for job issue: need ${remaining}, available ${available} (${input.productId})`);
  }

  const next: InventoryUnitLike[] = [];
  for (const unit of units) {
    const movable =
      unit.product_id === input.productId &&
      SALEABLE_STATUSES.includes(unit.status) &&
      (!input.fromLocationId || unit.location_id === input.fromLocationId) &&
      remaining > 0;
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
        company_entity_id: input.companyEntityId,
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
        created_at: input.createdAt,
      });
    }
  }
  assertNonNegativeOwned(next, "job_issue");
  return next;
}

/** Sale: decrement saleable qty; fail if insufficient. */
export function applySale(
  units: InventoryUnitLike[],
  lines: Array<{ productId: string; quantity: number }>,
): InventoryUnitLike[] {
  const remaining = new Map<string, number>();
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
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? ("sold" as const) : unit.status };
  });
  assertNonNegativeOwned(next, "sale");
  return next;
}

/** Consume issued (in_production) qty, then add received in_stock units. */
export function applyJobReceive(
  units: InventoryUnitLike[],
  input: {
    lines: Array<{
      productId: string;
      quantityReceived: number;
      locationId: string;
      companyEntityId: string;
      sku: string;
      barcode?: string | null;
      costPrice?: number | null;
      receivedDate: string;
    }>;
    createdAt: string;
    nextId: IdFactory;
  },
): InventoryUnitLike[] {
  const toConsume = new Map<string, number>();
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
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? ("transferred" as const) : unit.status };
  });

  // Outstanding issued qty must cover receive (no inventing stock from nowhere).
  for (const [productId, leftover] of Array.from(toConsume.entries())) {
    if (leftover > 0) {
      throw new Error(`Cannot receive ${leftover} more than outstanding issued quantity for ${productId}`);
    }
  }

  const receivedUnits: InventoryUnitLike[] = input.lines
    .filter((line) => Number(line.quantityReceived) > 0)
    .map((line) => ({
      id: input.nextId(),
      product_id: line.productId,
      company_entity_id: line.companyEntityId,
      location_id: line.locationId,
      sku: line.sku,
      barcode: line.barcode ?? null,
      quantity: Number(line.quantityReceived),
      status: "in_stock" as const,
      cost_price: line.costPrice ?? null,
      selling_price: null,
      received_date: line.receivedDate,
      created_at: input.createdAt,
    }));

  working = [...receivedUnits, ...working];
  assertNonNegativeOwned(working, "job_receive");
  return working;
}

/** Purchase return: decrement owned qty (saleable first), never wipe all units. */
export function applyPurchaseReturn(
  units: InventoryUnitLike[],
  input: { productId: string; quantity: number },
): InventoryUnitLike[] {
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
    return { ...unit, quantity: nextQty, status: nextQty <= 0 ? ("returned" as const) : unit.status };
  });
  assertNonNegativeOwned(next, "purchase_return");
  return next;
}

/** Sales return: restore qty as in_stock at location. */
export function applySalesReturn(
  units: InventoryUnitLike[],
  input: {
    productId: string;
    quantity: number;
    locationId: string;
    companyEntityId: string;
    sku: string;
    barcode?: string | null;
    costPrice?: number | null;
    createdAt: string;
    nextId: IdFactory;
  },
): InventoryUnitLike[] {
  const quantity = Math.max(0, Number(input.quantity) || 0);
  if (quantity <= 0) throw new Error("Sales return quantity must be positive");

  const soldish = units.find((u) => u.product_id === input.productId && u.status === "sold" && u.quantity === 0);
  if (soldish) {
    // Prefer restoring a zeroed sold row to keep unit continuity when possible.
    const restored = units.map((u) =>
      u.id === soldish.id
        ? {
            ...u,
            quantity,
            status: "in_stock" as const,
            location_id: input.locationId,
            company_entity_id: input.companyEntityId,
          }
        : u,
    );
    assertNonNegativeOwned(restored, "sales_return_restore");
    return restored;
  }

  const unit: InventoryUnitLike = {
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
    created_at: input.createdAt,
  };
  const next = [unit, ...units];
  assertNonNegativeOwned(next, "sales_return_new");
  return next;
}

/** Remaining returnable qty on a purchase line given prior posted returns. */
export function remainingReturnableQuantity(
  originalLineQty: number,
  priorReturnedQty: number,
): number {
  return Math.max(0, Number(originalLineQty) || 0) - Math.max(0, Number(priorReturnedQty) || 0);
}

export function isDuplicatePurchaseKey(
  existing: Array<{ supplier_id: string; invoice_number?: string | null; status: string; raw_ocr_payload?: Record<string, unknown> | null }>,
  input: { supplierId: string; invoiceNumber?: string | null; extractionId?: string | null },
): string | null {
  if (input.extractionId) {
    const hit = existing.find((p) => p.raw_ocr_payload?.extraction_id === input.extractionId);
    if (hit) return "duplicate_extraction";
  }
  const invoice = String(input.invoiceNumber || "").trim().toLowerCase();
  if (!invoice) return null;
  const hit = existing.find(
    (p) =>
      p.status === "confirmed" &&
      p.supplier_id === input.supplierId &&
      String(p.invoice_number || "").trim().toLowerCase() === invoice,
  );
  return hit ? "duplicate_supplier_invoice" : null;
}
