import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { beginConnect } from "@/lib/integrations/providers/razorpay";
import { back, errorCode, owner } from "@/lib/integrations/providers/route-helpers";

export async function GET(request: Request) {
  try {
    const { businessId, userId } = await owner();
    return NextResponse.redirect(await beginConnect(businessId, userId));
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return back(request, "razorpay", `error=${encodeURIComponent(errorCode(error))}`);
  }
}
