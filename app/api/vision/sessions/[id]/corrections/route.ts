import {NextResponse} from "next/server";
import {captureBody, captureError} from "@/lib/server/capture-http";
import {captureActor, correctSession} from "@/lib/server/vision-capture-session";

export const runtime = "nodejs";

export async function POST(request: Request, context: {params: Promise<{id: string}>}) {
  try {
    const actor = await captureActor(request);
    const {id} = await context.params;
    const body = await captureBody(request);
    return NextResponse.json(await correctSession(actor, id, body.revision, body.code), {headers: {"Cache-Control": "no-store"}});
  } catch (error) {
    return captureError(error);
  }
}
