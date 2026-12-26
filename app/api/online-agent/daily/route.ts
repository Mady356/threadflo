import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { cleanAsks, freshAddresses } from "@/lib/online-agent/asks-server";
import { daily } from "@/lib/online-agent/owner";
import { agentShops } from "@/lib/online-agent/release";

/**
 * Vercel calls this once a day on the live app (vercel.json, "crons") with CRON_SECRET. It deletes chats older than 30 days,
 * numbers left for a sold out piece after 60, everything of a shop that has disconnected Shopify, and reads each shop's orders. With
 * the agent off for everyone it only deletes.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET ?? "", sent = Buffer.from(request.headers.get("authorization") ?? ""), right = Buffer.from(`Bearer ${secret}`);
  if (!secret || sent.length !== right.length || !timingSafeEqual(sent, right)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  // Numbers first: reading orders can take minutes, and must not be what keeps somebody's number here a day longer.
  try { const asks = await cleanAsks(); await freshAddresses(agentShops()); const done = await daily(agentShops()); return NextResponse.json({ ...done, asks }, { status: done.cleaned && asks ? 200 : 503 }); } catch { return NextResponse.json({ error: "Not done" }, { status: 503 }); }
}
