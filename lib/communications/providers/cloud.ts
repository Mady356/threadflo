import { createHmac, timingSafeEqual } from "crypto";
import type { Connection, OutboundSpec } from "../types";
import type { InboundEvent, Said, MessagingProvider, ProviderTemplate, Recipient, SendResult } from "./types";

/**
 * WhatsApp Business Platform — Cloud API adapter (official Graph API only).
 *
 * Checked against Meta's documentation in October 2026: Graph API v24.0 is the
 * latest version referenced by the WhatsApp changelog, so it is the default
 * but configurable (WHATSAPP_GRAPH_API_VERSION). Webhooks are authenticated by
 * X-Hub-Signature-256 (HMAC-SHA256 of the raw body with the app secret).
 * Since April 2026 webhooks carry business-scoped user IDs (`user_id`) and may
 * omit the phone number for users with usernames; both are kept.
 *
 * Credentials are server-only environment variables and never leave this
 * module. v1 supports one configured sending number (a Meta test number or an
 * approved live number); onboarding (Embedded Signup, existing-number
 * coexistence) is a later milestone and will plug in through
 * `accessTokenFor()`.
 */

export function graphVersion() {
  const v = (process.env.WHATSAPP_GRAPH_API_VERSION || "v24.0").trim();
  return /^v\d{2,3}\.\d$/.test(v) ? v : "v24.0";
}

const GRAPH = "https://graph.facebook.com";

export type CloudEnv = {
  accessToken: string | null;
  appSecret: string | null;
  verifyToken: string | null;
  phoneNumberId: string | null;
  wabaId: string | null;
  businessGroupId: string | null;
  mode: "meta_test" | "live";
};

export function cloudEnv(): CloudEnv {
  const s = (k: string) => process.env[k]?.trim() || null;
  return {
    accessToken: s("WHATSAPP_CLOUD_ACCESS_TOKEN"),
    appSecret: s("WHATSAPP_APP_SECRET"),
    verifyToken: s("WHATSAPP_WEBHOOK_VERIFY_TOKEN"),
    phoneNumberId: s("WHATSAPP_CLOUD_PHONE_NUMBER_ID"),
    wabaId: s("WHATSAPP_CLOUD_WABA_ID"),
    businessGroupId: s("WHATSAPP_CLOUD_BUSINESS_GROUP_ID"),
    mode: s("WHATSAPP_CLOUD_MODE") === "live" ? "live" : "meta_test",
  };
}

/** Which env pieces are present — names only, never values. */
export function cloudEnvStatus() {
  const e = cloudEnv();
  return {
    accessToken: Boolean(e.accessToken),
    appSecret: Boolean(e.appSecret),
    verifyToken: Boolean(e.verifyToken),
    phoneNumberId: Boolean(e.phoneNumberId),
    wabaId: Boolean(e.wabaId),
    businessGroupId: Boolean(e.businessGroupId),
    mode: e.mode,
  };
}

function accessTokenFor(connection: Connection): string | null {
  const e = cloudEnv();
  return e.phoneNumberId && e.phoneNumberId === connection.sender_id ? e.accessToken : null;
}

// ---------------------------------------------------------------- webhooks

