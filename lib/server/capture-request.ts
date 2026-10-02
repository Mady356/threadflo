import { AsyncLocalStorage } from "node:async_hooks";
const scope = new AsyncLocalStorage<Map<object, Map<string, Promise<void>>>>();
/** Authorization is reusable only within this explicit request, never across users/requests. */
export const withCaptureRequest = <T>(work: () => Promise<T>) =>
  scope.run(new Map(), work);
export async function captureRequestCheck(
  actor: object,
  key: string,
  check: () => Promise<void>,
) {
  const cache = scope.getStore();
  if (!cache) return check();
  let entries = cache.get(actor);
  if (!entries) {
    entries = new Map();
    cache.set(actor, entries);
  }
  const prior = entries.get(key);
  if (prior) return prior;
  const pending = check();
  entries.set(key, pending);
  try {
    await pending;
  } catch (error) {
    entries.delete(key);
    throw error;
  }
}
