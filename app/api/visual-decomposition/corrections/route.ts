import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { correctedValue?: unknown } | null;
  if (!body || (typeof body.correctedValue !== "string" && typeof body.correctedValue !== "object")) {
    return NextResponse.json({ durable: false, error: "Correction is incomplete." }, { status: 400 });
  }
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ durable: false, stored: "browser", reason: "Supabase is not configured, so this correction stays on this device." });
  }
  return NextResponse.json({
    durable: false,
    stored: "browser",
    reason: "The corrections table expects a database user and a region id. This correction was kept separate from the model prediction and was not written to Supabase.",
  });
}
