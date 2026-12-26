import { NextResponse } from "next/server";
import type { PicksAnswer } from "@/lib/picks/model";
import { AuthError } from "@/lib/server/auth";
import { answerPicks } from "@/lib/server/picks";
import { boundedBody } from "@/lib/server/vision-storage";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
/** A tap on her page. No session: the link is the key, and all it can do is add to a total or say a day. */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    // The page may be read on threadflo.in or app.threadflo.in, so the host is the one asked, not a fixed one.
    const origin = request.headers.get("origin"), host = request.headers.get("host"); if (origin && host && new URL(origin).host !== host) throw new AuthError("Request not allowed.", 403);
    const body = (await (await boundedBody(request, 1024)).json()) as PicksAnswer | null; if (!body || typeof body !== "object") throw new AuthError("That is not possible here.", 400);
    return (await answerPicks((await params).code, body)) ? NextResponse.json({ ok: true }, { headers }) : NextResponse.json({ error: "These picks have closed." }, { status: 410, headers });
  } catch (e) {
    if (!(e instanceof AuthError) && !(e instanceof SyntaxError)) console.warn("Picks answer unavailable", { reason: e instanceof Error ? e.message : "unknown" });
    return NextResponse.json({ error: e instanceof AuthError ? e.message : "Try again." }, { status: e instanceof AuthError ? e.status : e instanceof SyntaxError ? 400 : 503, headers });
  }
}
