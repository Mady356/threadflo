import {NextResponse} from "next/server";
import {captureError} from "@/lib/server/capture-http";
import {captureActor, sessionStatus} from "@/lib/server/vision-capture-session";

export const runtime = "nodejs";

export async function GET(request: Request, context: {params: Promise<{id: string}>}) {
  try {
    const actor = await captureActor(request);
    const {id} = await context.params;
    return NextResponse.json(await sessionStatus(actor, id), {headers: {"Cache-Control": "no-store"}});
  } catch (error) {
    return captureError(error);
  }
}
