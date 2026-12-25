// One encrypted file for the other founder: the chosen chats, their photos and voice notes, and what the reader made
// of them. People's phone numbers are left out. It opens only with the passphrase, which travels separately.
import { createCipheriv, createDecipheriv, randomBytes, randomInt, scryptSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

const MAGIC = Buffer.from('TFLAB1\n');
const lock = (pass, salt) => scryptSync(pass.normalize('NFKC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
// Read aloud over a call: no letters or digits that sound or look alike.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const passphrase = () => Array.from({ length: 5 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
const tidy = pass => String(pass).toUpperCase().replace(/[^A-Z0-9]/g, '');

export function seal(pack, pass) {
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', lock(tidy(pass), salt), iv);
  c.setAAD(MAGIC);
  const body = Buffer.concat([c.update(gzipSync(JSON.stringify(pack))), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

export function open(file, pass) {
  if (!Buffer.isBuffer(file) || file.length < MAGIC.length + 44 || !file.subarray(0, MAGIC.length).equals(MAGIC)) throw Error('This is not a link test file.');
  const at = MAGIC.length, d = createDecipheriv('aes-256-gcm', lock(tidy(pass), file.subarray(at, at + 16)), file.subarray(at + 16, at + 28));
  d.setAAD(MAGIC); d.setAuthTag(file.subarray(at + 28, at + 44));
  try { return JSON.parse(gunzipSync(Buffer.concat([d.update(file.subarray(at + 44)), d.final()]), { maxOutputLength: 1_500_000_000 })); }
  catch { throw Error('That passphrase does not open this file.'); }
}
