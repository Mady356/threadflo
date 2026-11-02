import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runCloudAccounting } from "@/lib/bridge/zoho/worker";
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
    return NextResponse.json(await runCloudAccounting(5), {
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
