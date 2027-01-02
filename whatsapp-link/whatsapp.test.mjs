// The real Baileys library, with no network: what the made-up WhatsApp in scripts/employees/employees.test.ts stands for.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authState, Vault } from '../hq-whatsapp-mac/vault.mjs';
import { authParts, connect, normalize, options } from './whatsapp.mjs';

test('links under its real name, never looks online, and hands back nothing that can send', t => {
  const dir = mkdtempSync(join(tmpdir(), 'link-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const auth = authState(new Vault(dir, Buffer.alloc(32, 7)), authParts), heard = [];
  assert.equal(auth.state.creds.registered, false); // what person.mjs goes by to tell "never linked" from "dropped"
  const o = options(auth.state); assert.deepEqual([o.browser[0], o.markOnlineOnConnect, o.syncFullHistory], ['Threadflo', false, false]); assert.ok(o.shouldIgnoreJid('status@broadcast'));
  const on = {}, sock = { ev: { on: (n, f) => { on[n] = f; } }, user: { id: '919000000000:3@s.whatsapp.net' }, signalRepository: { lidMapping: { getPNForLID: async () => null } }, sendMessage() {}, end() {}, logout: async () => {}, requestPairingCode: async () => 'ABCD2345' };
  const c = connect({ auth: auth.state, on: (n, v) => heard.push([n, v]), make: () => sock });
  assert.deepEqual(Object.keys(c).sort(), ['close', 'code', 'lookup', 'self', 'selfLid', 'unlink']); assert.equal(c.self(), '919000000000');
  on['messages.upsert']({ messages: [] }); assert.deepEqual(heard, [['messages', { messages: [] }]]);
});
test('a photo keeps its fingerprint through a disappearing message', () => {
  const fileSha256 = Buffer.alloc(32, 5); assert.equal(normalize({ ephemeralMessage: { message: { imageMessage: { caption: 'x', fileSha256 } } } }).imageMessage.fileSha256, fileSha256);
});
