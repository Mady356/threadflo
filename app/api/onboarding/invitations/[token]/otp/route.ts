import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { assertInvitationPhone, sendPhoneOtp } from "@/lib/server/onboarding";
import { boundedBody } from "@/lib/server/vision-storage";

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const body = await (await boundedBody(request, 256)).json();
    if (typeof body.phone !== "string" || !/^\+\d{7,15}$/.test(body.phone)) {
      throw new AuthError("Enter the phone number on your invitation.", 400);
    }
    await assertInvitationPhone(token, body.phone);
    const result = await sendPhoneOtp(body.phone);
    if (!result.sent) return NextResponse.json({ sent: false,
      error: result.code === "sms_provider_unconfigured"
        ? "Phone verification is unavailable. No SMS was sent."
        : "Could not send a verification code. Try again.",
    }, { status: result.code === "sms_provider_unconfigured" ? 503 : 400 });
    return NextResponse.json(result);
  } catch (error) {
    return authErrorResponse(error);
  }
}
