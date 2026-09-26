import { NextRequest, NextResponse } from "next/server";
import { toE164 } from "@/lib/onboarding/phone";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { sendPhoneOtp } from "@/lib/server/onboarding";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { countryCode?: string; nationalNumber?: string; phone?: string };
    const phone = body.phone || toE164(body.countryCode || "91", body.nationalNumber || "");
    if (!phone) return NextResponse.json({ sent: false, error: "Enter a valid phone number." }, { status: 400 });
    const result = await sendPhoneOtp(phone);
    if (!result.sent) {
      return NextResponse.json({
        sent: false,
        code: result.code,
        error: result.code === "sms_provider_unconfigured"
          ? "Phone OTP is not configured for this Supabase project. No SMS was sent. Enable the Phone provider and an SMS provider in the Supabase dashboard, then try again."
          : result.error,
      }, { status: result.code === "sms_provider_unconfigured" ? 503 : 400 });
    }
    return NextResponse.json({ sent: true, phone, cooldownSeconds: result.cooldownSeconds });
  } catch (error) {
    if (error instanceof AuthError && error.status === 429) {
      return NextResponse.json({ sent: false, code: "cooldown", error: error.message }, { status: 429 });
    }
    return authErrorResponse(error);
  }
}
