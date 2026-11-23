import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
import { captureDB } from "@/lib/server/smart-capture";
import { captureActor } from "@/lib/server/vision-capture-session";
import { motifGalleryEnabled, retrieveReferences, snapshotFrom, type MotifReference, type ReviewEvent } from "@/lib/vision/motif-gallery";

export const runtime = "nodejs";

function enabled() {
  if (!motifGalleryEnabled()) throw new AuthError("Motif reference review is not enabled.", 404);
}

export async function GET(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const { data, error } = await captureDB().rpc("list_motif_gallery", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role });
    if (error) throw new AuthError("The motif gallery could not be read.", 503);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

export async function POST(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const body = await captureBody(request);
    if (body.action === "snapshot") {
      const loaded = await captureDB().rpc("list_motif_gallery", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role });
      if (loaded.error) throw new AuthError("The motif gallery could not be read.", 503);
      const snapshot = snapshotFrom(actor.businessId, (loaded.data.references || []) as MotifReference[], (loaded.data.reviews || []) as ReviewEvent[], new Date().toISOString());
      const { data, error } = await captureDB().rpc("publish_motif_gallery_snapshot", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_checksum: snapshot.checksum });
      if (error) throw new AuthError("The gallery snapshot could not be saved.", 503);
      return NextResponse.json({ snapshot: data }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.action === "retrieve") {
      const loaded = await captureDB().rpc("list_motif_gallery", { p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role });
      if (loaded.error) throw new AuthError("The motif gallery could not be read.", 503);
      const references = (loaded.data.references || []) as MotifReference[];
      const reviews = (loaded.data.reviews || []) as ReviewEvent[];
      const snapshot = snapshotFrom(actor.businessId, references, reviews, new Date(0).toISOString());
      return NextResponse.json(retrieveReferences(body.query, snapshot, references, reviews), { headers: { "Cache-Control": "no-store" } });
    }
    const { data, error } = body.action === "review"
      ? await captureDB().rpc("append_motif_review", { p_id: crypto.randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_reference: body.referenceId, p_kind: body.kind, p_decision: body.decision, p_other: body.otherReferenceId || null, p_group: body.groupId || null })
      : await captureDB().rpc("save_motif_reference", { p_id: crypto.randomUUID(), p_business: actor.businessId, p_actor: actor.userId, p_role: actor.role, p_session: body.sessionId, p_key: body.idempotencyKey, p_reference: body.reference });
    if (error) throw new AuthError("The motif review could not be saved.", 503);
    return NextResponse.json({ saved: data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}
