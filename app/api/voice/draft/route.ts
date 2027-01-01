import { NextResponse } from "next/server";
import { openaiAsk, WordsDown } from "@/lib/instagram/words";
import { visionModel } from "@/lib/server/ai-model";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { assertOperationRole, requireOperationalActor } from "@/lib/server/operational/authz";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";
import { voiceOn } from "@/lib/voice/release";
import { MAX_WORDS, purchaseReading, summary, understand, VOICE_FORMS, type VoiceForm } from "@/lib/voice/understand";

/**
 * Voice entry (docs/voice-entry.md). Takes the words a person spoke and answers with the fields of a draft. It writes
 * nothing: no record, no stock, no supplier. The app opens the draft and the person checks it. Off unless THREADFLO_VOICE=on.
 */
export const dynamic = "force-dynamic";
const OPERATION = { pe: "purchase_inward", ji: "job_issue", si: "sale" } as const;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** The shop's own day, so "today" means the day in India whatever the server's clock zone is. */
const todayInIndia = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) throw new AuthError("Request not allowed", 403);
    if (!voiceOn()) throw new AuthError("Voice entry is not switched on.", 404);
    const actor = await requireOperationalActor({ write: true });
    const body = await (await boundedBody(request, 16_384)).json().catch(() => null) as { form?: unknown; words?: unknown; draft?: unknown } | null;
    const form = VOICE_FORMS.find((f) => f === body?.form) as VoiceForm | undefined, words = typeof body?.words === "string" ? body.words.trim() : "";
    if (!form || !words || words.length > MAX_WORDS || typeof body?.draft !== "string" || !ID.test(body.draft)) throw new AuthError("Say or type what to record, then try again.", 400);
    assertOperationRole(actor.role, OPERATION[form]);
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) throw new AuthError("Voice entry is not set up yet. Enter this by hand.", 503);
    const heard = await understand(openaiAsk({ key, model: visionModel() }), { form, words, today: todayInIndia() });
    if (!heard.items.length && !heard.party_name) throw new AuthError("Nothing to record was heard. Say the supplier and the items, or enter it by hand.", 422);
    return NextResponse.json({ form, heard, summary: summary(heard), reading: form === "pe" ? purchaseReading(heard, words, body.draft) : null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof AuthError) return authErrorResponse(e);
    if (e instanceof VisionError) return NextResponse.json({ error: "That was too long. Say it in parts." }, { status: e.status });
    if (!(e instanceof WordsDown)) console.error("voice-draft:", (e as Error).message);
    return NextResponse.json({ error: "Could not make a draft from that just now. Try again, or enter it by hand." }, { status: 503 });
  }
}
