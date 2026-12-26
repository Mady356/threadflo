import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { captureActor, captureScope } from "@/lib/server/smart-capture";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { billInboxOn, billSetup, startLink, unlinkPhone } from "@/lib/communications/bill-inbox";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
/** This person's own phones, and a one-time code to add one. */
export async function GET(request: Request) {
  try { return NextResponse.json(await billSetup(await captureActor(request)), { headers }); } catch (e) { return captureError(e); }
}
export async function POST(request: Request) {
  try {
    const actor = await captureActor(request), body = await captureBody(request) as { entity?: unknown; remove?: unknown };
    if (!billInboxOn()) throw new AuthError("Forwarding bills is not available yet.", 404);
    if (typeof body.remove === "string") {
      if (!(await unlinkPhone(actor, body.remove))) throw new AuthError("That phone could not be removed. Reload and try again.", 409);
      return NextResponse.json(await billSetup(actor), { headers });
    }
    if (typeof body.entity !== "string") throw new AuthError("Choose a shop first.", 400);
    await captureScope(actor, body.entity, "invoice");
    return NextResponse.json(await startLink(actor, body.entity), { headers });
  } catch (e) { return captureError(e); }
}
