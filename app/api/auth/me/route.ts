import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse, ensureWorkspaceForBusiness, getCurrentUser, provisionVerifiedOwnerFromSession } from "@/lib/server/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";

async function handleGET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ configured: false, user: null }, { status: 503 });
  }

  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ configured: true, user: null }, { status: 401 });
    if (!user.businessId && user.source === "supabase") {
      try {
        await provisionVerifiedOwnerFromSession();
      } catch (error) {
        if (error instanceof AuthError && error.code === "missing_metadata") {
          return NextResponse.json({ configured: true, user, needsRecovery: true });
        }
        throw error;
      }
      const refreshed = await getCurrentUser();
      if (refreshed?.businessId) {
        await ensureWorkspaceForBusiness(refreshed.businessId, refreshed.businessName || "Main Store").catch(() => undefined);
      }
      return NextResponse.json({
        configured: true,
        user: refreshed,
        needsRecovery: !refreshed?.businessId,
      });
    }
    if (user.businessId) {
      await ensureWorkspaceForBusiness(user.businessId, user.businessName || "Main Store").catch(() => undefined);
    }
    return NextResponse.json({ configured: true, user, needsRecovery: false });
  } catch (error) {
    return authErrorResponse(error);
  }
}

export const GET=instrumentRoute('auth-bootstrap',handleGET);
