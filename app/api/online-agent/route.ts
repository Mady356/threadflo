import { NextResponse } from "next/server";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";
import { ownerState, readSales, saveAgent, setLive, tryAgent, tryExample } from "@/lib/online-agent/owner";
import { agentOn } from "@/lib/online-agent/release";
import { NotRight } from "@/lib/online-agent/rules";
import { Refused } from "@/lib/online-agent/server";
import { boundedBody } from "@/lib/server/vision-storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failed = (e: unknown) => (e instanceof Refused || e instanceof NotRight ? NextResponse.json({ error: e.message }, { status: e instanceof Refused ? e.status : 400, headers }) : jsonError(e));
async function who() { const { businessId } = await owner(); if (!agentOn(businessId)) throw new Refused("This is not available yet.", 404, "off"); return businessId; }

/** The shop's online agent, for its owner and admins only. */
export async function GET() { try { return NextResponse.json(await ownerState(await who()), { headers }); } catch (e) { return failed(e); } }
export async function POST(request: Request) {
  try {
    const business = await who(), body = await (await boundedBody(request, 48 * 1024)).json().catch(() => null) as Record<string, unknown> | null;
    if (body?.do === "try") return NextResponse.json(await tryAgent(business, String(body.say ?? ""), typeof body.chat === "string" ? body.chat : undefined), { headers });
    if (body?.do === "example") return NextResponse.json(await tryExample(business, body), { headers });
    if (body?.do === "save") await saveAgent(business, body);
    else if (body?.do === "live") await setLive(business, body.on === true);
    else if (body?.do === "orders") await readSales(business);
    else throw new Refused("That is not possible here.", 400, "bad");
    return NextResponse.json(await ownerState(business), { headers });
  } catch (e) { return failed(e); }
}
