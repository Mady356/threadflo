import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

const ALGO = "aes-256-gcm";
const IV_LEN = 12;
const TAG_LEN = 16;

export function keyFromEnv(raw: string | undefined): Buffer | null {
  if (!raw || !raw.trim()) return null;
  // Accept 32-byte base64 or derive from any passphrase via SHA-256.
  try {
    const asB64 = Buffer.from(raw, "base64");
    if (asB64.length === 32) return asB64;
  } catch {
    // fall through
  }
  return createHash("sha256").update(raw).digest();
}

export function getTokenEncryptionKey(): Buffer | null {
  return keyFromEnv(process.env.ZOHO_TOKEN_ENCRYPTION_KEY);
}

export function isTokenEncryptionConfigured(): boolean {
  return Boolean(getTokenEncryptionKey());
}

const KID = /^[A-Za-z0-9._-]{1,32}$/;

/** 32-byte key only. Passphrases are not accepted for v2. */
export function generatedKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const buf = Buffer.from(raw, "base64");
  return buf.length === 32 ? buf : null;
}

export function keyRing(env: NodeJS.ProcessEnv = process.env): Map<string, Buffer> {
  const ring = new Map<string, Buffer>();
  for (const part of (env.TOKEN_ENCRYPTION_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const split = part.indexOf(":");
    const kid = split > 0 ? part.slice(0, split) : "";
    const key = generatedKey(split > 0 ? part.slice(split + 1) : "");
    if (!KID.test(kid) || !key) throw new Error("TOKEN_ENCRYPTION_KEYS entries must be kid:<32-byte base64>");
    ring.set(kid, key);
  }
  return ring;
}

function seal(plainText: string, key: Buffer, prefix: string) {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${prefix}:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

/** v2:<kid>:<iv>:<tag>:<cipher>. Used only when TOKEN_ENCRYPTION_FORMAT=v2. */
export function encryptSecretV2(plainText: string, env: NodeJS.ProcessEnv = process.env): string {
  const kid = env.TOKEN_ENCRYPTION_KEY_ID?.trim() ?? "";
  const key = keyRing(env).get(kid);
  if (!key) throw new Error("TOKEN_ENCRYPTION_FORMAT=v2 requires TOKEN_ENCRYPTION_KEY_ID and a generated TOKEN_ENCRYPTION_KEYS entry");
  return `v2:${kid}:${seal(plainText, key, "v2").split(":").slice(1).join(":")}`;
}

/**
 * Encrypt a secret for storage. Default format remains v1:<iv>:<tag>:<cipher>.
 * An explicit key always writes v1 so existing operational callers do not rewrite stored tokens.
 */
export function encryptSecret(plainText: string, key?: Buffer | null): string {
  if (key === undefined && process.env.TOKEN_ENCRYPTION_FORMAT === "v2") return encryptSecretV2(plainText);
  const resolved = key === undefined ? getTokenEncryptionKey() : key;
  if (!resolved) throw new Error("ZOHO_TOKEN_ENCRYPTION_KEY is not configured");
  return seal(plainText, resolved, "v1");
}

export function decryptSecret(payload: string, key = getTokenEncryptionKey()): string {
  if (payload.startsWith("v2:")) return decryptSecretV2(payload, key);
  if (!key) throw new Error("ZOHO_TOKEN_ENCRYPTION_KEY is not configured");
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format");
  }
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const data = Buffer.from(parts[3], "base64");
  if (iv.length !== IV_LEN || tag.length !== TAG_LEN) {
    throw new Error("Invalid encrypted secret framing");
  }
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

function decryptSecretV2(payload: string, fallback: Buffer | null): string {
  const parts = payload.split(":");
  if (parts.length !== 5 || parts[0] !== "v2" || !KID.test(parts[1])) throw new Error("Invalid encrypted secret format");
  const key = keyRing().get(parts[1]) ?? (fallback?.length === 32 ? fallback : null);
  if (!key) throw new Error("Unknown token key id");
  const iv = Buffer.from(parts[2], "base64");
  const tag = Buffer.from(parts[3], "base64");
  const data = Buffer.from(parts[4], "base64");
  if (iv.length !== IV_LEN || tag.length !== TAG_LEN) throw new Error("Invalid encrypted secret framing");
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Counts ciphertext versions. Does not decrypt and does not write. */
export function reencryptPlan(payloads: string[], env: NodeJS.ProcessEnv = process.env) {
  let v1 = 0, v2 = 0, invalid = 0;
  for (const payload of payloads) {
    if (payload.startsWith("v1:") && payload.split(":").length === 4) v1 += 1;
    else if (payload.startsWith("v2:") && payload.split(":").length === 5) v2 += 1;
    else invalid += 1;
  }
  return { v1, v2, invalid, wouldRewrite: v1, targetKeyId: env.TOKEN_ENCRYPTION_KEY_ID ?? null, writes: false as const };
}

export function generateOAuthState(): string {
  return randomBytes(24).toString("base64url");
}
