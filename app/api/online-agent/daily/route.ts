import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { daily } from "@/lib/online-agent/owner";
import { agentShops } from "@/lib/online-agent/release";

/**
 * Vercel calls this once a day on the live app (vercel.json, "crons") with CRON_SECRET. It deletes chats older than 30 days,
 * everything of a shop that has disconnected Shopify, and reads each shop's orders. With the agent off for everyone it only deletes.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET ?? "", sent = Buffer.from(request.headers.get("authorization") ?? ""), right = Buffer.from(`Bearer ${secret}`);
  if (!secret || sent.length !== right.length || !timingSafeEqual(sent, right)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  try { const done = await daily(agentShops()); return NextResponse.json(done, { status: done.cleaned ? 200 : 503 }); } catch { return NextResponse.json({ error: "Not done" }, { status: 503 }); }
}
