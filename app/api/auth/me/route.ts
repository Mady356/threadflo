import { NextResponse } from "next/server";
import { authErrorResponse, getCurrentUser } from "@/lib/server/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ configured: false, user: null }, { status: 503 });
  }

  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ configured: true, user: null }, { status: 401 });
    return NextResponse.json({ configured: true, user });
  } catch (error) {
    return authErrorResponse(error);
  }
}
