// Holds every link the app asks for. The app is the only place it talks to besides WhatsApp: it asks which numbers to
// hold, and hands in what came. It is never told who a person is, only a link's id, its number and the chosen chats.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { authState, Vault } from '../hq-whatsapp-mac/vault.mjs';
import { person } from './person.mjs';

/** Asks the app. Throws when it did not answer, and then nothing waiting is lost. */
export const asker = ({ url, secret, fetch = globalThis.fetch }) => async body => {
  const r = await fetch(new URL('/api/whatsapp/link', url), { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(65_000) });
  if (!r.ok) throw Object.assign(Error('app'), { code: `app ${r.status}` });
  return r.json();
};

export function service({ home, key, ask, whatsapp, log = () => {}, clock = Date.now, make = person }) {
  const links = new Map(), root = join(home, 'links'); mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = id => join(root, id), short = id => id.slice(0, 8);
  let readUntil = 0, readAt = 0;

  function open({ id, phone, attempt, first }) {
    const vault = new Vault(join(dir(id), 'kept'), key), login = new Vault(join(dir(id), 'login'), key);
    // A report that does not get through is sent again with the next round.
    const link = { attempt, unsaid: [], p: null }, report = async r => { link.unsaid = link.unsaid.filter(x => x.state === 'linked' && r.state !== 'linked'); link.unsaid.push(r); await say(id, link); };
    link.p = make({ phone, first, vault, login, auth: authState(login, whatsapp.authParts), ...whatsapp, report, log: t => log(`${short(id)} ${t}`) });
    links.set(id, link); return link;
  }
  async function say(id, link) {
    while (link.unsaid.length) { const r = link.unsaid[0]; try { await ask({ do: 'report', link: id, attempt: link.attempt, ...r }); } catch { return; } if (link.unsaid[0] === r) link.unsaid.shift(); }
  }
  const known = () => readdirSync(root).filter(n => /^[0-9a-f-]{36}$/.test(n));

  async function round() {
    const { run, gone } = await ask({ do: 'poll', held: known() }), wanted = new Set(run.map(r => r.id));
    for (const id of gone) {
      const link = links.get(id) ?? open({ id, phone: '', attempt: -1, first: false });
      await link.p.leave(); links.delete(id); rmSync(dir(id), { recursive: true, force: true });
    }
    for (const [id, link] of links) if (!wanted.has(id)) { if (!link.p.ended) link.p.pause(); await say(id, link); links.delete(id); }
    for (const r of run) {
      let link = links.get(r.id);
      if (link && link.attempt !== r.attempt) { link.p.pause(); links.delete(r.id); link = null; }
      if (!link) {
        if (r.first && existsSync(join(dir(r.id), 'login'))) rmSync(join(dir(r.id), 'login'), { recursive: true, force: true }); // a new try starts clean
        link = open(r); link.p.start();
      }
      await say(r.id, link);
      link.p.choose(r.chosen);
      if (link.p.ended) continue;
      try { if (await link.p.deliver(body => ask({ ...body, link: r.id }))) readUntil = clock() + 6 * 60_000; } catch (e) { log(`${short(r.id)} not delivered: ${e?.code ?? e?.name}`); }
    }
    // The app reads a chat once it has gone quiet, so it is asked again for a few minutes after something came.
    if (clock() < readUntil && clock() - readAt >= 30_000) { readAt = clock(); await ask({ do: 'read' }); }
    return run.some(r => r.first) ? 3_000 : 10_000;
  }
  return { round, stop: () => { for (const { p } of links.values()) p.pause(); links.clear(); } };
}
