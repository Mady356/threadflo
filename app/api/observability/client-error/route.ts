import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { recordClientError } from "@/lib/observability/issues";

export async function POST(request: Request) {
  try {
    const actor = await requireOperationalActor();
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ ok: false }, { status: 400 });
    const result = await recordClientError(actor, { message: body.message, route: body.route, submissionId: body.submissionId }, request.headers.get("user-agent"));
    if (!result.ok) return NextResponse.json({ ok: false }, { status: result.status });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ ok: true });
  }
}
