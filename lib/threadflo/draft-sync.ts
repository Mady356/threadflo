import type { DraftEnvelope } from './durable-visual';

/** Keep existing versioned keys so on-device drafts still reopen. */
export function validDraftKey(value: unknown): value is string {
 return typeof value === 'string' && value.startsWith('threadflo:draft:v1:') && value.length < 240;
}
export function draftKeyBelongsTo(key: string, userId: string, businessIds: string[]) {
 return validDraftKey(key) && businessIds.some(id => key.startsWith(`threadflo:draft:v1:${id}:${userId}:`));
}
export function writeLocalDraft(storage: Pick<Storage,'setItem'>, key: string, payload: DraftEnvelope) {
 try { storage.setItem(key,JSON.stringify(payload)); return true; } catch { return false; }
}
export async function syncDraft(key: string, businessId: string, payload: DraftEnvelope, fetcher: typeof fetch = fetch) {
 const response = await fetcher('/api/visual-decomposition/draft', {
  method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,businessId,...payload}),signal:AbortSignal.timeout(10000),
 });
 if (!response.ok) {
  const body = await response.json().catch(()=>null);
  throw new Error(body?.error || (response.status===401?'Sign in again to sync this draft.':'Cloud save failed. Retry, or keep the draft on this device.'));
 }
}
export function draftSyncMessage(error: unknown) {
 if(error instanceof Error && ['TimeoutError','AbortError'].includes(error.name))return 'Cloud save timed out. Retry when the service is available.';
 if(error instanceof TypeError)return 'Could not reach the draft service. Check your connection and retry.';
 return error instanceof Error?error.message:'Cloud save failed. Your local draft has not been deleted.';
}
