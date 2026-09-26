import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";
import { listMemberships, switchActiveBusiness } from "@/lib/server/onboarding";

export async function GET() {
  try {
    const user = await requireAuth();
    const businesses = await listMemberships(user.id);
    return NextResponse.json({ businesses, activeBusinessId: user.businessId });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ businesses: [] });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json() as { businessId?: string };
    if (!body.businessId) return NextResponse.json({ error: "Choose a business." }, { status: 400 });
    const result = await switchActiveBusiness(user.id, body.businessId);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not switch business." }, { status: 500 });
  }
}
