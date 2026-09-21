import { createHmac, timingSafeEqual } from "crypto";
import { AccountingError } from "@/lib/integrations/accounting/errors";

/**
 * Zoho Books webhook signature verification foundation.
 * Rejects unverified payloads; does not mutate Satvaseekr operational state in V1.
 */
export function verifyZohoWebhookSignature(input: {
  rawBody: string | Buffer;
  signatureHeader: string | null;
  secret?: string | null;
}): boolean {
  const secret = input.secret ?? process.env.ZOHO_WEBHOOK_SECRET ?? "";
  if (!secret) {
    // Without a configured secret, reject in production; allow explicit skip only when unset in tests.
    if (process.env.NODE_ENV === "production") return false;
    return false;
  }
  if (!input.signatureHeader) return false;

  const expected = createHmac("sha256", secret).update(input.rawBody).digest("hex");
  const received = input.signatureHeader.replace(/^sha256=/i, "").trim();
  try {
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(received, "hex");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function assertZohoWebhookSignature(input: {
  rawBody: string | Buffer;
  signatureHeader: string | null;
  secret?: string | null;
}) {
  if (!verifyZohoWebhookSignature(input)) {
    throw new AccountingError("Invalid Zoho webhook signature", {
      code: "webhook_signature_invalid",
      retryable: false,
      status: 401,
    });
  }
}
