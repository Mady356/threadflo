import { NextResponse } from "next/server";
import { readAllDue } from "@/lib/server/connection-agents/readers/timer";
import { fromTimer } from "@/lib/server/timer";

/**
 * Vercel calls this every half hour on the live app (vercel.json, "crons"). It reads Shiprocket, Delhivery, Razorpay and Zoho Books
 * for the shops that switched on something that needs them, and Meta ads in the morning. Reading only. While THREADFLO_CONNECTION_AGENTS is blank it asks the
 * database nothing. The address says "couriers" because they were first; it is the only one the sign-in check lets through.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export async function GET(request: Request) {
  if (!fromTimer(request)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  try {
    const done = await readAllDue();
    return NextResponse.json(done, { status: Object.values(done).some(one => typeof one === "string") ? 503 : 200 });
  } catch { return NextResponse.json({ error: "Not done" }, { status: 503 }); }
}
