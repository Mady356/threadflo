import { NextResponse } from "next/server";
import { authErrorResponse, provisionBusinessAccount } from "@/lib/server/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

type ProvisionBody = {
  fullName?: string;
  businessName?: string;
};

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Authentication backend is not configured." }, { status: 503 });
  }

  try {
    const body = await request.json() as ProvisionBody;
    const fullName = body.fullName?.trim() ?? "";
    const businessName = body.businessName?.trim() ?? "";
    if (!fullName || !businessName) {
      return NextResponse.json({ error: "Full name and business name are required." }, { status: 400 });
    }

    const supabase = await createSupabaseServerClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user?.email) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const result = await provisionBusinessAccount({
      userId: user.id,
      email: user.email,
      fullName,
      businessName,
    });

    return NextResponse.json({
      ok: true,
      business: result.business,
      profile: result.profile,
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
