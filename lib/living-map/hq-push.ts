import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign, type KeyObject } from "node:crypto";

/**
 * Web Push for the HQ, with no dependency and no paid service: the browser's own push service delivers it.
 * RFC 8291 (message encryption, aes128gcm), RFC 8188 (the record), RFC 8292 (VAPID). The encryption is checked
 * against the RFC 8291 example in scripts/hq-notify-tests.ts.
 *
 * The key pair is the founders' own. It is read from the environment, never generated or logged here, and with no
 * valid pair nothing is sent (docs/architecture/hq-shared-worker.md, "Notifications").
 */

export type PushConfig = { publicKey: string; key: KeyObject; subject: string };
export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type PushOutcome = "sent" | "gone" | "failed";

const decode = (value: string) => Buffer.from(value, "base64url");
const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();
const url64 = /^[A-Za-z0-9_-]+$/;

// Only the browsers' own push services. HQ never posts to an address a page made up.
const services = [/^fcm\.googleapis\.com$/, /^[a-z0-9-]+\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/];

/** A subscription a browser handed over: an https address at a known push service, a P-256 point and a 16-byte secret. */
export function readPushTarget(value: unknown): PushTarget | null {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const { endpoint, p256dh, auth } = input;
  if (typeof endpoint !== "string" || endpoint.length > 1000 || typeof p256dh !== "string" || typeof auth !== "string" ||
      !url64.test(p256dh) || !url64.test(auth)) return null;
  let address: URL;
  try { address = new URL(endpoint); } catch { return null; }
  if (address.protocol !== "https:" || address.port || address.username || address.password || address.href !== endpoint ||
      !services.some(host => host.test(address.hostname))) return null;
  const point = decode(p256dh);
  if (point.length !== 65 || point[0] !== 4 || decode(auth).length !== 16) return null;
  return { endpoint, p256dh, auth };
}

/**
 * The VAPID pair from the environment, or null. Both values are base64url: the public key is the 65-byte
 * uncompressed point, the private key its 32-byte scalar. A pair that does not match is refused.
 */
export function pushConfig(env: Record<string, string | undefined> = process.env, origin = env.THREADFLO_ENGINEERING_ORIGIN ?? ""): PushConfig | null {
  const publicKey = env.THREADFLO_HQ_PUSH_PUBLIC_KEY?.trim() ?? "";
  const secret = env.THREADFLO_HQ_PUSH_PRIVATE_KEY?.trim() ?? "";
  const subject = env.THREADFLO_HQ_PUSH_SUBJECT?.trim() || origin;
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
      !/^(?:mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/[^\s]+)$/.test(subject) || subject.length > 200) return null;
  const point = decode(publicKey);
  if (point.length !== 65 || point[0] !== 4) return null;
  try {
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(decode(secret));
    if (!pair.getPublicKey().equals(point)) return null;
    const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: secret,
      x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    return { publicKey, key, subject };
  } catch { return null; }
}

/** The encrypted body. `fixed` pins the sender key and salt, for the RFC example only. */
export function encryptPush(target: Pick<PushTarget, "p256dh" | "auth">, plaintext: Buffer, fixed?: { privateKey: Buffer; salt: Buffer }) {
  if (plaintext.length > 3000) throw new Error("push_too_long");
  const sender = createECDH("prime256v1");
  if (fixed) sender.setPrivateKey(fixed.privateKey); else sender.generateKeys();
  const salt = fixed?.salt ?? randomBytes(16);
  const receiver = decode(target.p256dh);
  const point = sender.getPublicKey();
  const secret = hmac(hmac(decode(target.auth), sender.computeSecret(receiver)),
    Buffer.concat([Buffer.from("WebPush: info\0"), receiver, point, Buffer.from([1])]));
  const prk = hmac(salt, secret);
  const key = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  // One record. 0x02 marks it as the last.
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header);
  header.writeUInt32BE(4096, 16);
  header[20] = point.length;
  return Buffer.concat([header, point, sealed]);
}

/** The VAPID header: a 12-hour ES256 token for this push service only. */
export function vapidAuthorization(config: PushConfig, endpoint: string, now = Date.now()) {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = part({ typ: "JWT", alg: "ES256" }) + "." +
    part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: config.subject });
  const signature = sign("sha256", Buffer.from(body), { key: config.key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `vapid t=${body}.${signature}, k=${config.publicKey}`;
}

/**
 * One message to one browser. Never throws and never waits longer than `timeoutMs`.
 * "gone" means the push service no longer knows the subscription, so it can be forgotten.
 */
export async function sendPush(config: PushConfig, target: PushTarget, payload: string,
  { send = fetch, now = Date.now(), timeoutMs = 4000 }: { send?: typeof fetch; now?: number; timeoutMs?: number } = {}): Promise<PushOutcome> {
  try {
    const response = await send(target.endpoint, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
      headers: { authorization: vapidAuthorization(config, target.endpoint, now), "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream", ttl: "43200", urgency: "high" },
      body: new Uint8Array(encryptPush(target, Buffer.from(payload, "utf8"))),
    });
    return response.status >= 200 && response.status < 300 ? "sent" : response.status === 404 || response.status === 410 ? "gone" : "failed";
  } catch { return "failed"; }
}
