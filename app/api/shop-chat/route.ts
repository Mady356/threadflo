import { NextResponse } from "next/server";
import { SHOP_DOMAIN } from "@/lib/integrations/providers/shopify";
import { soldOutCard } from "@/lib/online-agent/asks-server";
import { hostOf } from "@/lib/online-agent/rules";
import { agentCard, answerShopper, pieceAdded, Refused, visitorOf } from "@/lib/online-agent/server";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";

/**
 * The online agent's public door, called by the small script on a shop's own Shopify pages (shopify/extensions/online-agent).
 * No session, no cookie. Any page may read the answer, but only the store's own address gets one: the database checks where
 * the request came from, the shop's switch, the chat's key and every limit before the AI is asked anything.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const OPEN = { "Access-Control-Allow-Origin": "*" };
const shopOf = (value: unknown) => (typeof value === "string" && value.length < 80 && SHOP_DOMAIN.test(value) ? value : null);
const code = (value: unknown, shape: RegExp) => (typeof value === "string" && shape.test(value) ? value : undefined);

export async function GET(request: Request) {
  const shop = shopOf(new URL(request.url).searchParams.get("shop")), off = { on: false as const };
  // Two switches on one block: the chat, and asking for a sold out piece. Either can be on without the other.
  const [card, soldOut] = shop ? await Promise.all([agentCard(shop).catch(() => off), soldOutCard(shop).catch(() => null)]) : [off, null];
  return NextResponse.json({ ...card, ...(soldOut ? { soldOut } : {}) }, { headers: { ...OPEN, "Cache-Control": "public, max-age=60, s-maxage=60" } });
}
export async function POST(request: Request) {
  const headers = { ...OPEN, "Cache-Control": "no-store" }, host = hostOf(request.headers.get("origin"));
  try {
    const body = await (await boundedBody(request, 8 * 1024)).json().catch(() => null) as Record<string, unknown> | null, shop = shopOf(body?.shop), chat = code(body?.chat, /^[\w-]{32}$/);
    if (!body || !shop) throw new Refused("That could not be read.", 400, "bad");
    if (body.added === true) { if (chat) await pieceAdded({ chat, host }); return NextResponse.json({ ok: true }, { headers }); }
    if (typeof body.say !== "string") throw new Refused("Type a message first.", 400, "empty");
    const product = code(body.product, /^\d{1,20}$/);
    const told = await answerShopper({
      shop, chat, say: body.say, host, product: product ? `gid://shopify/Product/${product}` : null, ip: visitorOf(request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")),
      place: { country: code(body.country, /^[A-Z]{2}$/), currency: code(body.currency, /^[A-Z]{3}$/), language: code(body.language, /^[a-z]{2}(-[A-Za-z]{2,4})?$/) },
    });
    return NextResponse.json(told, { headers });
  } catch (e) {
    const refused = e instanceof Refused ? e : e instanceof VisionError ? new Refused("That message is too long.", e.status, "long") : null;
    if (!refused) console.error("shop-chat:", (e as Error).message);
    return NextResponse.json({ error: refused?.message ?? "I could not answer just now. Try again.", code: refused?.code ?? "down" }, { status: refused?.status ?? 500, headers });
  }
}
