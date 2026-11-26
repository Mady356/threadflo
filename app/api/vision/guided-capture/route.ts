import { NextResponse } from "next/server";
import { captureError } from "@/lib/server/capture-http";
import { captureActor } from "@/lib/server/vision-capture-session";
import { exceptionAuthority } from "@/lib/vision/capture-session";
import { guidedCaptureEnabled } from "@/lib/vision/guided-capture";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const actor = await captureActor(request);
    const enabled = guidedCaptureEnabled();
    return NextResponse.json({ enabled, canReview: enabled && exceptionAuthority(actor.role) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return captureError(error);
  }
}
