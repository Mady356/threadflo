import { NextResponse } from "next/server";
import { captureBody, captureError } from "@/lib/server/capture-http";
import { listSpecialistEvidence, runRegionSpecialist } from "@/lib/server/region-specialists";
import { captureActor } from "@/lib/server/vision-capture-session";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await captureActor(request);
    const { id } = await context.params;
    return NextResponse.json({ evidence: await listSpecialistEvidence(actor, id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await captureActor(request);
    const { id } = await context.params;
    const evidence = await runRegionSpecialist(actor, id, await captureBody(request));
    return NextResponse.json({ evidence }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}
