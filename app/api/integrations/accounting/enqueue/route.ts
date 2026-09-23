import { NextRequest, NextResponse } from "next/server";
import { AccountingService, isAccountingV1Entity } from "@/lib/integrations/accounting";
import { AuthError, authErrorResponse, requireAuth } from "@/lib/server/auth";

/**
 * Fire-and-forget outbox enqueue after a successful threadflo operational write.
 * (Internal package / env identifiers may still use the satvaseekr legacy name.)
 * Never rolls back the operational transaction — errors return soft failure.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth();
    if (!user.businessId) {
      return NextResponse.json({ enqueued: false, reason: "no_business" });
    }
    const body = await request.json() as {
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
    // Soft-fail — never break the client operational flow
    return NextResponse.json({ enqueued: false, reason: "error" });
  }
}
