import { isHostedHqDeployment } from "@/lib/observability/hosted-hq-config";
import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { AuthError, provisionVerifiedOwnerFromSession } from "@/lib/server/auth";
import { ORGANIZATION_RECOVERY_PATH, safeAuthNextPath } from "@/lib/auth/onboarding";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

import { getHostedFounder } from "@/lib/observability/engineering-access";

export const dynamic = "force-dynamic";

const OTP_TYPES = new Set<EmailOtpType>(["signup", "invite", "magiclink", "recovery", "email_change", "email"]);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const loginError = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, url.origin));

  if (!isSupabaseConfigured()) return loginError("backend_not_configured");

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash") || url.searchParams.get("token");
  const typeParam = url.searchParams.get("type");
  const next = safeAuthNextPath(url.searchParams.get("next"));

  if (!code && !tokenHash) return loginError("verification_failed");
  if (tokenHash && (!typeParam || !OTP_TYPES.has(typeParam as EmailOtpType))) return loginError("verification_failed");

  const supabase = await createSupabaseServerClient();
  const verified = tokenHash
    ? await supabase.auth.verifyOtp({ type: typeParam as EmailOtpType, token_hash: tokenHash })
    : await supabase.auth.exchangeCodeForSession(code || "");

  if (verified.error) {
    await supabase.auth.signOut().catch(() => undefined);
    return loginError("verification_failed");
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) {
    await supabase.auth.signOut().catch(() => undefined);
    return NextResponse.redirect(new URL("/signup?pending=1", url.origin));
  }

  if (isHostedHqDeployment()) {
    if (!await getHostedFounder()) {
      await supabase.auth.signOut().catch(() => undefined);
      return loginError("verification_failed");
    }
    return NextResponse.redirect(new URL(next === "/auth/reset-password" || typeParam === "recovery"
      ? "/auth/reset-password" : "/internal/control-room/map", url.origin));
  }

  try {
    await provisionVerifiedOwnerFromSession({ viaConfirmationCallback: true });
  } catch (error) {
    if (error instanceof AuthError && error.code === "missing_metadata") {
      if (typeParam === "recovery" || next === "/auth/reset-password") {
        return NextResponse.redirect(new URL("/auth/reset-password", url.origin));
      }
      return NextResponse.redirect(new URL(ORGANIZATION_RECOVERY_PATH, url.origin));
    }
    if (error instanceof AuthError && error.code === "confirmation_disabled") {
      return NextResponse.redirect(new URL("/signup?pending=disabled", url.origin));
    }
    return loginError("verification_failed");
  }

  const destination = next === "/auth/reset-password" || typeParam === "recovery"
    ? "/auth/reset-password"
    : "/";
  return NextResponse.redirect(new URL(destination, url.origin));
}
