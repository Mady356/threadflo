import { NextResponse } from "next/server";
import { barcodeItemsOn } from "@/lib/item-barcode";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { lookUpBarcode } from "@/lib/server/item-barcode";
import { passportActor } from "@/lib/server/passport-database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A scanned product barcode: already an item, or a new one. Reads only. */
export async function GET(request: Request) {
  try {
    if (!barcodeItemsOn()) throw new AuthError("Not found.", 404);
    const actor = await passportActor(request), asked = new URL(request.url).searchParams;
    return NextResponse.json(await lookUpBarcode(actor, asked.get("entity") || "", (asked.get("code") || "").slice(0, 100)), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return authErrorResponse(error); }
}
