import { NextResponse } from "next/server";
import { answerCard } from "@/lib/server/connection-agents/shopify-card";
import { boundedBody } from "@/lib/server/vision-storage";

/**
 * Threadflo's card on Shopify's product page asks here (docs/agents/connection-agents-ads-and-card.md). A trial. There is no Threadflo
 * sign-in: answerCard checks Shopify's signed token, and every refusal is the same 404. The card runs on Shopify's own address for
 * extensions, the only one a browser may ask from: https://shopify.dev/docs/api/admin-extensions/2026-10 ("App authentication").
 */
export const dynamic = "force-dynamic";
const headers = { "Access-Control-Allow-Origin": "https://extensions.shopifycdn.com", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, content-type", "Cache-Control": "no-store" };
/** The browser's own question before the card's. It proves nothing and is told nothing. */
export const OPTIONS = () => new NextResponse(null, { status: 204, headers });
export async function POST(request: Request) {
  const body = async () => { try { return await (await boundedBody(request, 1024)).json(); } catch { return null; } };
  try {
    const answer = await answerCard(request.headers.get("authorization"), body);
    return answer ? NextResponse.json(answer, { headers }) : NextResponse.json({ error: "Not found" }, { status: 404, headers });
  } catch { return NextResponse.json({ error: "Not done" }, { status: 503, headers }); }
}
