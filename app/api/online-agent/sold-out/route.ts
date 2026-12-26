import { NextResponse } from "next/server";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";
import { factNote, factRows, madeHere } from "@/lib/online-agent/asks";
import { factsFor, giveUp, itemAsked, markMessaged, planFor, setSoldOut, soldOutState } from "@/lib/online-agent/asks-server";
import { agentOn } from "@/lib/online-agent/release";
import { NotRight } from "@/lib/online-agent/rules";
import { Refused } from "@/lib/online-agent/server";
import { boundedBody } from "@/lib/server/vision-storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failed = (e: unknown) => (e instanceof Refused || e instanceof NotRight ? NextResponse.json({ error: e.message }, { status: e instanceof Refused ? e.status : 400, headers }) : jsonError(e));
async function who() { const { businessId } = await owner(); if (!agentOn(businessId)) throw new Refused("This is not available yet.", 404, "off"); return businessId; }

/** What shoppers asked for that was sold out, for the shop's owner and admins only: the numbers they left are in here. */
export async function GET(request: Request) {
  try {
    const business = await who(), ask = new URL(request.url).searchParams, item = ask.get("item"), variant = ask.get("facts");
    if (item !== null) return NextResponse.json({ result: await itemAsked(business, item) }, { headers });
    if (variant !== null) { const facts = await factsFor(business, variant); return NextResponse.json({ rows: factRows(facts), note: factNote(facts), make: madeHere(facts), entity: facts?.entity ?? null, shop: facts?.shop ?? null }, { headers }); }
    return NextResponse.json(await soldOutState(business), { headers });
  } catch (e) { return failed(e); }
}
export async function POST(request: Request) {
  try {
    const business = await who(), body = await (await boundedBody(request, 2048)).json().catch(() => null) as Record<string, unknown> | null;
    if (body?.do === "plan") return NextResponse.json({ plan: await planFor(business, body) }, { headers });
    if (body?.do === "messaged") { await markMessaged(business, body.id); return NextResponse.json({ ok: true }, { headers }); }
    if (body?.do === "live") await setSoldOut(business, body.on === true);
    else if (body?.do === "stop") await giveUp(business, body.variant, body.on === true, body.whole === true);
    else throw new Refused("That is not possible here.", 400, "bad");
    return NextResponse.json(await soldOutState(business), { headers });
  } catch (e) { return failed(e); }
}