export function verifyCloudSignature(rawBody: Uint8Array, header: string | null, appSecret: string) {
  if (!header || !header.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function verifyCloudChallenge(params: URLSearchParams, verifyToken: string): string | null {
  const token = params.get("hub.verify_token") || "";
  if (params.get("hub.mode") !== "subscribe" || !token) return null;
  const a = Buffer.from(token), b = Buffer.from(verifyToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const challenge = params.get("hub.challenge") || "";
  return /^[\w-]{1,200}$/.test(challenge) ? challenge : null;
}

const iso = (unixSeconds: unknown) => {
  const n = Number(unixSeconds);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString();
};
const str = (v: unknown, max = 4096) => (typeof v === "string" ? v.slice(0, max) : null);

/** What one message holds, whoever wrote it. */
function saidIn(m: any): Said {
  const type = String(m.type || "");
  return type === "text" ? { type: "text", text: str(m.text?.body) || "" }
    : type === "interactive" && (m.interactive?.button_reply || m.interactive?.list_reply)
      ? { type: "interactive", replyId: str((m.interactive.button_reply || m.interactive.list_reply).id, 200) || "", title: str((m.interactive.button_reply || m.interactive.list_reply).title, 200) || "" }
    : type === "button" ? { type: "button", payload: str(m.button?.payload, 200) || "", text: str(m.button?.text, 200) || "" }
    : ["image", "audio", "video", "document", "sticker"].includes(type) ? { type: "media", mediaType: type, caption: str(m[type]?.caption, 1000), mediaId: str(m[type]?.id, 64), fileName: str(m[type]?.filename, 200) }
    : { type: "unsupported", providerType: type.slice(0, 40) || "unknown" };
}

/** Splits a Cloud API webhook body into independent events. Unknown shapes become `unknown`, never errors. */
export function parseCloudWebhook(body: any): InboundEvent[] {
  const events: InboundEvent[] = [];
  if (!body || body.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) {
    return [{ kind: "unknown", senderId: null, reason: "not_whatsapp_business_account" }];
  }
  for (const entry of body.entry) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value || {};
      const senderId = str(value?.metadata?.phone_number_id, 64);
      if (change?.field === "smb_message_echoes" && senderId) {
        for (const m of Array.isArray(value.message_echoes) ? value.message_echoes : []) {
          const id = str(m?.id, 200), to = str(m?.to, 20);
          if (id && to) events.push({ kind: "echo", senderId, providerMessageId: id, to, timestamp: iso(m.timestamp), message: saidIn(m) });
        }
        continue;
      }
      if (change?.field !== "messages" || !senderId) {
        events.push({ kind: "unknown", senderId, reason: `field:${String(change?.field).slice(0, 40)}` });
        continue;
      }
      const contacts: any[] = Array.isArray(value.contacts) ? value.contacts : [];
      for (const m of Array.isArray(value.messages) ? value.messages : []) {
        const id = str(m?.id, 200);
        if (!id) continue;
        const contact = contacts.find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id)) || contacts[0] || {};
        const message = saidIn(m);
        events.push({
          kind: "message",
          senderId,
          providerMessageId: id,
          from: {
            phone: str(m.from, 20) || str(contact.wa_id, 20),
            userId: str(m.from_user_id, 160) || str(contact.user_id, 160),
            profileName: str(contact.profile?.name, 200),
          },
          timestamp: iso(m.timestamp),
          message,
          contextMessageId: str(m.context?.id, 200),
        });
      }
      for (const s of Array.isArray(value.statuses) ? value.statuses : []) {
        const id = str(s?.id, 200);
        const status = String(s?.status || "");
        if (!id || !["sent", "delivered", "read", "failed", "played"].includes(status)) continue;
        events.push({
          kind: "status",
          senderId,
          providerMessageId: id,
          status: status as "sent",
          timestamp: iso(s.timestamp),
          recipient: { phone: str(s.recipient_id, 20), userId: str(s.recipient_user_id, 160) },
          callbackData: str(s.biz_opaque_callback_data, 512),
          pricingCategory: str(s.pricing?.category, 40),
          errors: (Array.isArray(s.errors) ? s.errors : []).slice(0, 5).map((e: any) => ({ code: String(e?.code ?? "").slice(0, 20), title: String(e?.title ?? e?.message ?? "").slice(0, 200) })),
        });
      }
    }
  }
  return events;
}

// ---------------------------------------------------------------- sending

export function cloudMessageBody(to: Recipient, spec: Exclude<OutboundSpec, { kind: "auto" }> | Extract<OutboundSpec, { kind: "auto" }>, callbackData: string) {
  const base: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    // Phone takes precedence; BSUID (`recipient`) is used when no phone is known.
    ...(to.phone ? { to: to.phone } : { recipient: to.userId }),
    biz_opaque_callback_data: callbackData,
  };
  // "auto" is resolved to text or template before sending; treat a stray one as text.
  if (spec.kind === "text" || spec.kind === "auto") return { ...base, type: "text", text: { body: spec.body, preview_url: false } };
  if (spec.kind === "template") {
    return {
      ...base,
      type: "template",
      template: {
        name: spec.name,
        language: { code: spec.language },
        components: spec.params.length ? [{ type: "body", parameters: spec.params.map((text) => ({ type: "text", text })) }] : [],
      },
    };
  }
  if (spec.kind === "buttons") {
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: spec.body },
        action: { buttons: spec.buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
      },
    };
  }
  return {
    ...base,
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: spec.body },
      action: {
        button: spec.button.slice(0, 20),
        sections: [{ title: "Open jobs", rows: spec.rows.slice(0, 10).map((r) => ({ id: r.id, title: r.title.slice(0, 24), description: r.description?.slice(0, 72) })) }],
      },
    },
  };
}

// Documented Cloud API error codes grouped by what we should do.
const TRANSIENT = new Set(["130429", "131056", "131048", "80007", "131000", "133004", "2"]);
const PERMANENT_REASON: Record<string, string> = {
  "131047": "window_closed",
  "131026": "undeliverable",
  "131051": "unsupported_message",
  "131052": "media_download_failed",
  "131053": "media_upload_failed",
  "131008": "missing_parameter",
  "131009": "invalid_parameter",
  "131050": "recipient_stopped_marketing",
  "131031": "account_locked",
  "368": "policy_restricted",
  "190": "auth",
  "10": "permission",
  "200": "permission",
  "100": "invalid_parameter",
  "132000": "template_parameters",
  "132001": "template_missing",
  "132005": "template_text_too_long",
  "132007": "template_policy",
  "132012": "template_parameters",
  "132015": "template_paused",
  "132016": "template_disabled",
};

