import { authErrorResponse, provisionVerifiedOwnerFromSession } from "@/lib/server/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { NextResponse } from "next/server";

export async function POST() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Authentication backend is not configured." }, { status: 503 });
  }

  try {
    const result = await provisionVerifiedOwnerFromSession();
    return NextResponse.json({
      ok: true,
      created: result.created,
      business: result.business,
      profile: result.profile,
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
