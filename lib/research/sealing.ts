import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "node:crypto";
import { ResearchError } from "./contract";

/**
 * Credential envelopes, version rs2: the web tier can seal, only the worker can open.
 *   rs2.<keyId>.<ephemeral X25519 SPKI>.<iv>.<AES-256-GCM ciphertext||tag>   (base64url parts)
 * Key: HKDF-SHA256(X25519(ephemeral, recipient), salt = ephemeral SPKI || recipient SPKI).
 * Associated data binds the envelope to its purpose, tenant, subject (connection / operation / OAuth state),
 * provider and party (provider account / requester), so a ciphertext copied to another row fails authentication.
 * Key material is never logged; only key ids (a SHA-256 prefix of the public key) are.
 */
export const ENVELOPE_VERSION = "rs2";
const INFO = Buffer.from("threadflo-research-credential-rs2");

export interface Binding {
  purpose: "connection" | "operation" | "oauth" | "account_selection";
  tenantId: string;
  /** Connection id, operation id or OAuth state hash. */
  subject: string;
  provider: string;
  /** External account id (connections) or requesting researcher (operations, OAuth state). */
  party: string;
}

const spki = (k: KeyObject) => k.export({ type: "spki", format: "der" });
export const keyIdOf = (pub: KeyObject) => createHash("sha256").update(spki(pub)).digest("hex").slice(0, 16);
const aad = (b: Binding, keyId: string) =>
  Buffer.from(JSON.stringify(["threadflo-research", ENVELOPE_VERSION, b.purpose, b.tenantId, b.subject, b.provider, b.party, keyId]));
const notConfigured = (m: string) => new ResearchError(m, "credential_isolation", 503);

export function parsePublicKey(text: string | undefined): KeyObject {
  if (!text) throw notConfigured("RESEARCH_CREDENTIAL_PUBLIC_KEY is not configured");
  try {
    const k = createPublicKey({ key: Buffer.from(text, "base64"), format: "der", type: "spki" });
    if (k.asymmetricKeyType === "x25519") return k;
  } catch { /* fall through */ }
  throw notConfigured("RESEARCH_CREDENTIAL_PUBLIC_KEY must be a base64 X25519 SPKI public key");
}

/** Worker only. Comma-separated base64 PKCS#8 X25519 keys; the first is current, the rest are kept for rotation. */
export function parsePrivateKeys(text: string | undefined): { current: string; keys: Map<string, KeyObject> } {
  if (!text) throw notConfigured("RESEARCH_CREDENTIAL_PRIVATE_KEYS is not configured (worker only)");
  const keys = new Map<string, KeyObject>();
  let current = "";
  for (const part of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    let k: KeyObject;
    try { k = createPrivateKey({ key: Buffer.from(part, "base64"), format: "der", type: "pkcs8" }); } catch { throw notConfigured("RESEARCH_CREDENTIAL_PRIVATE_KEYS contains an unreadable key"); }
    if (k.asymmetricKeyType !== "x25519") throw notConfigured("RESEARCH_CREDENTIAL_PRIVATE_KEYS must contain X25519 keys");
    const id = keyIdOf(createPublicKey(k));
    current ||= id;
    keys.set(id, k);
  }
  if (!current) throw notConfigured("RESEARCH_CREDENTIAL_PRIVATE_KEYS is empty");
  return { current, keys };
}

export const webPublicKey = () => parsePublicKey(process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY);
export const workerKeys = () => parsePrivateKeys(process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS);
/** The worker seals with the public half of its current private key. */
export const workerPublicKey = (keys = workerKeys()) => createPublicKey(keys.keys.get(keys.current)!);

export function seal(value: Record<string, string>, binding: Binding, recipient: KeyObject = webPublicKey()): string {
  const keyId = keyIdOf(recipient);
  const eph = generateKeyPairSync("x25519");
  const ephDer = spki(eph.publicKey);
  const key = Buffer.from(hkdfSync("sha256", diffieHellman({ privateKey: eph.privateKey, publicKey: recipient }), Buffer.concat([ephDer, spki(recipient)]), INFO, 32));
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(aad(binding, keyId));
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final(), c.getAuthTag()]);
  return [ENVELOPE_VERSION, keyId, ephDer.toString("base64url"), iv.toString("base64url"), body.toString("base64url")].join(".");
}

export const envelopeKeyId = (envelope: string) => (envelope.startsWith(`${ENVELOPE_VERSION}.`) ? envelope.split(".")[1] : null);

/** Fails closed on unknown versions, unknown keys, tampering and any binding mismatch. Errors never include the envelope. */
export function open(envelope: string, binding: Binding, keys = workerKeys()): Record<string, string> {
  const fail = () => new ResearchError("stored credentials could not be authenticated for this connection", "credential_unreadable", 409);
  const parts = String(envelope ?? "").split(".");
  if (parts.length !== 5 || parts[0] !== ENVELOPE_VERSION) throw fail();
  const [, keyId, ephText, ivText, bodyText] = parts;
  const priv = keys.keys.get(keyId);
  if (!priv) throw fail();
  try {
    const ephDer = Buffer.from(ephText, "base64url");
    const eph = createPublicKey({ key: ephDer, format: "der", type: "spki" });
    const key = Buffer.from(hkdfSync("sha256", diffieHellman({ privateKey: priv, publicKey: eph }), Buffer.concat([ephDer, spki(createPublicKey(priv))]), INFO, 32));
    const body = Buffer.from(bodyText, "base64url");
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64url"));
    d.setAAD(aad(binding, keyId));
    d.setAuthTag(body.subarray(body.length - 16));
    const out = JSON.parse(Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString("utf8"));
    if (!out || typeof out !== "object" || Array.isArray(out)) throw new Error();
    return out;
  } catch { throw fail(); }
}

/** For `research:admin keygen`. The caller writes the private key to a 0600 file; it is never printed. */
export function generateSealingKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return { keyId: keyIdOf(publicKey), publicKey: spki(publicKey).toString("base64"), privateKey: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64") };
}

export const connectionBinding = (c: { id: string; tenant_id: string; provider: string; external_account_id: string }): Binding =>
  ({ purpose: "connection", tenantId: c.tenant_id, subject: c.id, provider: c.provider, party: c.external_account_id });
export const operationBinding = (o: { id: string; tenant_id: string; provider: string; requested_by: string }): Binding =>
  ({ purpose: "operation", tenantId: o.tenant_id, subject: o.id, provider: o.provider, party: o.requested_by });
export const oauthBinding = (s: { state_hash: string; tenant_id: string; provider: string; researcher_id: string }): Binding =>
  ({ purpose: "oauth", tenantId: s.tenant_id, subject: s.state_hash, provider: s.provider, party: s.researcher_id });
export const accountSelectionBinding = (s: { id: string; tenant_id: string; provider: string; researcher_id: string }): Binding =>
  ({ purpose: "account_selection", tenantId: s.tenant_id, subject: s.id, provider: s.provider, party: s.researcher_id });
