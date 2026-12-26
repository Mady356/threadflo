import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { captureActor } from "@/lib/server/smart-capture";
import { captureBody } from "@/lib/server/capture-http";
import { finishRecord } from "@/lib/whatsapp/finish";
import { assertWhatsapp } from "@/lib/whatsapp/release";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/** Starts a purchase, order or job from a record this person approved. It is theirs to check and save. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await captureActor(request); assertWhatsapp(actor.businessId);
    const body = await captureBody(request) as { entity?: unknown } | null;
    return NextResponse.json(await finishRecord(actor, (await params).id, String(body?.entity ?? "")), { headers });
  } catch (e) { return NextResponse.json({ error: e instanceof AuthError ? e.message : "This could not be opened. Nothing was made. Try again." }, { status: e instanceof AuthError ? e.status : 500, headers }); }
}
