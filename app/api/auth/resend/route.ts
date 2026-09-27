import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { authErrorResponse, classifySignupEmail } from "@/lib/server/auth";
import {
  VERIFICATION_RESEND_LIMIT,
  VERIFICATION_RESEND_WINDOW_MS,
  RateLimiter,
  authCallbackUrl,
  originFromRequestHeaders,
} from "@/lib/auth/onboarding";
import { assertSupabaseConfigured, isSupabaseConfigured } from "@/lib/supabase/config";

const resendLimiter = new RateLimiter();
const IP_LIMIT = 5;
const IP_WINDOW_MS = 10 * 60 * 1000;

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Authentication backend is not configured." }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => ({})) as { email?: string };
    const email = body.email?.trim().toLowerCase() ?? "";
    if (!email || !email.includes("@") || email.length > 320) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }

    const now = Date.now();
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
    const emailLimit = resendLimiter.allow(`email:${email}`, VERIFICATION_RESEND_LIMIT, VERIFICATION_RESEND_WINDOW_MS, now);
    const ipLimit = resendLimiter.allow(`ip:${ip}`, IP_LIMIT, IP_WINDOW_MS, now);
    if (!emailLimit.ok || !ipLimit.ok) {
      const retryAfterSeconds = !emailLimit.ok ? emailLimit.retryAfterSeconds : ipLimit.ok ? 60 : ipLimit.retryAfterSeconds;
      return NextResponse.json(
        { error: "Wait a minute before requesting another verification email.", retryAfterSeconds },
        { status: 429, headers: { "retry-after": String(retryAfterSeconds) } },
      );
    }

    const status = await classifySignupEmail(email);
    if (status !== "pending") {
      return NextResponse.json({ ok: true, status });
    }

    const origin = originFromRequestHeaders({
      host: request.headers.get("host"),
      forwardedHost: request.headers.get("x-forwarded-host"),
      forwardedProto: request.headers.get("x-forwarded-proto"),
    });
    const { url, anonKey } = assertSupabaseConfigured();
    const supabase = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await supabase.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: authCallbackUrl(origin) },
    });
    if (error) {
      if (/rate limit/i.test(error.message)) {
        return NextResponse.json({ error: "Wait a minute before requesting another verification email." }, { status: 429 });
      }
      return NextResponse.json({ error: "Could not resend the verification email." }, { status: 502 });
    }

    return NextResponse.json({ ok: true, status: "resent" });
  } catch (error) {
    return authErrorResponse(error);
  }
}
