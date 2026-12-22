// Turns what Baileys reports into the small events HQ accepts, for tracked 1:1 chats only. Everything else ends here.
const STATUS = { 0: 'failed', 1: 'pending', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'played' };
const MEDIA = { imageMessage: 'image', videoMessage: 'video', ptvMessage: 'video', documentMessage: 'document', stickerMessage: 'other' };
// Not something a person said: key exchange, reactions, edits and votes, which arrive as their own events or not at all.
const SILENT = ['protocolMessage', 'reactionMessage', 'encReactionMessage', 'senderKeyDistributionMessage', 'pollUpdateMessage', 'keepInChatMessage', 'pinInChatMessage', 'messageContextInfo', 'secretEncryptedMessage'];

const digits = jid => { const m = /^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/.exec(jid ?? ''); return m ? m[1] : null; };
/** The account's own number, from Baileys' "19095550100:12@s.whatsapp.net". */
export const ownNumber = digits;
const number = v => (v && typeof v === 'object' && 'toNumber' in v ? v.toNumber() : Number(v));
const millis = seconds => { const n = number(seconds) * 1000; return Number.isFinite(n) && n > 0 ? n : null; };

/** WhatsApp's groups, status posts, channels and broadcasts. Never opened. */
export const ignored = jid => typeof jid === 'string' && /@(g\.us|broadcast|newsletter|bot|call)$/.test(jid);

export function translator({ tracked, self, lookup = async () => null, normalize, clock = Date.now }) {
  // WhatsApp increasingly names a chat by an anonymous id ("@lid"). Only a phone number can be matched to a tracked
  // contact, so a chat whose number is not known is dropped.
  async function chatOf(key) {
    const jid = key?.remoteJid;
    if (!jid || ignored(jid)) return null;
    let phone = digits(jid);
    if (!phone && jid.endsWith('@lid')) phone = digits(key.remoteJidAlt) ?? digits(await lookup(jid));
    return phone && tracked().has(phone) ? phone : null;
  }

  function content(message) {
    const m = normalize(message);
    if (!m) return null;
    const type = Object.keys(m).find(k => m[k] !== null && m[k] !== undefined && !SILENT.includes(k));
    if (!type) return null;
    const v = m[type], info = v?.contextInfo;
    const reply = info?.stanzaId ? { id: info.stanzaId, participant: info.participant } : null;
    if (type === 'conversation') return { text: v, media: null, reply: null };
    if (type === 'extendedTextMessage') return { text: v.text ?? '', media: null, reply };
    if (type === 'audioMessage') return { text: null, media: v.ptt ? 'voice_note' : 'audio', reply };
    return { text: v?.caption || null, media: MEDIA[type] ?? null, reply };
  }

  async function message(m) {
    const chat = await chatOf(m?.key), at = millis(m?.messageTimestamp);
    if (!chat || !at || !m.key.id) return [];
    const me = Boolean(m.key.fromMe), c = content(m.message);
    if (!c) return [];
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
    const me = Boolean(key.fromMe), base = { chat, id: key.id, me, at: millis(u.messageTimestamp) ?? clock() };
    if (u.message === null) return [{ t: 'delete', ...base }];
    const edited = u.message?.editedMessage?.message;
    if (edited) { const c = content(edited); return c && c.text !== null ? [{ t: 'edit', ...base, text: c.text.slice(0, 4096) }] : []; }
    return me && STATUS[u.status] ? [{ t: 'status', ...base, status: STATUS[u.status] }] : [];
  }

  async function reaction({ key, reaction: r }) {
    const chat = await chatOf(key);
    if (!chat || !key.id || !r?.key) return [];
    const at = number(r.senderTimestampMs);
    return [{ t: 'reaction', chat, me: Boolean(r.key.fromMe), at: Number.isFinite(at) && at > 0 ? at : clock(), target: { id: key.id, me: Boolean(key.fromMe) }, emoji: r.text || null }];
  }

  const each = fn => async rows => { const out = []; for (const row of rows ?? []) out.push(...await fn(row)); return out; };
  return { messages: each(message), updates: each(update), reactions: each(reaction) };
}
