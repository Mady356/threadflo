import { createHash, randomInt } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { InboundEvent } from "./providers/types";
import { cloudEnv, graphVersion } from "./providers/cloud";

/**
 * Forward a bill to Threadflo on WhatsApp. One Threadflo number serves every shop through Meta's official API, so a
 * shop links nothing and risks nothing. The phone a bill comes from decides whose draft it becomes: a person links
 * their phone once, by sending a code their own signed-in app shows them.
 *
 * It only makes drafts. It never records a purchase, and it answers only the person who wrote.
 */
type Message = Extract<InboundEvent, { kind: "message" }>;
export type BillItem = { message_id: string; phone: string; media_id: string | null; media_type: string | null; file_name: string | null; code_hash: string | null; status: string; attempts: number };
export type BillSender = { phone: string; business_id: string; user_id: string; entity_id: string };
export type BillDraft = { draftId: string; read: boolean };

export function billInboxEnv() {
  const s = (k: string) => process.env[k]?.trim() || null, e = cloudEnv(), number = s("WHATSAPP_BILLS_NUMBER")?.replace(/\D/g, "") ?? null;
  const id = s("WHATSAPP_BILLS_PHONE_NUMBER_ID"), token = s("WHATSAPP_BILLS_ACCESS_TOKEN") ?? e.accessToken;
  // The shops' own number and the bills number must stay apart: one decides the shop by receiver, the other by sender.
  return id && id !== e.phoneNumberId && token && number && e.appSecret ? { id, token, number } : null;
}
export const billInboxOn = () => billInboxEnv() !== null;

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE = /\bTF-([A-HJKMNP-Z2-9]{8})\b/;
const hashed = (code: string) => createHash("sha256").update(`bill-inbox:${code}`).digest("hex");
export const newLinkCode = () => { const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join(""); return { code: `TF-${code}`, hash: hashed(code) }; };
/** The same message always makes the same draft, so a retry can never make a second one. */
export function idFor(messageId: string, what: "draft" | "reading") {
  const h = createHash("sha256").update(`bill-inbox:${what}:${messageId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const isBillEvent = (e: InboundEvent) => { const env = billInboxEnv(); return Boolean(env) && "senderId" in e && e.senderId === env!.id; };

/** Keeps what is needed to fetch the file, and nothing the person wrote. */
export async function recordBillMessages(events: InboundEvent[], db = createSupabaseAdminClient()) {
  const rows = events.filter((e): e is Message => e.kind === "message" && /^[1-9]\d{7,14}$/.test(e.from.phone ?? "")).map((e) => {
    const m = e.message, code = m.type === "text" ? CODE.exec(m.text.toUpperCase())?.[1] : undefined;
    return { message_id: e.providerMessageId, phone: e.from.phone!, code_hash: code ? hashed(code) : null,
      media_id: m.type === "media" ? m.mediaId ?? null : null, media_type: m.type === "media" ? m.mediaType : null, file_name: m.type === "media" ? m.fileName?.slice(0, 120) ?? null : null };
  });
  if (!rows.length) return 0;
  const { error } = await db.from("bill_inbox_items").upsert(rows, { onConflict: "message_id", ignoreDuplicates: true });
  if (error) throw Error("Bill inbox storage unavailable"); // not acknowledged, so Meta sends it again
  return rows.length;
}

const TYPES: Record<string, [string, number[]]> = { "image/jpeg": ["jpg", [0xff, 0xd8, 0xff]], "image/png": ["png", [0x89, 0x50, 0x4e, 0x47]], "image/webp": ["webp", [0x52, 0x49, 0x46, 0x46]], "application/pdf": ["pdf", [0x25, 0x50, 0x44, 0x46]] };
/** From the bytes, never from what the sender's phone called it. */
export const fileType = (bytes: Buffer) => Object.entries(TYPES).find(([mime, [, magic]]) => magic.every((b, i) => bytes[i] === b) && (mime !== "image/webp" || bytes.toString("latin1", 8, 12) === "WEBP"))?.[0] ?? null;
const LARGEST = 25 * 1024 * 1024;

export async function fetchMedia(mediaId: string, http: typeof fetch = fetch): Promise<Buffer> {
  const { token } = billInboxEnv()!;
  if (!/^\d{5,40}$/.test(mediaId)) throw Error("media_unavailable");
  const headers = { Authorization: `Bearer ${token}` }, about = await http(`https://graph.facebook.com/${graphVersion()}/${mediaId}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (!about.ok) throw Error("media_unavailable");
  const info = await about.json() as { url?: string; file_size?: number }, url = new URL(String(info.url));
  // The token goes only to Meta.
  if (url.protocol !== "https:" || !/(^|\.)(fbsbx|fbcdn|facebook|whatsapp)\.(com|net)$/.test(url.hostname)) throw Error("media_unavailable");
  if (Number(info.file_size) > LARGEST) throw Error("too_large");
  const file = await http(url, { headers, redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (!file.ok) throw Error("media_unavailable");
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!bytes.length || bytes.length > LARGEST) throw Error("too_large");
  return bytes;
}

async function answer(phone: string, body: string, http: typeof fetch) {
  const env = billInboxEnv();
  if (!env) return;
  // A reply that fails is not worth losing the draft over.
  await http(`https://graph.facebook.com/${graphVersion()}/${env.id}/messages`, { method: "POST", signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${env.token}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: "text", text: { body, preview_url: false } }) }).then((r) => { if (!r.ok) console.error("[bill-inbox] reply refused", { status: r.status }); }).catch(() => console.error("[bill-inbox] reply failed"));
}

