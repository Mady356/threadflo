import { NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { bearerMatches } from "@/lib/observability/operators";
import { pruneTelemetry } from "@/lib/observability/review";

function tokenMatches(request: Request) {
  return bearerMatches(request.headers.get("authorization"));
}

export async function POST(request: Request) {
  if (!tokenMatches(request) && !await requireOperatorUser()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const result = await pruneTelemetry();
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 503 });
  return NextResponse.json({ ok: true, result: result.result });
}
