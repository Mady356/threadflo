import type { PurchasePhoto } from './purchase-photo-outbox';

export function validPurchaseBranch(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Only an unreserved local source may be moved to an explicitly chosen branch. */
export function repairPurchasePhotoBranch(row: PurchasePhoto, entity: string, scope: string): PurchasePhoto {
  if (!validPurchaseBranch(entity)) throw Error('Choose a valid purchase branch.');
  if (validPurchaseBranch(row.target.entity) || row.asset || row.uploadCheckpoint || row.invoiceRun || row.invoicePages?.length || Object.keys(row.invoicePageSlots || {}).length || Object.keys(row.invoiceUploadCheckpoints || {}).length || row.productPhoto?.profileId)
    throw Error('This source already has a branch or cloud reservation. Its branch cannot be changed here.');
  return {...row, scope, target: {...row.target, entity}, status: 'pending', error: undefined};
}
