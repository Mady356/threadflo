import {NextResponse} from "next/server";
import {captureBody, captureError} from "@/lib/server/capture-http";
import {attachSessionAsset, captureActor} from "@/lib/server/vision-capture-session";

export const runtime = "nodejs";

export async function POST(request: Request, context: {params: Promise<{id: string}>}) {
  try {
    const actor = await captureActor(request);
    const {id} = await context.params;
    const body = await captureBody(request);
    return NextResponse.json(await attachSessionAsset(actor, id, body.revision, body.assetId, body.view), {headers: {"Cache-Control": "no-store"}});
  } catch (error) {
    return captureError(error);
  }
}
