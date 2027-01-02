/**
 * What the program that holds the WhatsApp links (whatsapp-link/) may ask of the app. It has no way into the database: it
 * learns which numbers to hold and which chats were chosen, and hands in messages. The database checks the choice again in
 * the same step that stores them (whatsapp_take), so a chat nobody chose leaves only its name and number.
 */
import { timingSafeEqual, createHash } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError } from "@/lib/server/auth";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { readChats } from "./read";
import { whatsappShops } from "./release";

const sha = (v: string) => createHash("sha256").update(v).digest();
/** Off until a secret of 32 characters or more is set. */
export function fromLinker(header: string | null, secret = process.env.THREADFLO_WHATSAPP_LINK_SECRET?.trim() ?? "") { return secret.length >= 32 && header !== null && timingSafeEqual(sha(header), sha(`Bearer ${secret}`)); }

const bad = () => new AuthError("Not understood", 400), UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, KEY = /^([1-9]\d{7,14}|[\d-]{5,40}@g\.us)$/, PHONE = /^[1-9]\d{7,14}$/;
const uuid = (v: unknown) => { if (typeof v !== "string" || !UUID.test(v)) throw bad(); return v; };
const words = (v: unknown, most: number) => (typeof v === "string" ? v.replaceAll("\u0000", "").slice(0, most) : null);
const got = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw new AuthError("Storage unavailable", 503); return r.data as T; };
type Link = { id: string; business_id: string; user_id: string; status: string; phone: string | null; attempt: number };

export async function linker(body: any, { db = createSupabaseAdminClient() as any, shops = whatsappShops(), read = readChats }: { db?: any; shops?: string[]; read?: typeof readChats } = {}): Promise<object> {
  if (!body || typeof body !== "object") throw bad();
  const cols = "id,business_id,user_id,status,phone,attempt";

  if (body.do === "poll") {
    const held: string[] = Array.isArray(body.held) ? body.held.slice(0, 500).map(uuid) : [];
    const staff = shops.length ? got<{ business_id: string }[]>(await db.from("business_employees").select("business_id").eq("employee", "whatsapp").is("let_go_at", null).in("business_id", shops)).map((r) => r.business_id) : [];
    const links = staff.length ? got<Link[]>(await db.from("whatsapp_links").select(cols).in("business_id", staff).in("status", ["linking", "linked"]).limit(500)) : [];
    const chats = links.length ? got<{ business_id: string; user_id: string; key: string }[]>(await db.from("whatsapp_chats").select("business_id,user_id,key").in("business_id", staff).eq("chosen", true).limit(5000)) : [];
    // Only a link its owner ended is undone on the phone. One that is merely paused, or unknown because of a wrong setting here, is left alone.
    const ended = held.length ? got<{ id: string; status: string }[]>(await db.from("whatsapp_links").select("id,status").in("id", held)) : [];
    return { run: links.filter((l) => l.phone).map((l) => ({ id: l.id, phone: l.phone, attempt: l.attempt, first: l.status === "linking", chosen: chats.filter((c) => c.business_id === l.business_id && c.user_id === l.user_id).map((c) => c.key) })), gone: ended.filter((l) => l.status === "off").map((l) => l.id) };
  }

  if (body.do === "report") {
    const id = uuid(body.link), set = body.state === "code" && /^[A-Z0-9]{8}$/.test(body.code) ? { code: body.code } : body.state === "linked" ? { status: "linked", code: null, trouble: null, linked_at: new Date().toISOString() }
      : (body.state === "dropped" || body.state === "failed") && /^[a-z_]{2,40}$/.test(body.trouble) ? { status: body.state === "failed" ? "off" : "dropped", code: null, trouble: body.trouble, stopped_at: new Date().toISOString() } : null;
    if (!set || !Number.isInteger(body.attempt)) throw bad();
    // An answer to an older try, or to one its owner cancelled, changes nothing.
    return { ok: got<unknown[]>(await db.from("whatsapp_links").update(set).match({ id, attempt: body.attempt }).in("status", ["linking", "linked"]).select("id")).length === 1 };
  }

  if (body.do === "take") {
    const chats = (Array.isArray(body.chats) ? body.chats.slice(0, 2000) : []).filter((c: any) => KEY.test(c?.key)).map((c: any) => ({ key: c.key, name: words(c.name, 200), people: Number.isInteger(c.people) && c.people > 0 ? c.people : null }));
    const messages = (Array.isArray(body.messages) ? body.messages.slice(0, 200) : []).filter((m: any) => KEY.test(m?.chat) && typeof m.id === "string" && m.id && m.id.length <= 200 && (m.gone === true || m.edit === true || (["text", "photo", "voice", "file", "other"].includes(m.kind) && !Number.isNaN(Date.parse(m.at)))))
      .map((m: any) => ({ chat: m.chat, id: m.id, me: m.me === true, gone: m.gone === true, edit: m.edit === true, kind: m.kind ?? null, body: words(m.body, 4096), at: m.at ?? null, who: words(m.who, 200), who_phone: PHONE.test(m.who_phone ?? "") ? m.who_phone : null, reply_to: words(m.reply_to, 200), file: /^[0-9a-f]{64}$/.test(m.file ?? "") ? m.file : null }));
    const kept = got<number | null>(await db.rpc("whatsapp_take", { p_link: uuid(body.link), p_released: shops, p_chats: chats, p_messages: messages }));
    return { working: kept !== null, kept: kept ?? 0 };
  }

  // The shop's own photo, from a group it posted in. Everyone in the shop may see it, so it is kept once for the shop.
  if (body.do === "photo") {
    const file = typeof body.file === "string" && /^[0-9a-f]{64}$/.test(body.file) ? body.file : null, data = typeof body.data === "string" ? Buffer.from(body.data, "base64") : null;
    if (!file || !data || data.length > 3_000_000 || data[0] !== 0xff || data[1] !== 0xd8) throw bad();
    const link = shops.length ? got<Link | null>(await db.from("whatsapp_links").select(cols).eq("id", uuid(body.link)).eq("status", "linked").in("business_id", shops).maybeSingle()) : null;
    const design = link && got<{ id: string; photo: string | null } | null>(await db.from("whatsapp_designs").select("id,photo").match({ business_id: link.business_id, file_key: file }).maybeSingle());
    if (!link || !design || design.photo) return { ok: false };
    const path = `${link.business_id}/whatsapp/designs/${design.id}.jpg`, up = await db.storage.from(EVIDENCE_BUCKET).upload(path, data, { contentType: "image/jpeg", upsert: true }); if (up.error) throw new AuthError("Storage unavailable", 503);
    got(await db.from("whatsapp_designs").update({ photo: path }).eq("id", design.id).select("id")); return { ok: true };
  }

  if (body.do === "read") return { read: await read() };
  throw bad();
}
