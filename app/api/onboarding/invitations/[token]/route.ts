import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorResponse, getCurrentUser } from "@/lib/server/auth";
import { previewInvitation } from "@/lib/server/onboarding";

export async function GET(_request: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const preview = await previewInvitation(token, await getCurrentUser());
    return NextResponse.json(preview);
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not open this invitation." }, { status: 500 });
  }
}
