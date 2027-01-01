import { AuthError } from './auth';
import type { OperationalActor } from './operational/authz';
import type { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { canAccessFunction } from '@/lib/function-access';

/** Capture authorization must not inherit Sales-only branch filters. */
export async function assertCaptureAccess(
  db: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  entity: string,
  mode: string,
) {
  if (!['invoice', 'product'].includes(mode)) throw new AuthError('Invalid capture mode.', 400);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entity))
    throw new AuthError('The saved purchase has no valid branch. Select its branch before retrying; your original remains on this device.', 403);
  if (mode === 'invoice' ? !canAccessFunction(actor.role, 'purchase_entry') :
    !['owner', 'admin', 'manager', 'staff', 'purchase', 'inventory', 'production'].includes(actor.role))
    throw new AuthError('Capture not permitted for this role.', 403);

  const [branch, grants] = await Promise.all([
    db.from('company_entities').select('id').eq('id', entity).eq('business_group_id', actor.businessGroupId).maybeSingle(),
    db.from('entity_access').select('permissions').eq('user_id', actor.userId).eq('company_entity_id', entity),
  ]);
  if (branch.error || grants.error) throw new AuthError('Could not verify branch access. Retry shortly; your original remains on this device.', 503);
  if (!branch.data) throw new AuthError('The saved branch is not available in your current business. Return to the purchase and check its branch before retrying.', 403);
  const permissions = grants.data || [];
  const admin = ['owner', 'admin', 'manager'].includes(actor.role);
  if (permissions.some(g => g.permissions?.view === false || (mode === 'invoice' && g.permissions?.purchase_entry === false)))
    throw new AuthError('Branch permission revoked. Ask an administrator to restore access before retrying.', 403);
  if (!admin && !permissions.some(g => g.permissions?.view === true))
    throw new AuthError('You do not have access to this purchase branch. Ask an administrator to grant access before retrying.', 403);
}
