import { NextResponse } from "next/server";
import { readDue } from "@/lib/integrations/providers/shopify";
import { fromTimer } from "@/lib/server/timer";

/**
 * Vercel calls this every 15 minutes on the live app (vercel.json, "crons"). It reads the orders of connected shops, and once a day their
 * products and stock. Reading only. While THREADFLO_SHOPIFY_COMMERCE is off it does nothing. One read can take 200 seconds, so none is
 * begun in the last part of the five minutes a call may take.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request: Request) {
  if (!fromTimer(request)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  try { return NextResponse.json(await readDue(Date.now() + 80_000)); } catch { return NextResponse.json({ error: "Not done" }, { status: 503 }); }
}
