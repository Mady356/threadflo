import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
import { decideMotifIdentity, readMotifIdentities, suggestMotifIdentities } from "@/lib/server/motif-identities";
import { captureActor } from "@/lib/server/vision-capture-session";
import { motifIdentitiesEnabled } from "@/lib/vision/motif-identities";

export const runtime = "nodejs";

function enabled() {
  if (!motifIdentitiesEnabled()) throw new AuthError("Motif identities are not enabled.", 404);
}

export async function GET(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const query = new URL(request.url).searchParams;
    const entity = query.get("entity") || "";
    const reference = query.get("suggestFor");
    const payload = reference ? await suggestMotifIdentities(actor, entity, reference) : await readMotifIdentities(actor, entity);
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

export async function POST(request: Request) {
  try {
    enabled();
    const actor = await captureActor(request);
    const saved = await decideMotifIdentity(actor, await captureBody(request));
    return NextResponse.json({ saved }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}
