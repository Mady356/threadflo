import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { executeOperationalMutation, type OperationalMutationRequest } from "@/lib/server/operational/mutations";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { hasSupabaseAdminClient } from "@/lib/supabase/admin";

async function handlePOST(request: Request) {
  if (!isSupabaseConfigured() || !hasSupabaseAdminClient()) {
    return NextResponse.json(
      { error: "Operational backend is not configured.", code: "backend_unavailable" },
      { status: 503 },
    );
  }

  try {
    const body = (await request.json()) as OperationalMutationRequest;
    if (!body?.operation || !body?.idempotencyKey) {
      return NextResponse.json({ error: "operation and idempotencyKey are required." }, { status: 400 });
    }
    const result = await executeOperationalMutation({
      operation: body.operation,
      idempotencyKey: String(body.idempotencyKey),
      payload: body.payload || {},
      claimedBusinessId: body.claimedBusinessId || null,
    });
    return NextResponse.json({
      ok: true,
      duplicate: result.duplicate,
      result: result.result,
      businessId: result.actor.businessId,
      isDemo: result.actor.isDemo,
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorResponse(error);
    const message = error instanceof Error ? error.message : "mutation_failed";
    const status = /insufficient|duplicate/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export const POST=instrumentRoute('operational-mutate',handlePOST);
