import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { pruneTelemetry } from "@/lib/observability/review";

function tokenMatches(request: Request) {
  const expected = process.env.OPS_PRUNE_TOKEN;
  const header = request.headers.get("authorization") || "";
  if (!expected || !header.startsWith("Bearer ")) return false;
  const got = Buffer.from(header.slice("Bearer ".length));
  const want = Buffer.from(expected);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function POST(request: Request) {
  if (!tokenMatches(request) && !await requireOperatorUser()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const result = await pruneTelemetry();
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 503 });
  return NextResponse.json({ ok: true, result: result.result });
}
