import { NextResponse } from 'next/server';
import { AuthError, authErrorResponse } from '@/lib/server/auth';
import { boundedBody } from '@/lib/server/vision-storage';
import { assertOperationRole, requireOperationalActor } from '@/lib/server/operational/authz';
import { sendPurchaseToCheck } from '@/lib/server/purchase-to-check';
import { purchaseDraftId } from '@/lib/threadflo/purchase-drafts';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

/** The person who prepared a purchase sends it to be checked, or takes it back. Nothing is recorded in stock or accounts. */
export async function POST(request: Request) {
  try {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) throw new AuthError('Request not allowed', 403);
    const actor = await requireOperationalActor({ write: true });
    assertOperationRole(actor.role, 'purchase_inward');
    const { draft, send } = await (await boundedBody(request, 4096)).json();
    if (typeof draft !== 'string' || !purchaseDraftId(draft) || typeof send !== 'boolean') throw new AuthError('Invalid purchase.', 400);
    return NextResponse.json(await sendPurchaseToCheck(createSupabaseAdminClient(), actor, draft, send), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return error instanceof AuthError ? authErrorResponse(error)
      : NextResponse.json({ error: 'Could not send this purchase. Your draft is kept. Try again.' }, { status: 503 });
  }
}
