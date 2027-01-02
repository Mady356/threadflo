import { after, NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { captureActor } from "@/lib/server/smart-capture";
import { captureBody } from "@/lib/server/capture-http";
import { act, readState } from "@/lib/whatsapp/server";
import { assertWhatsapp } from "@/lib/whatsapp/release";
import { readChats, readerOn } from "@/lib/whatsapp/read";
import type { Action } from "@/lib/whatsapp/model";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failed = (e: unknown) => NextResponse.json({ error: e instanceof AuthError ? e.message : "That did not work. Nothing was changed. Try again." }, { status: e instanceof AuthError ? e.status : 500, headers });

/** This person's own WhatsApp, and the shop's counts. Never another person's chats. */
export async function GET(request: Request) {
  try { const actor = await captureActor(request); assertWhatsapp(actor.businessId);
    // Anything a passing stumble left unread is tried again when somebody looks.
    if (readerOn()) after(() => readChats().catch((e) => console.error("[whatsapp] reader", (e as Error)?.message)));
    return NextResponse.json(await readState(actor), { headers });
  } catch (e) { return failed(e); }
}
export async function POST(request: Request) {
  try {
    const actor = await captureActor(request); assertWhatsapp(actor.businessId);
    const body = await captureBody(request) as Action | null;
    if (!body || typeof body !== "object" || typeof body.do !== "string") throw new AuthError("That is not possible here.", 400);
    return NextResponse.json(await act(actor, body), { headers });
  } catch (e) { return failed(e); }
}