const app = () => (process.env.NEXT_PUBLIC_THREADFLO_APP_URL || "https://app.threadflo.in").replace(/\/$/, "");
export const SAY = {
  linked: "This phone is linked to Threadflo. Forward a supplier's bill here as a photo or PDF, one bill at a time, and it becomes a draft purchase for you to check.",
  badCode: "That code has expired or was already used. In Threadflo, open Connections, then Forward bills, for a new one.",
  unknown: "This phone isn't linked to Threadflo yet. In the Threadflo app, open Connections, then Forward bills.",
  notBill: "Send one supplier's bill as a photo or PDF. Threadflo can't read other messages here.",
  tooLarge: "That file is over 25 MB. Send a smaller photo or PDF of the bill.",
  noAccess: "Your Threadflo account can't add purchases for this shop any more. Ask the owner.",
  full: "That's 60 bills today, the most this number takes from one phone. Add the rest in the app.",
  again: "That bill didn't come through. Please forward it again, or add it in the app.",
  ready: (id: string) => `Your bill is read. Check the draft and record it: ${app()}/purchase/purchase-entry?draft=${id}`,
  unread: (id: string) => `Your bill is saved as a draft, but it couldn't be read. Open it to fill it in: ${app()}/purchase/purchase-entry?draft=${id}`,
};

type Deps = { db?: ReturnType<typeof createSupabaseAdminClient>; http?: typeof fetch; draft?: (sender: BillSender, item: BillItem, file: { bytes: Buffer; mime: string; name: string }) => Promise<BillDraft> };

