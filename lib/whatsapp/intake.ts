/**
 * Messages on their way in, from WhatsApp's own service for businesses. A chat nobody chose leaves only its name and
 * number. The database decides that in the same step that stores (whatsapp_take), so there is no moment in between.
 */
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { InboundEvent, Said } from "@/lib/communications/providers/types";
import { whatsappShops } from "./release";

const words = (m: Said) => (m.type === "text" ? m.text : m.type === "interactive" ? m.title : m.type === "button" ? m.text : m.type === "media" ? m.caption : null);
const kind = (m: Said) => (m.type === "text" || m.type === "interactive" || m.type === "button" ? "text" : m.type !== "media" ? "other" : m.mediaType === "image" ? "photo" : m.mediaType === "audio" ? "voice" : ["document", "video"].includes(m.mediaType) ? "file" : "other");
const phoneOf = (e: InboundEvent) => { const p = (e.kind === "echo" ? e.to : e.kind === "message" ? e.from.phone : null)?.replace(/^\+/, ""); return p && /^[1-9]\d{7,14}$/.test(p) ? p : null; };

/** Returns what the job messages may still see. Without a named business, everything, and the database is not asked. */
export async function takeMessages(events: InboundEvent[], db: any = null, shops = whatsappShops()): Promise<InboundEvent[]> {
  const isTalk = (e: InboundEvent): e is Extract<InboundEvent, { kind: "message" | "echo" }> => e.kind === "message" || e.kind === "echo";
  if (!shops.length || !events.some(isTalk)) return events;
  db ??= createSupabaseAdminClient();
  const left = new Set(events);
  for (const sender of new Set(events.filter(isTalk).map((e) => e.senderId))) {
    const talk = events.filter(isTalk).filter((e) => e.senderId === sender);
    const messages = talk.flatMap((e) => { const phone = phoneOf(e); return phone ? [{ id: e.providerMessageId, phone, name: e.kind === "message" ? e.from.profileName : null, me: e.kind === "echo", kind: kind(e.message), body: words(e.message)?.replaceAll("\u0000", "") ?? null, at: e.timestamp }] : []; });
    const { data, error } = await db.rpc("whatsapp_take", { p_sender: sender, p_released: shops, p_messages: messages });
    if (error) throw Error("WhatsApp storage unavailable"); // not acknowledged, so Meta sends it again
    if (!data) continue;
    for (const e of talk) if (e.kind === "echo" || !data.pass.includes(e.providerMessageId)) left.delete(e);
  }
  return events.filter((e) => left.has(e));
}
