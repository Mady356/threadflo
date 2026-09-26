import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { isAppRole } from "@/lib/auth-access";
import type { AppRole, AuthSessionUser, BusinessRecord, UserProfileRecord } from "@/lib/auth-types";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export class AuthError extends Error {
  status: number;

  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

async function loadProfileForUser(userId: string): Promise<{ profile: UserProfileRecord | null; business: BusinessRecord | null }> {
  if (!isSupabaseConfigured()) return { profile: null, business: null };

  const supabase = await createSupabaseServerClient();
  const { data: profile, error: profileError } = await supabase
    .from("user_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (profileError || !profile) return { profile: null, business: null };

  const typedProfile = profile as UserProfileRecord;
  const { data: business, error: businessError } = await supabase
    .from("businesses")
    .select("*")
    .eq("id", typedProfile.business_id)
    .maybeSingle();

  if (businessError) return { profile: typedProfile, business: null };
  return { profile: typedProfile, business: business as BusinessRecord | null };
}

export async function getCurrentUser(): Promise<AuthSessionUser | null> {
  if (!isSupabaseConfigured()) return null;

  const headerStore = await headers();
  const authorization = headerStore.get("authorization");
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : "";

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = bearer
    ? await supabase.auth.getUser(bearer)
    : await supabase.auth.getUser();
  if (error || !user) return null;

  const { profile, business } = await loadProfileForUser(user.id);
  const role = profile?.role && isAppRole(profile.role) ? profile.role : null;

  return {
    id: user.id,
    email: user.email || "",
    phone: user.phone || null,
    name: profile?.full_name ?? (typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : null),
    businessId: business?.id ?? profile?.business_id ?? null,
    businessName: business?.name ?? (typeof user.user_metadata?.business_name === "string" ? user.user_metadata.business_name : null),
    role,
    source: "supabase",
  };
}

export async function getCurrentBusiness(): Promise<BusinessRecord | null> {
  const user = await getCurrentUser();
  if (!user?.businessId || !isSupabaseConfigured()) return null;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("businesses").select("*").eq("id", user.businessId).maybeSingle();
  if (error || !data) return null;
  return data as BusinessRecord;
}

export async function getCurrentUserRole(): Promise<AppRole | null> {
  const user = await getCurrentUser();
  return user?.role ?? null;
}

export async function requireAuth(): Promise<AuthSessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("Authentication required");
  return user;
}

export async function requireRole(allowedRoles: AppRole[]): Promise<AuthSessionUser> {
  const user = await requireAuth();
  if (!user.role || !allowedRoles.includes(user.role)) {
    throw new AuthError("Insufficient permissions", 403);
  }
  return user;
}

export async function provisionBusinessAccount(input: {
  userId: string;
  email: string;
  fullName: string;
  businessName: string;
}): Promise<{ business: BusinessRecord; profile: UserProfileRecord }> {
  if (!hasSupabaseAdminClient()) {
    throw new AuthError("Account provisioning is not configured. Set SUPABASE_SERVICE_ROLE_KEY and apply migration 007.", 503);
  }

  const admin = createSupabaseAdminClient();
  const { data: existingProfile } = await admin
    .from("user_profiles")
    .select("*")
    .eq("user_id", input.userId)
    .maybeSingle();

  if (existingProfile) {
    const profile = existingProfile as UserProfileRecord;
    const { data: business } = await admin.from("businesses").select("*").eq("id", profile.business_id).maybeSingle();
    if (!business) throw new AuthError("Business profile exists but business record is missing.", 500);
    return { business: business as BusinessRecord, profile };
  }

  const { data: business, error: businessError } = await admin
    .from("businesses")
    .insert({ name: input.businessName })
    .select("*")
    .single();

  if (businessError || !business) {
    throw new AuthError(businessError?.message || "Could not create business.", 500);
  }

  // Bridge auth business → operational business_group (same UUID when possible).
  await admin.from("business_groups").upsert({
    id: business.id,
    name: input.businessName,
    auth_business_id: business.id,
    is_demo: false,
  });

  const { data: profile, error: profileError } = await admin
    .from("user_profiles")
    .insert({
      user_id: input.userId,
      business_id: business.id,
      full_name: input.fullName,
      role: "owner",
    })
    .select("*")
    .single();

  if (profileError || !profile) {
    throw new AuthError(profileError?.message || "Could not create user profile.", 500);
  }

  await admin.auth.admin.updateUserById(input.userId, {
    user_metadata: {
      full_name: input.fullName,
      business_name: input.businessName,
      business_id: business.id,
      role: "owner",
    },
  });

  return { business: business as BusinessRecord, profile: profile as UserProfileRecord };
}

export function authErrorResponse(error: unknown) {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json({ error: "Authentication failed" }, { status: 500 });
}
