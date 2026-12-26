import { NextResponse } from "next/server";
import { googleSignInOn } from "@/lib/auth/google";
import { toE164 } from "@/lib/onboarding/phone";
import { AuthError, authErrorResponse, requireConfirmedAccount } from "@/lib/server/auth";
import { requestToJoin } from "@/lib/server/onboarding";
import { boundedBody } from "@/lib/server/vision-storage";

/** Asks to join. The mobile number is kept as typed: nobody has checked it, and it gives no access. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    if (!googleSignInOn()) throw new AuthError("This is not available yet.", 404);
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const { token } = await context.params;
    const body = await (await boundedBody(request, 512)).json() as { countryCode?: unknown; mobile?: unknown };
    const phone = toE164(typeof body.countryCode === "string" ? body.countryCode : "91", typeof body.mobile === "string" ? body.mobile : "");
    if (!phone) throw new AuthError("Enter a valid mobile number.", 400);
    return NextResponse.json(await requestToJoin({ token, account: await requireConfirmedAccount(), phone }));
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not send your request. Try again." }, { status: 500 });
  }
}
