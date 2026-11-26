import {NextResponse} from "next/server";
import {captureBody, captureError} from "@/lib/server/capture-http";
import {captureActor, exceptSession} from "@/lib/server/vision-capture-session";

export const runtime = "nodejs";

export async function POST(request: Request, context: {params: Promise<{id: string}>}) {
  try {
    const actor = await captureActor(request);
    const {id} = await context.params;
    const body = await captureBody(request);
    return NextResponse.json(await exceptSession(actor, id, body.revision, body.reason), {headers: {"Cache-Control": "no-store"}});
  } catch (error) {
    return captureError(error);
  }
}
