import { NextResponse } from "next/server";
import { sendPilotHealth } from "@/lib/pilot-health/send";
import { fromTimer } from "@/lib/server/timer";

/**
 * Vercel calls this once an hour on the live app (vercel.json, "crons") with CRON_SECRET. It sends HQ the counts for the
 * shops in the pilot (docs/architecture/hq-pilots.md). Reading only. While THREADFLO_HQ_PILOT_KEY is not set it does nothing.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request: Request) {
  if (!fromTimer(request)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  try {
    const done = await sendPilotHealth();
    // The reason is a short code. No count and no id is logged.
    if (done.state === "failed") console.error("[pilot-health] not sent", done.reason);
    return NextResponse.json(done, { status: done.state === "failed" ? 503 : 200 });
  } catch { return NextResponse.json({ error: "Not done" }, { status: 503 }); }
}
