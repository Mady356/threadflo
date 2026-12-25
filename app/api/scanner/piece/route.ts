import { NextResponse } from "next/server";
import { shortPieceCode } from "@/lib/scanner/piece-code";
import { AuthError } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
/** Which piece a short label code stands for, in this business only. What may be done with it is checked where it is used. */
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor(), code = shortPieceCode(new URL(request.url).searchParams.get("code") || "");
    if (!code) throw new AuthError("Invalid piece code.", 400);
    const db = createSupabaseAdminClient();
    const { data: found, error } = await db.from("piece_codes").select("barcode").eq("code", code).maybeSingle();
    if (error) throw error;
    const entities = found ? await db.from("company_entities").select("id").eq("business_group_id", actor.businessGroupId) : null;
    if (entities?.error) throw entities.error;
    const ids = (entities?.data ?? []).map((e) => e.id);
    const piece = ids.length ? await db.from("inventory_units").select("id").eq("barcode", found!.barcode).in("company_entity_id", ids).limit(1) : null;
    if (piece?.error) throw piece.error;
    if (!piece?.data?.length) return NextResponse.json({ error: "Code not found." }, { status: 404, headers });
    return NextResponse.json({ barcode: found!.barcode }, { headers });
  } catch (error) {
    if (error instanceof AuthError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
    return NextResponse.json({ error: "Could not check the code. Try again." }, { status: 503, headers });
  }
}
