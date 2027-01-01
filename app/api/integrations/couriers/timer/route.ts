import { NextResponse } from "next/server";
import { readDue } from "@/lib/server/connection-agents/readers/shiprocket";
import { fromTimer } from "@/lib/server/timer";

/**
 * Vercel calls this every half hour on the live app (vercel.json, "crons"). It reads Shiprocket for the shops that switched on something
 * that needs it. Reading only. While THREADFLO_CONNECTION_AGENTS is blank it asks the database nothing. One read can take
 * more than a minute, so none is begun in the last part of the five minutes a call may take.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request: Request) {
  if (!fromTimer(request)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  try { return NextResponse.json(await readDue(Date.now() + 180_000)); } catch { return NextResponse.json({ error: "Not done" }, { status: 503 }); }
}
