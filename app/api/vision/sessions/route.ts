import {NextResponse} from "next/server";
import {captureBody, captureError} from "@/lib/server/capture-http";
import {captureActor, openSession} from "@/lib/server/vision-capture-session";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const actor = await captureActor(request);
    const body = await captureBody(request);
    return NextResponse.json(await openSession(actor, body), {headers: {"Cache-Control": "no-store"}});
  } catch (error) {
    return captureError(error);
  }
}
