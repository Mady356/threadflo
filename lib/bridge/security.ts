import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import { decryptSecret, encryptSecret } from "@/lib/integrations/accounting/crypto";

/**
 * Bridge device security.
 *
 *  - Pairing codes: short-lived (10 min), single-use, only their hash is stored.
 *  - Device secret: 256-bit random, shown to the agent once, stored by the agent
 *    in the OS keychain; the server keeps only sha256(secret).
 *  - Access tokens: 15-minute HMAC-signed tokens bound to device id, business id
 *    and the device's token_version. Every agent request also re-reads the
 *    device row, so revoking a device takes effect immediately.
 *  - Connector credentials: AES-256-GCM with BRIDGE_SECRET_ENCRYPTION_KEY.
 */

export const PAIRING_TTL_MS = 10 * 60 * 1000;
export const ACCESS_TOKEN_TTL_S = 15 * 60;
export const MAX_PAIRING_ATTEMPTS = 5;

// No 0/O, 1/I/L: codes are read aloud and typed by hand.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

let devSigningSecret: Buffer | null = null;

function signingSecret(): Buffer {
  const raw = process.env.BRIDGE_TOKEN_SECRET?.trim();
  if (raw && raw.length >= 32) return createHash("sha256").update(raw).digest();
  if (process.env.NODE_ENV === "production") {
    throw new Error("BRIDGE_TOKEN_SECRET (32+ characters) is required in production.");
  }
  devSigningSecret ??= randomBytes(32);
  return devSigningSecret;
}

const b64url = (buf: Buffer) => buf.toString("base64url");
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function generatePairingCode(): string {
  const pick = () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  const part = () => `${pick()}${pick()}${pick()}`;
  return `TF-${part()}-${part()}`;
}

/** Accepts "tf 829 441", "TF829441", "TF-829-441"; returns canonical form or null. */
export function normalizePairingCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^TF/, "");
  if (compact.length !== 6) return null;
  if (!compact.split("").every((c) => CODE_ALPHABET.includes(c))) return null;
  return `TF-${compact.slice(0, 3)}-${compact.slice(3)}`;
}

export function hashPairingCode(code: string): string {
  return createHmac("sha256", signingSecret()).update(`pair:${code}`).digest("hex");
}

export function generateDeviceSecret(): string {
  return `tfd_${b64url(randomBytes(32))}`;
}

export function hashDeviceSecret(secret: string): string {
  return sha256(`device:${secret}`);
}

export function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

export type DeviceTokenClaims = { v: 1; sub: string; biz: string; tv: number; iat: number; exp: number };

export function issueAccessToken(device: { id: string; business_id: string; token_version: number }, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const claims: DeviceTokenClaims = { v: 1, sub: device.id, biz: device.business_id, tv: device.token_version, iat, exp: iat + ACCESS_TOKEN_TTL_S };
  const body = b64url(Buffer.from(JSON.stringify(claims)));
  const sig = b64url(createHmac("sha256", signingSecret()).update(`bridge.v1.${body}`).digest());
  return { token: `tfb.${body}.${sig}`, expiresAt: new Date(claims.exp * 1000).toISOString() };
}

export function verifyAccessToken(token: string, now = Date.now()): DeviceTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "tfb") return null;
  const expected = createHmac("sha256", signingSecret()).update(`bridge.v1.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as DeviceTokenClaims;
    if (claims.v !== 1 || typeof claims.sub !== "string" || typeof claims.biz !== "string") return null;
    if (claims.exp * 1000 < now) return null;
    return claims;
  } catch {
    return null;
  }
}

function encryptionKey(): Buffer | null {
  const raw = process.env.BRIDGE_SECRET_ENCRYPTION_KEY?.trim();
  if (raw) {
    const asB64 = Buffer.from(raw, "base64");
    return asB64.length === 32 ? asB64 : createHash("sha256").update(raw).digest();
  }
  if (process.env.NODE_ENV === "production") return null;
  return createHash("sha256").update("threadflo-bridge-development-only").digest();
}

export function sealConnectorSecret(secret: Record<string, string>): string {
  const key = encryptionKey();
  if (!key) throw new Error("BRIDGE_SECRET_ENCRYPTION_KEY is required to store connector credentials.");
  return encryptSecret(JSON.stringify(secret), key);
}

export function openConnectorSecret(ciphertext: string | null): Record<string, string> | null {
  if (!ciphertext) return null;
  const key = encryptionKey();
  if (!key) return null;
  try {
    return JSON.parse(decryptSecret(ciphertext, key)) as Record<string, string>;
  } catch {
    return null;
  }
}

/**
 * Agent local_http targets are limited to loopback and private networks so a
 * compromised cloud account can't turn a Bridge into a general proxy. The agent
 * applies the same rule independently.
 */
export function isPrivateHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (h === "localhost" || h === "::1") return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return /^[a-z0-9-]+$/.test(h); // single-label LAN hostnames (e.g. "WAREHOUSE-PC")
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([m[1], m[2], m[3], m[4]].some((p) => Number(p) > 255)) return false;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}
