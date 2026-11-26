import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
import { listMotifGallery, publishMotifSnapshot, retrieveMotifSnapshot, reviewMotif, revokeMotifReference, saveMotifReference } from "@/lib/server/motif-gallery";
import { captureActor } from "@/lib/server/vision-capture-session";
import { motifGalleryEnabled } from "@/lib/vision/motif-gallery";

export const runtime = "nodejs";

function enabled() {
  if (!motifGalleryEnabled()) throw new AuthError("Motif reference review is not enabled.", 404);
}

export async function GET(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const entity = new URL(request.url).searchParams.get("entity") || "";
    return NextResponse.json(await listMotifGallery(actor, entity), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

export async function POST(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const body = await captureBody(request);
    const saved = body.action === "review" ? await reviewMotif(actor, body)
      : body.action === "snapshot" ? await publishMotifSnapshot(actor, body.entityId)
      : body.action === "retrieve" ? await retrieveMotifSnapshot(actor, body)
      : body.action === "revoke" ? await revokeMotifReference(actor, body)
      : await saveMotifReference(actor, body);
    return NextResponse.json({ saved }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}
