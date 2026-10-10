import { TEMPLATE_SUGGESTIONS } from "../copy";
import type { Connection, OutboundSpec } from "../types";
import type { MessagingProvider, ProviderTemplate, Recipient, SendResult } from "./types";

/**
 * Deterministic local provider for development and automated tests.
 * Nothing leaves the machine. Connections using it are labelled
 * "Local test provider" everywhere and never shown as WhatsApp-connected.
 *
 * Tests can script outcomes (`script.push("timeout")`) and read what would
 * have been sent from `sent`.
 */

export type LocalOutcome = "ok" | "timeout" | "unavailable" | "permanent" | "window_closed";

type LocalState = { script: LocalOutcome[]; sent: { connectionId: string; to: Recipient; spec: OutboundSpec; callbackData: string; providerMessageId: string }[] };
const state = ((globalThis as any).__threadfloLocalProvider ||= { script: [], sent: [] }) as LocalState;

export const localProvider = {
  script: state.script,
  sent: state.sent,
  reset() {
    state.script.length = 0;
    state.sent.length = 0;
  },
};

export class LocalTestProvider implements MessagingProvider {
  readonly kind = "local_test" as const;

  async send(connection: Connection, to: Recipient, spec: OutboundSpec, opts: { callbackData: string }): Promise<SendResult> {
    const outcome = state.script.shift() || "ok";
    if (outcome === "unavailable") return { ok: false, failure: "transient", code: "network_unreachable", title: "Local provider unavailable (scripted)." };
    if (outcome === "permanent") return { ok: false, failure: "permanent", code: "undeliverable", title: "Local provider rejected the recipient (scripted)." };
    if (outcome === "window_closed") return { ok: false, failure: "permanent", code: "window_closed", title: "Outside the 24-hour window (scripted)." };
    const providerMessageId = `wamid.local.${opts.callbackData}.${state.sent.length + 1}`;
    state.sent.push({ connectionId: connection.id, to, spec, callbackData: opts.callbackData, providerMessageId });
    // Scripted timeout: the "provider" received it but we never heard back.
    if (outcome === "timeout") return { ok: false, failure: "uncertain", code: "timeout", title: "No response (scripted timeout after submission)." };
    return { ok: true, providerMessageId };
  }

  async checkConnection() {
    return { ok: true, detail: "Local test provider — messages stay on this computer and are not sent to WhatsApp.", displayPhone: "Local test number", verifiedName: null, qualityRating: null };
  }

  async listTemplates(): Promise<ProviderTemplate[]> {
    return Object.values(TEMPLATE_SUGGESTIONS).map((t) => ({
      name: t.name,
      language: "en",
      status: "APPROVED",
      category: t.category,
      parameterCount: t.parameters,
      bodyPreview: t.body,
    }));
  }
}
