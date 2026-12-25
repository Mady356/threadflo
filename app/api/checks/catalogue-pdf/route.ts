import { NextResponse } from "next/server";
import { chosenDesigns } from "@/lib/app-checks/catalogue";
import { CATALOGUE_LIMIT } from "@/lib/app-checks/catalogue-limit";
import { checksReleased } from "@/lib/app-checks/release";
import { AuthError } from "@/lib/server/auth";
import { captureBody } from "@/lib/server/capture-http";
import { cataloguePdf } from "@/lib/server/checks/catalogue";
import { passportActor } from "@/lib/server/passport-database";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Makes the PDF and hands it back. POST only carries the chosen designs: nothing is stored or sent. */
export async function POST(request: Request) {
  try {
    const body = await captureBody(request);
    const entity = String(body?.entity || "");
    if (!checksReleased(entity)) throw new AuthError("Not found.", 404);
    const actor = await passportActor(request);
    const ids = chosenDesigns(body.designs);
    if (!ids) throw new AuthError(`Choose between 1 and ${CATALOGUE_LIMIT} designs.`, 400);
    const { bytes, name } = await cataloguePdf(actor, entity, ids, new URL(request.url).origin);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`,
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AuthError ? error.message : "The catalogue could not be made. Try again." },
      { status: error instanceof AuthError ? error.status : 500, headers: { "Cache-Control": "no-store" } });
  }
}