export function classifyCloudError(httpStatus: number, error: any): SendResult {
  const code = String(error?.code ?? httpStatus);
  const title = String(error?.error_user_title || error?.title || error?.message || `HTTP ${httpStatus}`).slice(0, 200);
  if (httpStatus === 401 || code === "190") return { ok: false, failure: "permanent", code: "auth", title };
  if (PERMANENT_REASON[code]) return { ok: false, failure: "permanent", code: PERMANENT_REASON[code], title };
  if (TRANSIENT.has(code) || httpStatus === 429 || httpStatus >= 500) return { ok: false, failure: "transient", code, title, retryAfterSeconds: httpStatus === 429 || code === "130429" ? 60 : undefined };
  return { ok: false, failure: "permanent", code, title };
}

export class CloudProvider implements MessagingProvider {
  readonly kind = "whatsapp_cloud" as const;
  constructor(private fetchImpl: typeof fetch = fetch, private timeoutMs = 15000) {}

  async send(connection: Connection, to: Recipient, spec: OutboundSpec, opts: { callbackData: string }): Promise<SendResult> {
    const token = accessTokenFor(connection);
    if (!token) return { ok: false, failure: "permanent", code: "credentials_missing", title: "WhatsApp access token is not configured for this number." };
    if (!to.phone && !to.userId) return { ok: false, failure: "permanent", code: "no_recipient", title: "Contact has no WhatsApp identity." };
    let res: Response;
    try {
      res = await this.fetchImpl(`${GRAPH}/${graphVersion()}/${encodeURIComponent(connection.sender_id)}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(cloudMessageBody(to, spec, opts.callbackData)),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      // A timeout or dropped connection after the request left us may still have been delivered.
      const name = (e as Error)?.name;
      const beforeSend = (e as any)?.cause?.code === "ECONNREFUSED" || (e as any)?.cause?.code === "ENOTFOUND";
      return beforeSend
        ? { ok: false, failure: "transient", code: "network_unreachable", title: "WhatsApp could not be reached." }
        : { ok: false, failure: "uncertain", code: name === "TimeoutError" ? "timeout" : "network_interrupted", title: "No response from WhatsApp; the message may or may not have been sent." };
    }
    const json: any = await res.json().catch(() => null);
    if (res.ok && json?.messages?.[0]?.id) return { ok: true, providerMessageId: String(json.messages[0].id) };
    if (res.ok) return { ok: false, failure: "uncertain", code: "unexpected_response", title: "WhatsApp accepted the request without a message id." };
    return classifyCloudError(res.status, json?.error);
  }

  async checkConnection(connection: Connection) {
    const token = accessTokenFor(connection);
    if (!token) return { ok: false, detail: "Access token not configured for this number." };
    try {
      const res = await this.fetchImpl(`${GRAPH}/${graphVersion()}/${encodeURIComponent(connection.sender_id)}?fields=display_phone_number,verified_name,quality_rating`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) return { ok: false, detail: String(json?.error?.message || `HTTP ${res.status}`).slice(0, 200) };
      return { ok: true, detail: "Phone number reachable through the Cloud API.", displayPhone: json?.display_phone_number ?? null, verifiedName: json?.verified_name ?? null, qualityRating: json?.quality_rating ?? null };
    } catch {
      return { ok: false, detail: "WhatsApp Cloud API could not be reached." };
    }
  }

  async listTemplates(connection: Connection): Promise<ProviderTemplate[]> {
    const token = accessTokenFor(connection);
    const waba = connection.waba_id || cloudEnv().wabaId;
    if (!token || !waba) return [];
    const res = await this.fetchImpl(`${GRAPH}/${graphVersion()}/${encodeURIComponent(waba)}/message_templates?fields=name,language,status,category,components&limit=100`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const json: any = await res.json().catch(() => null);
    if (!res.ok) throw Error(String(json?.error?.message || `HTTP ${res.status}`).slice(0, 200));
    return (json?.data || []).map((t: any) => {
      const body = (t.components || []).find((c: any) => c.type === "BODY")?.text || null;
      const count = body ? new Set(Array.from(String(body).matchAll(/\{\{(\d+)\}\}/g)).map((m) => m[1])).size : 0;
      return { name: String(t.name), language: String(t.language), status: String(t.status), category: t.category ? String(t.category) : null, parameterCount: count, bodyPreview: body ? String(body).slice(0, 500) : null };
    });
  }
}
