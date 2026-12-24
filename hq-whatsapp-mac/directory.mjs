// The people and groups on the linked phone, so their owner can pick from a list instead of typing numbers. Names,
// numbers and when a chat was last used: never a message. Kept encrypted in the vault and shown only on this Mac.
import { groupId, phoneOf } from './wire.mjs';

const seconds = v => { const n = v && typeof v === 'object' && 'toNumber' in v ? v.toNumber() : Number(v); return Number.isFinite(n) && n > 0 ? n * 1000 : 0; };
const clean = v => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 80) : '');

export class Directory {
  constructor(vault, { lookup = async () => null } = {}) {
    this.vault = vault; this.lookup = lookup; this.dirty = false;
    this.rows = new Map(JSON.parse(vault.read('directory') ?? '[]'));
  }
  // `saved` is what the owner calls them, `profile` what they call themselves. A blank never replaces a name.
  put(id, { saved, profile, size, at = 0, hidden }) {
    const row = this.rows.get(id) ?? { at: 0 }, before = JSON.stringify(row);
    if (clean(saved)) row.saved = clean(saved);
    if (clean(profile)) row.profile = clean(profile);
    if (size > 0) row.size = size;
    if (hidden !== undefined && hidden !== null) row.hidden = Boolean(hidden);
    row.at = Math.max(row.at, at);
    if (JSON.stringify(row) !== before) { this.rows.set(id, row); this.dirty = true; }
  }
  async phone(...jids) {
    for (const j of jids) if (phoneOf(j)) return phoneOf(j);
    for (const j of jids) if (typeof j === 'string' && j.endsWith('@lid')) { const p = phoneOf(await this.lookup(j)); if (p) return p; }
    return null;
  }
  async chats(list) {
    for (const c of list ?? []) {
      const at = seconds(c?.conversationTimestamp ?? c?.lastMsgTimestamp), group = groupId(c?.id);
      // A community and its announcement channel are not groups anyone chats in.
      if (group) this.put(group, { saved: c.name, size: c.participant?.length, at, hidden: c.isParentGroup || c.isDefaultSubgroup || undefined });
      else { const p = await this.phone(c?.id, c?.pnJid); if (p) this.put(p, { saved: c.name, at }); }
    }
  }
  async contacts(list) {
    for (const c of list ?? []) {
      const group = groupId(c?.id);
      if (group) { this.put(group, { saved: c.name }); continue; }
      const p = await this.phone(c?.id, c?.phoneNumber);
      if (p) this.put(p, { saved: c.name, profile: c.notify ?? c.verifiedName });
    }
  }
  groups(list) {
    for (const g of list ?? []) { const id = groupId(g?.id); if (id) this.put(id, { saved: g.subject, size: g.participants?.length ?? g.size, hidden: g.isCommunity || g.isCommunityAnnounce || undefined }); }
  }
  async messages(list) {
    for (const m of list ?? []) {
      const at = seconds(m?.messageTimestamp), group = groupId(m?.key?.remoteJid);
      if (group) this.put(group, { at });
      const who = group ? await this.phone(m.key.participant ?? m.participant, m.key.participantAlt) : await this.phone(m?.key?.remoteJid, m?.key?.remoteJidAlt);
      // Someone met only inside a group is remembered by name, but is not offered as a chat (`at` stays 0).
      if (who) this.put(who, { profile: m.key.fromMe ? undefined : m.pushName, at: group ? 0 : at });
    }
  }
  async name(jid) { const p = await this.phone(jid), r = p && this.rows.get(p); return r ? r.saved ?? r.profile ?? null : null; }
  save() { if (this.dirty) { this.vault.write('directory', JSON.stringify([...this.rows])); this.dirty = false; } }

  /** Newest first. People are those with a chat, or saved under a name. */
  list(self) {
    const people = [], groups = [];
    for (const [id, r] of this.rows) {
      if (id === self || r.hidden) continue;
      if (id.endsWith('@g.us')) { if (r.saved) groups.push({ id, name: r.saved, size: r.size ?? null, at: r.at }); }
      else if (r.at || r.saved) people.push({ id, name: r.saved ?? r.profile ?? null, at: r.at });
    }
    const order = (a, b) => b.at - a.at || String(a.name).localeCompare(String(b.name));
    return { people: people.sort(order), groups: groups.sort(order) };
  }
}
