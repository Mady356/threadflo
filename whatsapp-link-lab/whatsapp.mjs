// The only file that touches Baileys. It hands back a reading surface: events, a linking code, who is linked, and
// closing or unlinking. The socket itself, which could send, never leaves this function.
import makeWASocket, { BufferJSON, downloadMediaMessage, initAuthCreds, normalizeMessageContent, proto } from 'baileys';
import { ignored, ownNumber } from '../hq-whatsapp-mac/wire.mjs';

export { normalizeMessageContent as normalize };
export const authParts = { BufferJSON, initAuthCreds, proto };

// Baileys logs message contents and numbers at some levels. Nothing is logged.
const silent = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child: () => silent };

export function options(auth) {
  return {
    auth, logger: silent,
    browser: ['Threadflo test', 'Chrome', '1.0.0'], // how it appears under Linked devices: by its real name
    markOnlineOnConnect: false,                     // the phone keeps its notifications, and nobody sees it "online"
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => true,
    shouldIgnoreJid: ignored,
    enableRecentMessageCache: false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  };
}

/** A photo or voice note, fetched from WhatsApp's file servers. Without the socket, so the phone is never asked to upload an old one again. */
export const download = message => downloadMediaMessage(message, 'buffer', {});

export function connect({ auth, on, make = makeWASocket }) {
  const sock = make(options(auth));
  const names = { 'connection.update': 'connection', 'creds.update': 'creds', 'messaging-history.set': 'history', 'messages.upsert': 'messages', 'messages.update': 'updates', 'messages.reaction': 'reactions',
    'chats.upsert': 'chats', 'chats.update': 'chats', 'contacts.upsert': 'contacts', 'contacts.update': 'contacts', 'groups.upsert': 'groups', 'groups.update': 'groups' };
  for (const [event, name] of Object.entries(names)) sock.ev.on(event, value => on(name, value));
  return Object.freeze({
    self: () => ownNumber(sock.user?.id ?? auth.creds.me?.id),
    selfLid: () => sock.user?.lid ?? auth.creds.me?.lid ?? null,
    lookup: lid => (lid ? sock.signalRepository.lidMapping.getPNForLID(lid) : Promise.resolve(null)),
    /** The 8 characters the owner types on their phone, under Linked devices > Link with phone number. */
    code: phone => sock.requestPairingCode(phone),
    close: () => sock.end(undefined),
    unlink: () => sock.logout(),
  });
}
