import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { resendInvitation, revokeInvitation } from "@/lib/server/onboarding";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "No business is active." }, { status: 400 });
    const { id } = await context.params;
    const body = await request.json().catch(() => ({})) as { action?: string };
    if (body.action === "revoke") {
      await revokeInvitation(user.businessId, id);
      return NextResponse.json({ revoked: true });
    }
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
