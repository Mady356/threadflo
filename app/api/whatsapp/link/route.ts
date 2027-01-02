import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { fromLinker, linker } from "@/lib/whatsapp/intake";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };

/** For the program that holds the WhatsApp links only (whatsapp-link/). No person signs in here. */
export async function POST(request: Request) {
  if (!fromLinker(request.headers.get("authorization"))) return NextResponse.json({ error: "Not found" }, { status: 404, headers });
  try {
    const text = await request.text(); if (text.length > 4_300_000) throw new AuthError("Too large", 413);
    return NextResponse.json(await linker(JSON.parse(text)), { headers });
  } catch (e) {
    const status = e instanceof AuthError ? e.status : e instanceof SyntaxError ? 400 : 500;
    if (status >= 500) console.error("[whatsapp] link", (e as Error)?.name); // never what was sent
    return NextResponse.json({ error: "Not done" }, { status, headers });
  }
}
