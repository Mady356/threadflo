import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { captureActor } from "@/lib/server/smart-capture";
import { mediaUrl } from "@/lib/whatsapp/server";
import { assertWhatsapp } from "@/lib/whatsapp/release";

export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await captureActor(request), { id } = await params; assertWhatsapp(actor.businessId);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AuthError("Not found", 404);
    return NextResponse.redirect(await mediaUrl(actor, id, new URL(request.url).searchParams.get("kind")), { status: 302, headers: { "Cache-Control": "private, no-store" } });
  } catch (e) { return NextResponse.json({ error: "Not found" }, { status: e instanceof AuthError ? e.status : 500 }); }
}
