import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { acceptInvitation, assertInvitationPhone } from "@/lib/server/onboarding";
import { boundedBody } from "@/lib/server/vision-storage";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const { token } = await context.params;
    const body = await (await boundedBody(request, 256)).json();
    if (typeof body.phone !== "string" || !/^\+\d{7,15}$/.test(body.phone)
      || typeof body.otp !== "string" || !/^\d{6}$/.test(body.otp)) {
      throw new AuthError("Enter the invitation phone and its six-digit code.", 400);
    }
    await assertInvitationPhone(token, body.phone);
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.verifyOtp({ phone: body.phone, token: body.otp, type: "sms" });
    if (error || !data.user?.phone || !data.user.phone_confirmed_at || !data.session) {
      throw new AuthError("That code is invalid or expired.", 401);
    }
    const result = await acceptInvitation({
      token, userId: data.user.id, phone: data.user.phone, markPhoneAdmission: !data.user.email_confirmed_at,
    });
    // Refresh before the response so the first browser check carries the verified staff claim.
    if (!data.user.email_confirmed_at) {
      const { error: refreshError } = await supabase.auth.refreshSession({ refresh_token: data.session.refresh_token });
      if (refreshError) throw new AuthError("Could not activate this session. Verify the original link again.", 503);
    }
    return NextResponse.json(result);
  } catch (error) {
    return authErrorResponse(error);
  }
}
