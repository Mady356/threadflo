import { NextRequest } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { completeConnect } from "@/lib/integrations/providers/razorpay";
import { back, errorCode, owner } from "@/lib/integrations/providers/route-helpers";

export async function GET(request: NextRequest) {
  try {
    const { businessId, userId } = await owner();
    const q = request.nextUrl.searchParams;
    if (q.get("error")) return back(request, "razorpay", "error=authorization_cancelled");
    await completeConnect({ code: q.get("code"), state: q.get("state"), businessId, userId });
    return back(request, "razorpay", "connected=1");
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return back(request, "razorpay", `error=${encodeURIComponent(errorCode(error))}`);
  }
}
