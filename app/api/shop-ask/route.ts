import { NextResponse } from "next/server";
import { SHOP_DOMAIN } from "@/lib/integrations/providers/shopify";
import { VARIANT } from "@/lib/online-agent/asks";
import { askFor, stillKept, takeBack, tapped } from "@/lib/online-agent/asks-server";
import { hostOf, NotRight } from "@/lib/online-agent/rules";
import { Refused, visitorOf } from "@/lib/online-agent/server";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";

/**
 * Sold out pieces, the public door. The small script on a shop's own Shopify pages calls it (extensions/online-agent, sold-out.js).
 * No session, no cookie. The database checks where the request came from, the shop's switch and every limit before it writes.
 */
export const dynamic = "force-dynamic";
const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
const text = (value: unknown, shape: RegExp) => (typeof value === "string" && value.length < 80 && shape.test(value) ? value : null), KEY = /^[\w-]{32}$/;

export async function POST(request: Request) {
  try {
    const body = await (await boundedBody(request, 1024)).json().catch(() => null) as Record<string, unknown> | null;
    if (body?.back === true) { const key = text(body.key, KEY); if (key) await takeBack(key); return NextResponse.json({ ok: true }, { headers }); }
    if (body?.still === true) { const key = text(body.key, KEY); return NextResponse.json({ ok: true, kept: key ? await stillKept(key) : false }, { headers }); }
    const shop = text(body?.shop, SHOP_DOMAIN), variant = text(body?.variant, VARIANT); if (!body || !shop || !variant) throw new Refused("That could not be read.", 400, "bad");
    const here = { shop, variant, host: hostOf(request.headers.get("origin")), ip: visitorOf(request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")) };
    if (body.tap === true || body.open === true) { await tapped(here, body.tap !== true); return NextResponse.json({ ok: true }, { headers }); }
    return NextResponse.json(await askFor({ ...here, phone: body.phone }), { headers });
  } catch (e) {
    const refused = e instanceof Refused ? e : e instanceof NotRight ? new Refused(e.message, 400, "number") : e instanceof VisionError ? new Refused("That could not be read.", e.status, "bad") : null;
    if (!refused) console.error("shop-ask:", (e as Error).message);
    return NextResponse.json({ error: refused?.message ?? "That did not work. Try again.", code: refused?.code ?? "down" }, { status: refused?.status ?? 500, headers });
  }
}