export async function processBillItems(limit = 2, deps: Deps = {}) {
  if (!billInboxOn()) return 0;
  const db = deps.db ?? createSupabaseAdminClient(), http = deps.http ?? fetch, draft = deps.draft ?? (await import("./bill-draft")).draftFromBill;
  const { data, error } = await db.rpc("claim_bill_items", { p_limit: limit });
  if (error) throw Error("Bill inbox storage unavailable");
  const items = (data ?? []) as BillItem[];
  for (const item of items) {
    const done = async (status: string, more: Record<string, unknown> = {}) => { await db.from("bill_inbox_items").update({ status, ...more }).eq("message_id", item.message_id); };
    const refuse = async (reason: string, words: string) => { await done("refused", { reason }); await answer(item.phone, words, http); };
    try {
      if (item.code_hash) {
        const linked = await db.rpc("link_bill_sender", { p_code_hash: item.code_hash, p_phone: item.phone });
        if (linked.error) throw Error("storage");
        if (!linked.data) { await refuse("code", SAY.badCode); continue; }
        await done("linked", linked.data as Record<string, unknown>); await answer(item.phone, SAY.linked, http); continue;
      }
      const { data: sender, error: failed } = await db.from("bill_inbox_senders").select("*").eq("phone", item.phone).maybeSingle();
      if (failed) throw Error("storage");
      const day = new Date(Date.now() - 86_400_000).toISOString();
      const recent = async (reason?: string) => { let q = db.from("bill_inbox_items").select("message_id", { count: "exact", head: true }).eq("phone", item.phone).gte("received_at", day); if (reason) q = q.eq("reason", reason); return (await q).count ?? 0; };
      if (!sender) {
        // Said once a day, so a wrong number or a prankster never starts a conversation.
        const said = await recent("not_linked"); await done("refused", { reason: "not_linked" });
        if (!said) await answer(item.phone, SAY.unknown, http);
        continue;
      }
      if (!item.media_id || !["image", "document"].includes(item.media_type ?? "")) {
        // "Thanks" and a thumbs-up need no answer every time.
        const said = await recent("not_a_bill"); await done("refused", { reason: "not_a_bill" });
        if (!said) await answer(item.phone, SAY.notBill, http);
        continue;
      }
      if (await recent() > 60) { await refuse("daily_limit", SAY.full); continue; }
      const bytes = await fetchMedia(item.media_id, http), mime = fileType(bytes);
      if (!mime) { await refuse("file_type", SAY.notBill); continue; }
      const made = await draft(sender as BillSender, item, { bytes, mime, name: item.file_name || `WhatsApp bill.${TYPES[mime][0]}` });
      await done(made.read ? "drafted" : "unread", { business_id: sender.business_id, user_id: sender.user_id, draft_id: made.draftId, reason: null });
      await answer(item.phone, made.read ? SAY.ready(made.draftId) : SAY.unread(made.draftId), http);
    } catch (e) {
      const reason = e instanceof Error && ["media_unavailable", "too_large", "no_access", "storage"].includes(e.message) ? e.message : "failed";
      console.error("[bill-inbox]", { reason, attempt: item.attempts }); // never a number, a name or a word of the message
      if (reason === "too_large") await refuse(reason, SAY.tooLarge);
      else if (reason === "no_access") await refuse(reason, SAY.noAccess);
      else if (item.attempts >= 3) { await done("failed", { reason }); await answer(item.phone, SAY.again, http); }
      else await done("received", { reason });
    }
  }
  return items.length;
}

/** After Meta has its answer: works through what is waiting, tries a stumble again, and stops before the server does. */
export async function drainBillInbox(work = () => processBillItems(), wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), now = Date.now) {
  const stop = now() + 110_000;
  while (now() < stop && (await work())) await wait(2_000);
}

export type BillSetup = { on: boolean; phones: { id: string; ends: string; linkedAt: string }[] };
const reference = (phone: string) => createHash("sha256").update(`bill-inbox:phone:${phone}`).digest("hex").slice(0, 16);
export async function billSetup(actor: { businessId: string; userId: string }, db = createSupabaseAdminClient()): Promise<BillSetup> {
  if (!billInboxOn()) return { on: false, phones: [] };
  const { data, error } = await db.from("bill_inbox_senders").select("phone,linked_at").eq("business_id", actor.businessId).eq("user_id", actor.userId).order("linked_at");
  if (error) throw Error("Bill inbox storage unavailable");
  return { on: true, phones: (data ?? []).map((r) => ({ id: reference(r.phone), ends: r.phone.slice(-4), linkedAt: r.linked_at })) };
}
export async function startLink(actor: { businessId: string; userId: string }, entity: string, db = createSupabaseAdminClient()) {
  const { code, hash } = newLinkCode();
  const { error } = await db.from("bill_inbox_codes").insert({ code_hash: hash, business_id: actor.businessId, user_id: actor.userId, entity_id: entity, expires_at: new Date(Date.now() + 30 * 60_000).toISOString() });
  if (error) throw Error("Bill inbox storage unavailable");
  const { number } = billInboxEnv()!;
  return { code, number: `+${number}`, href: `https://wa.me/${number}?text=${encodeURIComponent(`Link this phone to Threadflo: ${code}`)}` };
}
export async function unlinkPhone(actor: { businessId: string; userId: string }, id: string, db = createSupabaseAdminClient()) {
  const { data, error } = await db.from("bill_inbox_senders").select("phone").eq("business_id", actor.businessId).eq("user_id", actor.userId);
  const row = data?.find((r) => reference(r.phone) === id);
  if (error || !row) return false;
  return !(await db.from("bill_inbox_senders").delete().eq("phone", row.phone).eq("business_id", actor.businessId).eq("user_id", actor.userId)).error;
}
