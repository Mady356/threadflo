import { NextRequest, NextResponse } from "next/server";
import { isBusinessType } from "@/lib/onboarding/policy";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";
import { createOwnerWorkspace } from "@/lib/server/onboarding";

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await request.json() as {
      fullName?: string;
      businessName?: string;
      businessTypes?: string[];
      city?: string;
      language?: string;
    };
    const types = (body.businessTypes || []).filter(isBusinessType);
    const result = await createOwnerWorkspace({
      userId: user.id,
      fullName: body.fullName || user.name || "",
      businessName: body.businessName || "",
      businessTypes: types,
      city: body.city || "",
      language: body.language || "en",
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not create the business." }, { status: 500 });
  }
}
