import { createHmac, timingSafeEqual } from "node:crypto";
import type { About, Kind } from "./model";
/**
 * What Meta sends when someone writes to a connected Instagram account. Meta signs every request with Threadflo's app
 * secret; nothing is read before that is checked on the exact bytes received. Payload shapes are from Meta's page on
 * Instagram messaging webhooks, read on 26 December 2026.
 */
export type Told =
  | { is: "message"; account: string; buyer: string; mid: string; at: string; /** The shop's own message, typed in Instagram or sent from Threadflo. */ own: boolean; kind: Kind; text: string; about: About | null }
  /** A person took a message back. Meta's terms say a stored copy has to go too. */
  | { is: "unsent"; account: string; buyer: string; mid: string; at: string };

/** Meta's check that the address is Threadflo's, made once when the webhook is set up. */
export function challenge(params: URLSearchParams, verifyToken: string): string | null {
  const given = params.get("hub.verify_token") ?? "", answer = params.get("hub.challenge") ?? "";
  if (!verifyToken || params.get("hub.mode") !== "subscribe" || !same(given, verifyToken) || !/^[\w-]{1,200}$/.test(answer)) return null;
  return answer;
}
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
/** True only when the bytes were signed with the app secret (X-Hub-Signature-256: sha256=...). */
export function signed(raw: Uint8Array, header: string | null, appSecret: string): boolean {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(header ?? "")?.[1];
  return Boolean(appSecret && given) && same(given!.toLowerCase(), createHmac("sha256", appSecret).update(raw).digest("hex"));
}

const ID = /^[0-9]{5,25}$/, KINDS: Record<string, Kind> = { image: "photo", video: "video", audio: "voice", file: "file", share: "share", story_mention: "story_mention", ig_reel: "reel", reel: "reel", ephemeral: "once" };
const text = (v: unknown) => (typeof v === "string" ? v : ""), link = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) && v.length <= 2000 ? v : null);
/** Meta counts time in thousandths of a second. A count in seconds is taken as that. */
const when = (v: unknown, fallback: unknown) => { const n = [v, fallback].map(Number).find((x) => Number.isFinite(x) && x > 0) ?? 0, ms = n < 100_000_000_000 ? n * 1000 : n; return ms > 0 && ms < 8_640_000_000_000 ? new Date(ms).toISOString() : null; };

/**
 * The messages in one request. Anything that is not a message to or from a buyer is left out without being kept:
 * reactions, "seen" marks, button presses, and anything this code does not know.
 */
export function messagesIn(payload: unknown): Told[] {
  const body = payload as { object?: unknown; entry?: unknown }, out: Told[] = [];
  if (body?.object !== "instagram" || !Array.isArray(body.entry)) return out;
  for (const entry of body.entry.slice(0, 1000) as { id?: unknown; time?: unknown; messaging?: unknown }[]) {
    const account = text(entry?.id);
    if (!ID.test(account) || !Array.isArray(entry.messaging)) continue;
    for (const m of entry.messaging.slice(0, 1000) as Record<string, any>[]) {
      const msg = m?.message, from = text(m?.sender?.id), to = text(m?.recipient?.id);
      if (!msg || typeof msg !== "object" || typeof msg.mid !== "string" || !msg.mid || msg.mid.length > 400) continue;
      // The shop's own message carries the shop as its sender. The other side is always the buyer.
      const own = msg.is_echo === true || from === account, buyer = own ? to : from, at = when(m.timestamp, entry.time);
      if (!ID.test(buyer) || buyer === account || !at) continue;
      if (msg.is_deleted === true) { out.push({ is: "unsent", account, buyer, mid: msg.mid, at }); continue; }
      const first = Array.isArray(msg.attachments) ? msg.attachments[0] : null, story = msg.reply_to?.story, words = text(msg.text).slice(0, 2000);
      const about: About = {};
      if (story && typeof story === "object") about.story = { id: text(story.id).slice(0, 40) || null, url: link(story.url) };
      if (first?.type === "share" && link(first.payload?.url)) about.share = link(first.payload.url)!;
      if (text(msg.referral?.ad_id)) about.ad = text(msg.referral.ad_id).slice(0, 40);
      if (text(msg.referral?.product?.id)) about.product = text(msg.referral.product.id).slice(0, 40);
      const kind: Kind = msg.is_unsupported === true ? "other" : about.story ? "story_reply" : first ? KINDS[text(first.type)] ?? "other" : words ? "text" : "other";
      out.push({ is: "message", account, buyer, mid: msg.mid, at, own, kind, text: words, about: Object.keys(about).length ? about : null });
    }
  }
  return out;
}
