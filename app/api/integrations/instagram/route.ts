import { after, NextResponse } from "next/server";
import type { InstagramChange } from "@/lib/instagram/model";
import { AuthError } from "@/lib/server/auth";
import { captureBody } from "@/lib/server/capture-http";
import { advance, changeInstagram, readInstagram, readThread, unfinished, world } from "@/lib/server/instagram";
import { access, failed, headers } from "@/lib/server/instagram-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
/** Making a reel and waiting for Instagram happens after the person has their answer. */
export const maxDuration = 300;

const carryOn = (business: string, ids: string[]) => { if (ids.length) after(async () => { const w = world(); for (const id of ids) await advance(w, business, id).catch((e) => console.error("[instagram] post", e instanceof Error ? e.name : "unknown")); }); };
export async function GET(request: Request) {
  try {
    const { businessId } = await access(request), w = world(), buyer = new URL(request.url).searchParams.get("buyer");
    if (buyer) { if (!/^[0-9a-f-]{36}$/i.test(buyer)) throw new AuthError("This chat is no longer kept.", 404); return NextResponse.json({ thread: await readThread(w, businessId, buyer) }, { headers }); }
    const view = await readInstagram(w, businessId);
    // A post cut short, by a restart or a slow video, is picked up when someone looks.
    if (view.posts.some((p) => p.step === "posting")) carryOn(businessId, await unfinished(w, businessId));
    return NextResponse.json({ view }, { headers });
  } catch (e) { return failed(e); }
}
export async function POST(request: Request) {
  try {
    const who = await access(request), change = (await captureBody(request)) as InstagramChange | null;
    if (!change || typeof change !== "object" || typeof change.do !== "string") throw new AuthError("That is not possible here.", 400);
    for (const id of ["id", "buyer"] as const) { const v = (change as Record<string, unknown>)[id]; if (v !== undefined && !(typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v))) throw new AuthError("That is not possible here.", 400); }
    const w = world(), done = await changeInstagram(w, who, change);
    if (change.do === "post" && done.post) carryOn(who.businessId, [done.post]);
    return NextResponse.json({ ...done, view: await readInstagram(w, who.businessId) }, { headers });
  } catch (e) { return failed(e); }
}
