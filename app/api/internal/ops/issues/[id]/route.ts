import { NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { updateIssueForOperator } from "@/lib/observability/review";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!await requireOperatorUser()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Unknown report." }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Choose a valid status." }, { status: 400 });
  const result = await updateIssueForOperator(id, { status: body.status, resolution: body.resolution });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true, issue: result.issue });
}
