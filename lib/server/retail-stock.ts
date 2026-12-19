import { AuthError } from "./auth";
import { allowedEntities, UUID } from "./sales-workspace";
import { salesDatabase } from "./sales-database";
import type { OperationalActor } from "./operational/authz";
import type { RetailPiece } from "@/lib/threadflo/retail-workflow";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";
import { readStockIdentity } from "@/lib/inventory/stock-identity";
import { actualVariantFacts } from "@/lib/threadflo/catalogue-filters";
import { knownSellingPrice, receiptSellingPrice } from "@/lib/threadflo/sales-pricing";
export async function retailStock(
  actor: OperationalActor,
  input: {
    entity: string;
    location: string;
    product?: string;
    barcode?: string;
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
  if (!input.product && !input.barcode)
    throw new AuthError("Choose an item or scan its barcode.", 400);
  if (input.product && !UUID.test(input.product))
    throw new AuthError("Invalid item.", 400);
  const fetched = await db.rpc("retail_stock_rows_v2", {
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
        .select("*")
        .eq("business_group_id", actor.businessGroupId)
        .in("id", ids)
    : { data: [], error: null };
  if (products.error)
    throw new AuthError("Could not verify item ownership.", 503);
  const owned = new Set((products.data || []).map((r) => r.id));
  // A colourway without its own price sells at its design's configured price.
  const designIds = [
    ...new Set((products.data || []).map((p) => p.parent_product_id).filter(Boolean)),
  ];
  const designs = designIds.length
    ? await db
        .from("products")
        .select("*")
        .eq("business_group_id", actor.businessGroupId)
        .in("id", designIds)
    : { data: [], error: null };
  if (designs.error) throw new AuthError("Could not verify item ownership.", 503);
  const masterIds = [
    ...new Set(
      [...(products.data || []), ...(designs.data || [])]
        .map((p) => p.item_master_id)
        .filter(Boolean),
    ),
  ];
  const masters = masterIds.length
    ? await db
        .from("item_masters")
        .select("*")
        .eq("business_group_id", actor.businessGroupId)
        .in("id", masterIds)
    : { data: [], error: null };
  if (masters.error)
    throw new AuthError("Could not verify variant details.", 503);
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
      const product = products.data?.find((p) => p.id === r.product_id),
        master = masters.data?.find((m) => m.id === product?.item_master_id),
        design = designs.data?.find((d) => d.id === product?.parent_product_id),
        facts = actualVariantFacts(product || {}, master);
      return {
        id: r.id,
        productId: r.product_id,
        barcode: r.barcode,
        quantity: Number(r.quantity),
        colour: String(
          r.metadata?.pieceColour ||
            (identity.kind === "legacy_serial" ? "" : facts.colour),
        ),
        size: String(r.metadata?.pieceSize || r.metadata?.size || facts.size),
        revision: Number(r.metadata?.pieceRevision || 0),
        unit: String(
          r.metadata?.unit ||
            master?.default_unit ||
            product?.metadata?.unit ||
            "pcs",
        ),
        serialized: identity.kind === "legacy_serial",
        identity,
        retailPreset: receiptSellingPrice(
          r,
          product || {},
          master,
          design,
          masters.data?.find((m) => m.id === design?.item_master_id),
        ),
        wholesalePreset: knownSellingPrice(
          master?.wholesale_rate ?? product?.wholesale_rate,
        ),
      };
    }) as (RetailPiece & { productId: string })[];
  return { pieces, hasMore: Boolean(fetched.data?.hasMore) };
}
