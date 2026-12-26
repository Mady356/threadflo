import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { shopWords, type SavedColour } from "@/lib/threadflo/shop-colours";

/** The colour words on this shop's newest items and pieces, or null when there are too few to go by or they cannot be read: a photo never waits for them. */
export async function shopColours(businessGroupId: string): Promise<string[] | null> {
  try {
    const db = createSupabaseAdminClient(), branches = await db.from("company_entities").select("id").eq("business_group_id", businessGroupId).limit(200);
    if (branches.error) throw Error(branches.error.message);
    const newest = { ascending: false }, most = 1000, [pieces, items] = await Promise.all([
      db.from("inventory_units").select("item:product_id,colour:metadata->>pieceColour").in("company_entity_id", branches.data.map((branch) => branch.id)).not("metadata->>pieceColour", "is", null).order("created_at", newest).limit(most),
      db.from("products").select("item:id,colour:metadata->>colour").eq("business_group_id", businessGroupId).neq("status", "archived").not("metadata->>colour", "is", null).order("created_at", newest).limit(most),
    ]);
    const failed = pieces.error ?? items.error; if (failed) throw Error(failed.message);
    return shopWords([...(pieces.data ?? []), ...(items.data ?? [])] as SavedColour[]);
  } catch (error) { console.warn("This shop's colour words could not be read, so the app's own are used:", error instanceof Error ? error.message : "failed"); return null; }
}
