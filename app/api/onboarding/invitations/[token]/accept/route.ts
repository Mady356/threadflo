import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";
import { acceptInvitation } from "@/lib/server/onboarding";

export async function POST(_request: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const user = await requireAuth();
    const { token } = await context.params;
    const result = await acceptInvitation({ token, userId: user.id, phone: user.phone || null });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not join this business." }, { status: 500 });
  }
}
