// HQ's connector API. The key opens one account: read what it tracks, add people and groups to it, add events for it.
import { groupId } from './wire.mjs';

export class HqError extends Error { constructor(status, code) { super(code); this.status = status; } }

export function hq({ origin = 'https://hq.threadflo.in', key, request = fetch }) {
  async function call(body) {
    let r;
    try {
      r = await request(`${origin}/api/internal/hq-whatsapp/connector`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch { throw new HqError(0, 'HQ could not be reached'); }
    const value = await r.json().catch(() => null);
    if (!r.ok || !value) throw new HqError(r.status || 0, value?.error ?? 'HQ gave an unexpected answer');
    return value;
  }
  function policy(v) {
    if (!/^\d{6,20}$/.test(v.phone) || !Array.isArray(v.tracked)) throw new HqError(0, 'HQ gave an unexpected answer');
    return { label: String(v.label ?? ''), phone: v.phone, account: v.account ? String(v.account) : null, tracked: v.tracked.map(String).filter(n => /^\d{7,15}$/.test(n)),
      groups: (Array.isArray(v.groups) ? v.groups : []).map(String).filter(groupId) };
  }
  return {
    sync: async state => policy(await call({ action: 'sync', state })),
    /** Adds only. Stopping is done in HQ, because it deletes what HQ stored. */
    track: async ({ contacts, groups }) => { const v = await call({ action: 'track', contacts, groups }); return { ...policy(v), groupsRefused: Boolean(v.groupsRefused) }; },
    send: ({ events, history }) => call({ action: 'events', events, history }),
  };
}
