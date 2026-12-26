import { NextResponse } from "next/server";
import { googleSignInOn } from "@/lib/auth/google";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";
import { listMemberships, listTeam } from "@/lib/server/onboarding";

export async function GET() {
  try {
    const user = await requireAuth();
    if (!user.businessId) return NextResponse.json({ error: "No business is active." }, { status: 400 });
    const canManageTeam = user.role === "owner" || user.role === "admin";
    const [team, businesses] = await Promise.all([
      canManageTeam ? listTeam(user.businessId) : null,
      listMemberships(user.id),
    ]);
    return NextResponse.json({ ...team, businesses, activeBusinessId: user.businessId, canManageTeam,
      you: { id: user.id, email: user.email || null }, canAdd: canManageTeam && googleSignInOn() },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not load the team." }, { status: 500 });
  }
}
