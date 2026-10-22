import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { createSupportIssue, listOwnIssues } from "@/lib/observability/issues";
import { deviceCategory } from "@/lib/observability/model";

export async function GET() {
  try {
    const actor = await requireOperationalActor();
    return NextResponse.json({ issues: await listOwnIssues(actor.businessId) });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Reports are unavailable right now." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireOperationalActor();
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Tell us a little more about what happened." }, { status: 400 });
    const result = await createSupportIssue(actor, {
      description: body.description,
      route: body.route,
      module: body.module,
      submissionId: body.submissionId,
      severity: body.severity,
      operationId: body.operationId,
      errorFingerprint: body.errorFingerprint,
    }, { deviceCategory: deviceCategory(request.headers.get("user-agent")) });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, duplicate: result.duplicate, issue: result.issue });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "We couldn't send that. Please try again." }, { status: 503 });
  }
}
