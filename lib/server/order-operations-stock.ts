import type { AllocationReview, Stock } from "@/lib/intelligence/order-operations/profile";
import type { OperationalActor } from "./operational/authz";
import { db, checked } from "./intelligence-workspace";
import { readStockOrderReview, stockSelection } from "./product-stock";

export type OrderStockLine = { id: string; productId?: string; variantId?: string; code?: string; unit: string };
export type HeldStock = { id: string; line_id: string; stock_id: string; quantity: number | string; invoiced_quantity: number | string };
type Lot = { id: string; product_id: string; location_id: string; sku: string | null };
type Product = { id: string; sku: string | null };

export async function readOrderStock(actor: OperationalActor, entity: string, order: string,
  lines: OrderStockLine[], held: HeldStock[]) {
  const unavailable = { stock: [] as Stock[], reviews: [] as AllocationReview[] };
  if (!lines.some(line => line.productId)) return unavailable;
  const products = [...new Set(lines.flatMap(line => line.productId ? [line.productId] : []))];
  const stockIds = [...new Set(held.map(row => row.stock_id))];
  try {
    const [allowedLocations, catalogue, lots] = await Promise.all([
      db().from("inventory_locations").select("id").eq("company_entity_id", entity)
        .eq("business_group_id", actor.businessGroupId).limit(2).then(checked) as Promise<{id:string}[]>,
      db().from("products").select("id,sku").eq("current_entity_id", entity)
        .eq("business_group_id", actor.businessGroupId).in("id", products).then(checked) as Promise<Product[]>,
      stockIds.length ? db().from("inventory_units").select("id,product_id,location_id,sku")
        .eq("company_entity_id", entity).in("id", stockIds).then(checked) as Promise<Lot[]> : Promise.resolve([]),
    ]);
    const lotsById = new Map(lots.map(lot => [lot.id, lot]));
    const productsById = new Map(catalogue.map(product => [product.id, product]));
    const reads = new Map<string, ReturnType<typeof readStockOrderReview>>();
    const stock = new Map<string, Stock>();
    const reviews: AllocationReview[] = [];
    for (const line of lines) {
      const product = line.productId && productsById.get(line.productId);
      if (!product) continue;
      const reservations = held.filter(row => row.line_id === line.id);
      const allocated = reservations.flatMap(row => {
        const lot = lotsById.get(row.stock_id);
        return lot?.product_id === product.id ? [lot] : [];
      });
      // Held lots take precedence over branch defaults. A missing lot or more
      // than one location or SKU leaves this line without a verified scope.
      const locations = new Set(reservations.length ? allocated.map(lot => lot.location_id) : allowedLocations.map(row => row.id));
      const skus = new Set(allocated.map(row => row.sku));
      if (allocated.length !== reservations.length || locations.size !== 1 || skus.size > 1) continue;
      const location = [...locations][0];
      const variant = reservations.length ? [...skus][0] : line.variantId || (line.code === product.sku ? product.sku : null);
      if (line.variantId && variant !== line.variantId) continue;
      const subject = variant ? `${product.id}|${variant}` : product.id;
      const key = JSON.stringify([location, subject, line.unit]);
      try {
        const selection = stockSelection({ entity, location, subject, unit: line.unit });
        let request = reads.get(key);
        if (!request) {
          request = readStockOrderReview(actor, selection);
          reads.set(key, request);
        }
        const reply = await request;
        if (reply.contract !== "product-stock-order-review-v2" || reply.scope.entity !== entity || reply.scope.location !== location ||
          reply.scope.subject !== subject || reply.scope.unit !== line.unit || !Number.isFinite(Date.parse(reply.asOf))) continue;

        const evidence = { source: "Product & Stock order review", account: actor.businessId, retrievedAt: reply.asOf, trust: "verified" as const };
        if (!stock.has(key)) stock.set(key, {
          product: product.id, variant, location, unit: line.unit, conflicts: [], incoming: null,
          metrics: { available: { value: reply.available, unit: line.unit, kind: "observed" } },
          projection: { coverage: reply.projectionCoverage === "verified" ? "verified" : "incomplete", shortageOn: reply.projectedShortageOn, nextArrival: reply.nextArrival },
          evidence: { ...evidence, record: subject, version: JSON.stringify([location, line.unit, reply.available]),
            observedAt: reply.asOf, coverage: reply.available === null ? "unavailable" : "complete" },
        });

        const pairs = new Map(reservations.map(row => [row.id, row]));
        const matches = (row: typeof reply.verifiedAllocationChecks[number]) => {
          const reservation = pairs.get(row.reservationId);
          return row.orderId === order && row.orderLineId === line.id && reservation?.stock_id === row.stockId &&
            row.held === Number(reservation.quantity) - Number(reservation.invoiced_quantity) &&
            Number.isFinite(Date.parse(row.observedAt)) && Number.isFinite(row.lotQuantity);
        };
        const exact = reply.verifiedAllocationChecks.filter(matches);
        const complete = reply.coverage === "exact_native_reservations" && exact.length === pairs.size &&
          new Set(exact.map(row => row.reservationId)).size === pairs.size;
        const known = complete ? exact : reply.verifiedAllocationConflicts.filter(matches);
        reviews.push({ subject: line.id, location, variant, complete, checks: known.map(row => ({
          reservationId: row.reservationId, stockId: row.stockId, reasons: row.reasons, observedAt: row.observedAt,
          evidence: { ...evidence, record: `${row.reservationId}:${row.stockId}`,
            version: JSON.stringify([row.held, row.lotQuantity, row.stockState, row.reasons]),
            observedAt: row.observedAt, coverage: "complete" },
        })) });
      } catch {
        // Scope may have been revoked, or the reader may be unavailable during a rolling migration.
        // An absent review never supplies proof for a previously affected pair.
      }
    }
    return { stock: [...stock.values()], reviews };
  } catch {
    return unavailable;
  }
}
