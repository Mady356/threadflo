import { NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { setSignalSharing } from "@/lib/observability/review";

export async function PATCH(request: Request) {
  if (!await requireOperatorUser()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Choose how this error should be grouped." }, { status: 400 });
  const result = await setSignalSharing(String(body.fingerprint || ""), body.sharing, body.note);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}
