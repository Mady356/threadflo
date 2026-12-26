import { NextResponse } from "next/server";
import type { ExampleAsk, WordsAsk } from "@/lib/instagram/style";
import { AuthError } from "@/lib/server/auth";
import { access, failed, headers } from "@/lib/server/instagram-http";
import { showExample, styleWorld, writeWords } from "@/lib/server/instagram-style";
import { boundedBody } from "@/lib/server/vision-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;
/** Words for a post, or one example of the owner's style. Nothing is saved here: the person picks, changes and keeps. */
export async function POST(request: Request) {
  try {
    const actor = await access(request), c = (await (await boundedBody(request, 3_000_000)).json().catch(() => null)) as WordsAsk | ExampleAsk | null, w = styleWorld(actor);
    if (c?.do === "words") return NextResponse.json(await writeWords(w, actor.businessId, c), { headers });
    if (c?.do === "example") return NextResponse.json(await showExample(w, actor.businessId, c), { headers });
    throw new AuthError("That is not possible here.", 400);
  } catch (e) { return failed(e); }
}
