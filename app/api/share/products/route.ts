import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { authorizeShare, shareActor } from "@/lib/server/share/access";
import { passportDatabase, passportLocalDB } from "@/lib/server/passport-database";
import { passportAccess } from "@/lib/server/shared-passport";
import { legacyProductMedia } from "@/lib/server/product-media";
import { captureMedia } from "@/lib/passport/media";
import { validateProfile } from "@/lib/smart-capture/validation";
import { catalogueContext } from "@/lib/server/item-master-catalogue";
import { canShareSellingPrice, canShareWholesalePrice } from "@/lib/share/policy";
import { PRODUCT_SHARE_LIMIT, type ProductShareRow } from "@/lib/share/product-photos";
import { captureBody } from "@/lib/server/capture-http";
import { UUID } from "@/lib/server/sales-workspace";

const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const actor = await shareActor(request);
    if (!actor.operational) throw new AuthError("Sign in to prepare private product photos.", 401);
    const operational = actor.operational;
    const body = await captureBody(request);
    const ids: unknown = body.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > PRODUCT_SHARE_LIMIT ||
        !ids.every(id => typeof id === "string" && UUID.test(id)) || new Set(ids).size !== ids.length)
      throw new AuthError(`Choose between 1 and ${PRODUCT_SHARE_LIMIT} products per share.`, 400);

    const db = passportDatabase();
    const products: ProductShareRow[] = [];
    // Limit concurrent profile/storage queries for larger selections.
    for (let index = 0; index < ids.length; index += 3) {
      const batch = await Promise.all(ids.slice(index, index + 3).map(async id => {
        await authorizeShare(actor, "product", id, "photos");
        const { product } = await passportAccess(operational, id);
        const [p, grants, profiles] = await Promise.all([
          db.from("products").select("*").eq("id", id)
            .eq("business_group_id", actor.businessGroupId).maybeSingle(),
          db.from("entity_access").select("permissions").eq("user_id", actor.userId)
            .eq("company_entity_id", product.current_entity_id),
          db.from("clothing_profiles").select("document").eq("business_id", operational.businessId)
            .eq("target_type", "product").eq("target_id", id).eq("entity_id", product.current_entity_id).order("id").limit(12),
        ]);
        if (p.error || grants.error || profiles.error) throw new AuthError("Could not verify product share permissions.", 503);
        if (!p.data || p.data.status === "archived") throw new AuthError("An item is unavailable for sharing.", 404);
        const denied = (keys: string[]) => grants.data?.some(g => keys.some(key => g.permissions?.[key] === false));
        if (denied(["share_product"])) throw new AuthError("Branch access does not allow product sharing.", 403);
        const canPrice = canShareSellingPrice(operational.role) && !denied(["browse_sale_products", "sales_entry"]);
        const pricing = canPrice ? await catalogueContext(operational, id) : null;
        const canWholesale = canPrice && canShareWholesalePrice(operational.role) && !denied(["share_wholesale_price"]);
        let wholesale = canWholesale ? pricing?.wholesale?.amount ?? null : null;
        if (canWholesale && p.data.item_master_id) {
          const master = await db.from("item_masters").select("wholesale_rate").eq("id", p.data.item_master_id)
            .eq("business_group_id", actor.businessGroupId).maybeSingle();
          if (master.error) throw new AuthError("Could not verify Item Master wholesale pricing.", 503);
          if (master.data?.wholesale_rate != null) wholesale = Number(master.data.wholesale_rate);
        }
        const code = p.data.business_product_code || p.data.metadata?.business_product_code;
        const captured = (profiles.data || []).flatMap(row => captureMedia(id, validateProfile(row.document)));
        const gallery = captured.length || passportLocalDB() ? captured : await legacyProductMedia(operational, id);
        const photos = Array.from(new Map(gallery.map(photo => [photo.id, photo])).values())
          .sort((a, b) => Number(b.main) - Number(a.main)).slice(0, 12);
        return {
          id, name: product.title,
          code: typeof code === "string" && code.trim() && !UUID.test(code.trim()) ? code.trim() : null,
          photos,
          retail: pricing?.price.amount ?? null,
          wholesale,
          canQuote: canPrice,
        };
      }));
      products.push(...batch);
    }
    return NextResponse.json({ products }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AuthError ? error.message : "Could not prepare the selected products." },
      { status: error instanceof AuthError ? error.status : 500, headers });
  }
}
