// Turns what Baileys reports into the small events HQ accepts, for tracked people and groups only. Everything else ends
// here. In a group HQ gets a member's name and a code that stands for them, never their number.
import { createHmac } from 'node:crypto';

const STATUS = { 0: 'failed', 1: 'pending', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'played' };
const MEDIA = { imageMessage: 'image', videoMessage: 'video', ptvMessage: 'video', documentMessage: 'document', stickerMessage: 'other' };
// Not something a person said: key exchange, reactions, edits and votes, which arrive as their own events or not at all.
const SILENT = ['protocolMessage', 'reactionMessage', 'encReactionMessage', 'senderKeyDistributionMessage', 'pollUpdateMessage', 'keepInChatMessage', 'pinInChatMessage', 'messageContextInfo', 'secretEncryptedMessage'];

const digits = jid => { const m = /^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/.exec(jid ?? ''); return m ? m[1] : null; };
/** The account's own number, from Baileys' "19095550100:12@s.whatsapp.net". */
export const ownNumber = digits;
export const phoneOf = digits;
export const groupId = jid => (typeof jid === 'string' && /^[\d-]{5,40}@g\.us$/.test(jid) ? jid : null);
const user = jid => String(jid ?? '').split('@')[0].split(':')[0];
/** The same member has the same code after linking again, so nothing is stored twice. `account` is HQ's id for the account. */
export const memberCode = (account, group, member) => createHmac('sha256', String(account)).update(`${group}:${member}`).digest('hex').slice(0, 20);

const number = v => (v && typeof v === 'object' && 'toNumber' in v ? v.toNumber() : Number(v));
const millis = seconds => { const n = number(seconds) * 1000; return Number.isFinite(n) && n > 0 ? n : null; };

/** WhatsApp's status posts, channels and broadcasts. Never opened. */
export const ignored = jid => typeof jid === 'string' && /@(broadcast|newsletter|bot|call)$/.test(jid);

export function translator({ tracked, self, selfLid = () => null, account = () => null, nameOf = async () => null, lookup = async () => null, normalize, clock = Date.now }) {
  const isSelf = async jid => Boolean(jid) && (digits(jid) === self() || (jid.endsWith('@lid') && ((selfLid() && user(jid) === user(selfLid())) || digits(await lookup(jid)) === self())));

  // WhatsApp increasingly names a chat by an anonymous id ("@lid"). Only a phone number can be matched to a tracked
  // contact, so a chat whose number is not known is dropped.
  async function chatOf(key) {
    const jid = key?.remoteJid;
    if (!jid || ignored(jid)) return null;
    if (jid.endsWith('@g.us')) return groupId(jid) && account() && tracked().has(jid) ? jid : null;
    let phone = digits(jid);
    if (!phone && jid.endsWith('@lid')) phone = digits(key.remoteJidAlt) ?? digits(await lookup(jid));
    return phone && phone !== self() && tracked().has(phone) ? phone : null;
  }
  /** Who wrote it, in a group. Their number is used to make the code and goes no further. */
  async function member(group, jid, alt) {
    const phone = digits(jid) ?? digits(alt) ?? digits(await lookup(jid));
    return phone || jid ? memberCode(account(), group, phone ?? user(jid)) : null;
  }
  const from = async (chat, key, m) => (groupId(chat) && !key.fromMe ? { from: await member(chat, key.participant || m?.participant, key.participantAlt) } : {});
  // WhatsApp writes a mention as @ and the person's number. HQ gets the name instead.
  async function unnumbered(text, mentions) {
    for (const j of mentions) if (text && user(j)) text = text.replaceAll(`@${user(j)}`, await isSelf(j) ? '@us' : `@${await nameOf(j) ?? 'someone'}`);
    return text;
  }

  function content(message) {
    const m = normalize(message);
    if (!m) return null;
    const type = Object.keys(m).find(k => m[k] !== null && m[k] !== undefined && !SILENT.includes(k));
    if (!type) return null;
    const v = m[type], info = v?.contextInfo;
    const reply = info?.stanzaId ? { id: info.stanzaId, participant: info.participant } : null, mentions = Array.isArray(info?.mentionedJid) ? info.mentionedJid.slice(0, 50) : [];
    if (type === 'conversation') return { text: v, media: null, reply: null, mentions };
    if (type === 'extendedTextMessage') return { text: v.text ?? '', media: null, reply, mentions };
    if (type === 'audioMessage') return { text: null, media: v.ptt ? 'voice_note' : 'audio', reply, mentions };
    return { text: v?.caption || null, media: MEDIA[type] ?? null, reply, mentions };
  }

  async function message(m) {
    const chat = await chatOf(m?.key), at = millis(m?.messageTimestamp);
    if (!chat || !at || !m.key.id) return [];
    const me = Boolean(m.key.fromMe), c = content(m.message);
    if (!c) return [];
    if (groupId(chat)) {
      const mine = c.reply ? await isSelf(c.reply.participant) : false;
      let asked = mine;
      for (const j of c.mentions) asked ||= await isSelf(j);
      return [{ t: 'message', chat, id: m.key.id, me, ...await from(chat, m.key, m), at, text: (await unnumbered(c.text, c.mentions))?.slice(0, 4096) ?? null, media: c.media,
        reply: c.reply ? { id: c.reply.id, me: mine, from: mine ? null : await member(chat, c.reply.participant) } : null,
        name: me ? null : (m.pushName || await nameOf(m.key.participant || m.participant))?.slice(0, 200) || null, asked: !me && asked }];
    }
    let reply = null;
    if (c.reply) {
      const them = digits(c.reply.participant) ?? digits(await lookup(c.reply.participant));
      if (them === chat || them === self()) reply = { id: c.reply.id, me: them === self() };
    }
    const out = [{ t: 'message', chat, id: m.key.id, me, at, text: c.text?.slice(0, 4096) ?? null, media: c.media, reply, name: me ? null : m.pushName?.slice(0, 200) || null }];
    if (me && STATUS[m.status]) out.push({ t: 'status', chat, id: m.key.id, me, at, status: STATUS[m.status] });
    return out;
  }

  async function update({ key, update: u }) {
    const chat = await chatOf(key);
    if (!chat || !key.id || !u) return [];
    const me = Boolean(key.fromMe), base = { chat, id: key.id, me, ...await from(chat, key), at: millis(u.messageTimestamp) ?? clock() };
    if (u.message === null) return [{ t: 'delete', ...base }];
    const edited = u.message?.editedMessage?.message;
    if (edited) { const c = content(edited); return c && c.text !== null ? [{ t: 'edit', ...base, text: (await unnumbered(c.text, c.mentions)).slice(0, 4096) }] : []; }
    return !groupId(chat) && me && STATUS[u.status] ? [{ t: 'status', ...base, status: STATUS[u.status] }] : [];
  }

  async function reaction({ key, reaction: r }) {
    const chat = await chatOf(key);
    if (!chat || !key.id || !r?.key) return [];
    const at = number(r.senderTimestampMs);
    return [{ t: 'reaction', chat, me: Boolean(r.key.fromMe), ...await from(chat, r.key), at: Number.isFinite(at) && at > 0 ? at : clock(), target: { id: key.id, me: Boolean(key.fromMe), ...await from(chat, key) }, emoji: r.text || null }];
  }

  const each = fn => async rows => { const out = []; for (const row of rows ?? []) out.push(...await fn(row)); return out; };
  return { messages: each(message), updates: each(update), reactions: each(reaction) };
}
