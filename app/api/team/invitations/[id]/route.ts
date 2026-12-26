import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { decideJoinRequest, resendInvitation, revokeInvitation } from "@/lib/server/onboarding";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "No business is active." }, { status: 400 });
    const { id } = await context.params;
    if (!UUID.test(id)) return NextResponse.json({ error: "That invitation was not found." }, { status: 404 });
    const body = await request.json().catch(() => ({})) as { action?: string; requesterId?: string };
    if (body.action === "let_in" || body.action === "decline") {
      if (!UUID.test(body.requesterId || "")) return NextResponse.json({ error: "Open the request again." }, { status: 400 });
      return NextResponse.json(await decideJoinRequest({
        businessId: user.businessId, invitationId: id, requesterId: body.requesterId!, actorId: user.id, letIn: body.action === "let_in",
      }));
    }
    if (body.action === "revoke") {
      await revokeInvitation(user.businessId, id);
      return NextResponse.json({ revoked: true });
    }
    if (body.action !== "resend") return NextResponse.json({ error: "Choose what to do." }, { status: 400 });
    const result = await resendInvitation(user.businessId, id);
    return NextResponse.json({
      ...result,
      joinPath: `${request.nextUrl.origin}/join/${result.token}`,
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not update the invitation." }, { status: 500 });
  }
}
