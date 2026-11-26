import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { captureActor } from "@/lib/server/vision-capture-session";
import { listRegions, removeRegion, saveRegion } from "@/lib/server/vision-regions";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await captureActor(request);
    const { id } = await context.params;
    return NextResponse.json({ regions: await listRegions(actor, id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await captureActor(request);
    const { id } = await context.params;
    const body = await captureBody(request);
    const region = body.action === "remove"
      ? await removeRegion(actor, id, body.regionId, body.revision)
      : await saveRegion(actor, id, body);
    return NextResponse.json({ region }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}
