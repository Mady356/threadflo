import { NextResponse } from "next/server";

/** Confirmation bypass removed. Supabase Auth must verify the email. */
export async function POST() {
  return NextResponse.json({
    error: "Email verification is required. Use the link in your email.",
  }, { status: 410 });
}
