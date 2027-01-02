import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { VISUAL_BUSINESS_COOKIE, bindBusiness, isBusinessId } from "@/lib/server/visual-access";
import { resolveHostedBusiness } from "@/lib/server/visual-hosted";

const VISUAL_ROLES = new Set(["owner", "admin", "manager", "staff", "purchase", "inventory", "production"]);

export function hostedVisualWrites() {
  return isSupabaseConfigured() && hasSupabaseAdminClient();
}

export async function visualProfile() {
  if (!hostedVisualWrites()) return null;
  try {
    const client = await createSupabaseServerClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return null;
    const db = createSupabaseAdminClient();
    const { data } = await db.from("user_profiles").select("business_id,role").eq("user_id", user.id).maybeSingle();
    if (typeof data?.business_id !== "string" || !VISUAL_ROLES.has(String(data.role))) return null;
    return { businessId: data.business_id, userId: user.id, role: String(data.role) };
  } catch {
    return null;
  }
}

export async function requireBusiness(requested?: string | null) {
  if (hostedVisualWrites()) {
    const profile = await visualProfile();
    const resolved = resolveHostedBusiness(profile?.businessId || null, requested);
    if (!resolved.businessId) return { error: resolved.error, businessId: null, userId: null, stamp: false };
    return { error: null, businessId: resolved.businessId, userId: profile?.userId || null, stamp: false };
  }
  const jar = await cookies();
  const cookie = jar.get(VISUAL_BUSINESS_COOKIE)?.value || null;
  const bound = isBusinessId(cookie) ? cookie : null;
  if (bound && requested && bound !== requested) return { error: 403 as const, businessId: null, userId: null, stamp: false };
  const businessId = bound || bindBusiness(requested, "development", null);
  if (!businessId) return { error: 401 as const, businessId: null, userId: null, stamp: false };
  return { error: null, businessId, userId: null, stamp: businessId !== bound };
}

export function withBusinessCookie(response: NextResponse, businessId: string, stamp: boolean) {
  if (stamp) response.cookies.set(VISUAL_BUSINESS_COOKIE, businessId, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return response;
}
