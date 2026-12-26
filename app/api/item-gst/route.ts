import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { boundedBody } from "@/lib/server/vision-storage";
import { confirmGst, gstItems, gstOverview, readGroupKey } from "@/lib/server/item-gst";
import { salesActor } from "@/lib/server/sales-workspace";
import { gstSetupOn } from "@/lib/tax/item-gst-switch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/** All groups of a branch, or the items of the one named in `group`. */
export async function GET(request: Request) {
  try {
    if (!gstSetupOn()) throw new AuthError("Not found.", 404);
    const actor = await salesActor(), asked = new URL(request.url).searchParams, entity = asked.get("entity") || "", group = asked.get("group");
    if (!group) return NextResponse.json(await gstOverview(actor, entity), { headers });
    let key: unknown = null;
    try { key = JSON.parse(group); } catch { /* refused just below */ }
    return NextResponse.json(await gstItems(actor, entity, readGroupKey(key)), { headers });
  } catch (error) { return authErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    if (!gstSetupOn()) throw new AuthError("Not found.", 404);
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const actor = await salesActor(true), body = await (await boundedBody(request, 128 * 1024)).json().catch(() => null);
    if (!body || typeof body !== "object") throw new AuthError("Check what you typed and try again.", 400);
    return NextResponse.json(await confirmGst(actor, body), { headers });
  } catch (error) { return authErrorResponse(error); }
}
