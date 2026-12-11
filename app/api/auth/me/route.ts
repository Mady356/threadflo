import { isHostedHqDeployment } from "@/lib/observability/hosted-hq-config";
import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from "next/server";
import { appEntryBlock } from "@/lib/auth/onboarding";
import { isTemporaryAuthError } from "@/lib/auth/session-policy";
import { getHostedFounder, requireEngineeringFounder } from "@/lib/observability/engineering-access";
import { AuthError, authErrorResponse, ensureWorkspaceForBusiness, getCurrentUser, provisionVerifiedOwnerFromSession } from "@/lib/server/auth";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function handleGET(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ configured: false, user: null }, { status: 503 });
  }

  try {
    if (isHostedHqDeployment()) {
      const user = await getHostedFounder();
      return NextResponse.json({ configured: true, user, needsRecovery: false }, {
        headers: { "Cache-Control": "private, no-store" }, status: user ? 200 : 401,
      });
    }
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ configured: true, user: null }, { status: 401 });
    if (!user.businessId && user.source === "supabase") {
      if (process.env.NODE_ENV === "development" && await requireEngineeringFounder(user)) {
        const authorization = request.headers.get("authorization");
        const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
        const supabase = await createSupabaseServerClient();
        const { data: { user: verified }, error } = await supabase.auth.getUser(bearer || undefined);
        if (isTemporaryAuthError(error)) throw new AuthError("Authentication temporarily unavailable", 503);
        if (error || verified?.id !== user.id || verified.email !== user.email) {
          throw new AuthError("Authentication required", 401);
        }
        const block = appEntryBlock({
          emailConfirmedAt: verified.email_confirmed_at ?? null,
          createdAt: verified.created_at,
          metadata: verified.user_metadata,
        });
        if (block) throw new AuthError("Verify your email before opening the organization.", 403, block);
        return NextResponse.json({ configured: true, user: { ...user, localFounder: true }, needsRecovery: false });
      }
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
