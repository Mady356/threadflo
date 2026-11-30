import { pumpScheduledSourceReads } from "@/lib/bridge/migration/source-reader";
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runCloudAccounting } from "@/lib/bridge/zoho/worker";
import { runHistoricalCloud } from "@/lib/bridge/migration/payments";
import { runOpeningCloudAdvances } from "@/lib/bridge/migration/advances";
export const runtime = "nodejs";
export const maxDuration = 300;
/** Suitable for a protected scheduler; no browser session can start a global drain. */
export async function GET(request: Request) {
  const secret =
      process.env.BRIDGE_CLOUD_WORKER_SECRET || process.env.CRON_SECRET || "",
    actual = request.headers.get("authorization") || "",
    expected = `Bearer ${secret}`;
  if (
    !secret ||
    Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
  )
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const summary = await runCloudAccounting(5);
    await runHistoricalCloud(5);
    await runOpeningCloudAdvances(5);
    await pumpScheduledSourceReads("zoho_books");
    return NextResponse.json(summary, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      {
        error:
          "Cloud accounting needs operator review; inspect the retained queue.",
      },
      { status: 503 },
    );
  }
}
