import { NextRequest, NextResponse } from "next/server";
import { AccountingService, isAccountingV1Entity } from "@/lib/integrations/accounting";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";
import { assertAccountingAllowed, isDemoEnvironment } from "@/lib/server/environment";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Fire-and-forget outbox enqueue after a successful threadflo operational write.
 * (Internal package / env identifiers may still use the satvaseekr legacy name.)
 * Never rolls back the operational transaction — errors return soft failure.
 * Demo environment and demo businesses are blocked server-side.
 */
export async function POST(request: NextRequest) {
  try {
    if (isDemoEnvironment()) {
      return NextResponse.json({ enqueued: false, reason: "demo_environment" });
    }
    const user = await requireAuth();
    if (!user.businessId) {
      return NextResponse.json({ enqueued: false, reason: "no_business" });
    }

    let isDemoBusiness = false;
    if (hasSupabaseAdminClient()) {
      const admin = createSupabaseAdminClient();
      const { data: group } = await admin
        .from("business_groups")
        .select("is_demo")
        .or(`auth_business_id.eq.${user.businessId},id.eq.${user.businessId}`)
        .maybeSingle();
      isDemoBusiness = Boolean(group?.is_demo);
    }
    try {
      assertAccountingAllowed({ isDemoBusiness, reason: "enqueue" });
    } catch {
      return NextResponse.json({ enqueued: false, reason: "demo_business" });
    }

    const body = (await request.json()) as {
      entityType?: string;
      entityId?: string;
      payloadSnapshot?: Record<string, unknown> | null;
    };
    if (!body.entityType || !body.entityId || !isAccountingV1Entity(body.entityType)) {
      return NextResponse.json({ enqueued: false, reason: "unsupported_entity" });
    }
    const result = await AccountingService.enqueueAfterOperationalSuccess({
      businessId: user.businessId,
      entityType: body.entityType,
      entityId: body.entityId,
      payloadSnapshot: body.payloadSnapshot ?? null,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    return NextResponse.json({ enqueued: false, reason: "error" });
  }
}
