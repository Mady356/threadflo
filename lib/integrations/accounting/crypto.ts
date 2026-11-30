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

/**
 * Encrypt a secret for storage. Output format: v1:<iv_b64>:<tag_b64>:<cipher_b64>
 */
export function encryptSecret(plainText: string, key = getTokenEncryptionKey()): string {
  if (!key) throw new Error("ZOHO_TOKEN_ENCRYPTION_KEY is not configured");
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(payload: string, key = getTokenEncryptionKey()): string {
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

export function generateOAuthState(): string {
  return randomBytes(24).toString("base64url");
}
