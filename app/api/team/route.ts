import { NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireRole } from "@/lib/server/auth";
import { listMemberships, listTeam } from "@/lib/server/onboarding";

export async function GET() {
  try {
    const user = await requireRole(["owner", "admin"]);
    if (!user.businessId) return NextResponse.json({ error: "No business is active." }, { status: 400 });
    const team = await listTeam(user.businessId);
    const businesses = await listMemberships(user.id);
    return NextResponse.json({ ...team, businesses, activeBusinessId: user.businessId });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not load the team." }, { status: 500 });
  }
}
