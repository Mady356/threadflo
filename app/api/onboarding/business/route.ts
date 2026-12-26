import { NextResponse } from "next/server";
import { googleSignInOn } from "@/lib/auth/google";
import { toE164 } from "@/lib/onboarding/phone";
import { AuthError, authErrorResponse, createBusinessFromSession } from "@/lib/server/auth";
import { boundedBody } from "@/lib/server/vision-storage";

/** The business for an account that signed in with Google and has none yet. */
export async function POST(request: Request) {
  try {
    if (!googleSignInOn()) throw new AuthError("This is not available yet.", 404);
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const body = await (await boundedBody(request, 2048)).json() as { fullName?: unknown; businessName?: unknown; countryCode?: unknown; mobile?: unknown };
    const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
    const fullName = text(body.fullName), businessName = text(body.businessName);
    if (businessName.length < 2) throw new AuthError("Enter the business name.", 400);
    if (fullName.length < 2) throw new AuthError("Enter your name.", 400);
    const mobile = toE164(text(body.countryCode) || "91", text(body.mobile));
    if (!mobile) throw new AuthError("Enter a valid mobile number.", 400);
    return NextResponse.json(await createBusinessFromSession({ fullName, businessName, mobile }));
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ error: "Could not create the business. Try again." }, { status: 500 });
  }
}
