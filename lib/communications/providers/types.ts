import type { Connection, OutboundSpec } from "../types";

/** One normalised event from a provider webhook. */
export type InboundEvent =
  | {
      kind: "message";
      senderId: string; // receiving business number (Cloud: phone_number_id)
      providerMessageId: string;
      from: { phone: string | null; userId: string | null; profileName: string | null };
      timestamp: string;
      message:
        | { type: "text"; text: string }
        | { type: "interactive"; replyId: string; title: string }
        | { type: "button"; payload: string; text: string }
        | { type: "media"; mediaType: string; caption: string | null; mediaId?: string | null; fileName?: string | null }
        | { type: "unsupported"; providerType: string };
      contextMessageId: string | null;
    }
  | {
      kind: "status";
      senderId: string;
      providerMessageId: string;
      status: "sent" | "delivered" | "read" | "failed" | "played";
      timestamp: string;
      recipient: { phone: string | null; userId: string | null };
      callbackData: string | null;
      pricingCategory: string | null;
      errors: { code: string; title: string }[];
    }
  | { kind: "unknown"; senderId: string | null; reason: string };

export type SendResult =
  | { ok: true; providerMessageId: string }
  | {
      ok: false;
      // transient: safe to retry; permanent: don't retry; uncertain: may have been sent — never auto-resend.
      failure: "transient" | "permanent" | "uncertain";
      code: string;
      title: string;
      retryAfterSeconds?: number;
    };

export type ProviderTemplate = { name: string; language: string; status: string; category: string | null; parameterCount: number; bodyPreview: string | null };

export type Recipient = { phone: string | null; userId: string | null };

export interface MessagingProvider {
  readonly kind: Connection["provider"];
  send(connection: Connection, to: Recipient, spec: OutboundSpec, opts: { callbackData: string }): Promise<SendResult>;
  checkConnection(connection: Connection): Promise<{ ok: boolean; detail: string; displayPhone?: string | null; verifiedName?: string | null; qualityRating?: string | null }>;
  listTemplates(connection: Connection): Promise<ProviderTemplate[]>;
}
