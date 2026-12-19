import { createHmac, timingSafeEqual } from "node:crypto";

/** Tenant-scoped party key. The same address in two businesses does not match. */
export function partyKey(tenantKey: Uint8Array, kind: "email" | "phone", normalized: string): string {
  if (tenantKey.byteLength < 32) throw new Error("tenant_key_too_short");
  if (kind === "email") {
    if (normalized !== normalized.trim().toLowerCase() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) {
      throw new Error("email_not_normalized");
    }
  } else if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error("phone_not_normalized");
  }
  const digest = createHmac("sha256", tenantKey).update(`tf-party:v1\0${kind}\0${normalized}`).digest("hex");
  return `tf1.${digest}`;
}

export function partyKeysEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type FieldClass = "identifier" | "commercial" | "sensitive" | "withheld_by_default";

export const FIELD_CLASSES: Record<string, FieldClass> = {
  external_id: "identifier",
  sku: "commercial",
  amount_minor: "commercial",
  email: "sensitive",
  phone: "sensitive",
  party_key: "identifier",
  payment_instrument: "withheld_by_default",
  address: "sensitive",
};
