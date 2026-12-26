import { NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";
import { latestJoinRequest } from "@/lib/server/onboarding";

/** For someone signed in without a business: are they waiting to be let in, or starting their own? */
export async function GET() {
  try {
    const user = await requireAuth();
    return NextResponse.json({ request: user.businessId ? null : await latestJoinRequest(user.id), name: user.name, email: user.email },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not check your request. Try again." }, { status: 503 });
  }
}
