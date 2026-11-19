import { AuthError } from "./auth";
import { allowedEntities, UUID } from "./sales-workspace";
import { salesDatabase } from "./sales-database";
import type { OperationalActor } from "./operational/authz";
import type { RetailPiece } from "@/lib/threadflo/retail-workflow";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";
import { readStockIdentity } from "@/lib/inventory/stock-identity";
export async function retailStock(
  actor: OperationalActor,
  input: {
    entity: string;
    location: string;
    product?: string;
    barcode?: string;
    stock?: string;
  },
) {
  const db = salesDatabase();
  if (
    !UUID.test(input.entity) ||
    !UUID.test(input.location) ||
    !(await allowedEntities(actor)).includes(input.entity)
  )
    throw new AuthError("Selling location is not authorised.", 403);
  const location = await db
    .from("inventory_locations")
    .select("id")
    .eq("id", input.location)
    .eq("company_entity_id", input.entity)
    .maybeSingle();
  if (location.error || !location.data)
    throw new AuthError("Selling location unavailable.", 403);
  if (!input.product && !input.barcode && !input.stock)
    throw new AuthError("Choose an item or scan its barcode.", 400);
  if (input.product && !UUID.test(input.product))
    throw new AuthError("Invalid item.", 400);
  if (input.stock && !UUID.test(input.stock))
    throw new AuthError("Invalid stock identity.", 400);
  // A retained order match must reload its exact lot, not the first page of a
  // product's pieces. The same store/location, ownership and saleability checks
  // below apply to this read; no reservation or movement is performed.
  let fetched;
  if (input.stock) {
    let query = db
      .from("inventory_units")
      .select("*")
      .eq("id", input.stock)
      .eq("company_entity_id", input.entity)
      .eq("location_id", input.location);
    if (input.product) query = query.eq("product_id", input.product);
    if (input.barcode)
      query = query.eq("barcode", input.barcode.trim().slice(0, 120));
    const exact = await query;
    fetched = {
      data: { rows: exact.data || [], hasMore: false },
      error: exact.error,
    };
  } else
    fetched = await db.rpc("retail_stock_rows", {
      p_group: actor.businessGroupId,
      p_entity: input.entity,
      p_location: input.location,
      p_product: input.product || null,
      p_barcode: input.barcode?.trim().slice(0, 120) || null,
    });
  if (fetched.error)
    throw new AuthError(
      "Could not check pieces. Apply the retail database update or retry.",
      503,
    );
  const result = { data: (fetched.data?.rows || []) as Record<string, any>[] };
  const ids = Array.from(new Set((result.data || []).map((r) => r.product_id)));
  const products = ids.length
    ? await db
        .from("products")
        .select("id")
        .eq("business_group_id", actor.businessGroupId)
        .in("id", ids)
    : { data: [], error: null };
  if (products.error)
    throw new AuthError("Could not verify item ownership.", 503);
  const owned = new Set((products.data || []).map((r) => r.id));
  const pieces = (result.data || [])
    .filter((r) => owned.has(r.product_id) && saleableUnit(r))
    .slice(0, 100)
    .map((r) => {
      const identity = readStockIdentity({
        id: r.id,
        barcode: r.barcode,
        variant_id: r.variant_id,
        metadata: r.metadata,
      });
      return {
        id: r.id,
        productId: r.product_id,
        barcode: r.barcode,
        quantity: Number(r.quantity),
        colour: String(r.metadata?.pieceColour || ""),
        revision: Number(r.metadata?.pieceRevision || 0),
        unit: String(r.metadata?.unit || "pcs"),
        serialized: identity.kind === "legacy_serial",
        identity,
      };
    }) as (RetailPiece & { productId: string })[];
  return { pieces, hasMore: Boolean(fetched.data?.hasMore) };
}
