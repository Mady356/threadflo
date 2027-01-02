import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { canAccessFunction } from "@/lib/function-access";
import { hired } from "@/lib/employees/hired";
import { knownFor } from "./known";
import { look, NotPossible, plan, WEEK, type Action, type AskRow, type Change, type ItemRow, type Known, type LinkRow, type Me, type Parts, type Rows, type State } from "./model";

type Actor = Pick<OperationalActor, "businessId" | "userId" | "role"> & Partial<Pick<OperationalActor, "businessGroupId">>;
const DB = () => createSupabaseAdminClient() as any;
const meOf = (a: Actor): Me => ({ id: a.userId, admin: a.role === "owner" || a.role === "admin" });
const got = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw new AuthError("WhatsApp could not be opened. Try again.", 503); return r.data as T; };
/** The same roles the forms themselves ask for. */
const canOf = (role: Actor["role"]): Parts => ({ purchase: canAccessFunction(role, "purchase_entry"), sales: canAccessFunction(role, "sales_entry"), production: canAccessFunction(role, "job_issue") });
export const ALL_PARTS: Parts = { purchase: true, production: true, sales: true };
const ITEM = "id,user_id,kind,status,person,role,phone,design_id,due_on,said_at,decided_at,data";
/** What may be read about buyers a colleague talks to. No name, phone or words: they never leave the database. */
export const FROM_STAFF = "id,user_id,design_id,topic,person_key,booked,asked_at,told_at";

export async function loadRows(actor: Actor, now: number, db = DB()): Promise<Rows> {
  const since = new Date(now - WEEK).toISOString(), old = new Date(now - 90 * 86_400_000).toISOString(), shop = (t: string, cols: string) => db.from(t).select(cols).eq("business_id", actor.businessId), mine = (t: string, cols: string) => shop(t, cols).eq("user_id", actor.userId);
  const [link, linked, chats, open, before, own, staff, designs, topics, parts] = await Promise.all([
    mine("whatsapp_links", "status,phone,code,trouble,asked_at").maybeSingle(), shop("whatsapp_links", "user_id").eq("status", "linked"), mine("whatsapp_chats", "id,name,people,role,phone,chosen").order("name").limit(2000),
    mine("whatsapp_items", ITEM).eq("status", "open").order("said_at").limit(500), mine("whatsapp_items", ITEM).neq("status", "open").gte("said_at", old).order("said_at", { ascending: false }).limit(500),
    mine("whatsapp_asks", `${FROM_STAFF},person,phone,words,wants`).gte("asked_at", since).limit(2000), shop("whatsapp_asks", FROM_STAFF).neq("user_id", actor.userId).gte("asked_at", since).limit(5000),
    shop("whatsapp_designs", "id,name,photo,posted_at,groups,reposted_at,hidden_at").order("posted_at", { ascending: false }).limit(500), shop("whatsapp_topics", "topic,decision").limit(1000), shop("business_parts", "purchase,production,sales").maybeSingle(),
  ]);
  const items = [...got<ItemRow[]>(open), ...got<ItemRow[]>(before)], asks = [...got<AskRow[]>(own), ...got<AskRow[]>(staff)], quiet = got<Rows["designs"]>(designs);
  // "Nobody asked" has to mean ever, not this week.
  const silent = quiet.filter((d) => !asks.some((a) => a.design_id === d.id)).map((d) => d.id);
  if (silent.length) asks.push(...got<AskRow[]>(await shop("whatsapp_asks", FROM_STAFF).in("design_id", silent).lt("asked_at", since).limit(5000)));
  // An order keeps the id of the record it came from, so its own table says whether it was finished.
  const approved = (kind: ItemRow["kind"]) => items.filter((i) => i.kind === kind && i.status === "approved" && (i.decided_at ?? "") >= since).map((i) => i.id), orders = approved("order"), jobs = approved("job"), found = async (table: string, ids: string[]) => (ids.length ? got<{ id: string }[]>(await shop(table, "id").in("id", ids)).map((r) => r.id) : []);
  const made = (await Promise.all([found("sales_orders", orders), found("production_orders", jobs)])).flat();
  return { can: canOf(actor.role), made, linked: got<LinkRow | null>(link)?.status === "linked", link: link.data, people: got<unknown[]>(linked).length, items, asks, designs: quiet, chats: got(chats), topics: got(topics), parts: got<Parts | null>(parts) ?? ALL_PARTS };
}

/** Storage paths become addresses that check who is asking. */
function withMedia(state: State): State {
  const url = (id: string, kind: string) => `/api/whatsapp/media/${id}?kind=${kind}`, item = <T extends State["approve"][number]>(i: T): T => ({ ...i, ...(i.photo ? { photo: url(i.id, "photo") } : {}), ...(i.voice ? { voice: { seconds: i.voice.seconds, ...(i.voice.file ? { file: url(i.id, "voice") } : {}) } } : {}) });
  const design = (d: State["designs"][number]) => ({ ...d, photo: d.photo ? url(d.id, "design") : null });
  return { ...state, approve: state.approve.map(item), answer: state.answer.map(item), promised: state.promised.map(item), finish: state.finish.map(item), people: state.people.map((p) => ({ ...p, open: p.open.map(item), promised: p.promised.map(item), before: p.before.map(item) })), more: state.more.map(design), quiet: state.quiet.map(design), designs: state.designs.map(design) };
}
export const readState = async (actor: Actor, now = Date.now(), db = DB()) => withKnown(actor, withMedia(look(await loadRows(actor, now, db), meOf(actor), now)), db);
/** Adds what the rest of the shop knows to each open message. A shop that uses WhatsApp alone has nobody to ask, and a failed look-up never hides a message. */
async function withKnown(actor: Actor, state: State, db: any): Promise<State> {
  if (!actor.businessGroupId) return state;
  const known = await knownFor(actor as Required<Actor>, [...state.approve, ...state.answer, ...state.promised], { uses: state.parts, can: canOf(actor.role) }, db).catch(() => new Map<string, Known[]>());
  const add = <T extends State["approve"][number]>(i: T): T => (known.has(i.id) ? { ...i, known: known.get(i.id) } : i);
  return known.size ? { ...state, approve: state.approve.map(add), answer: state.answer.map(add), promised: state.promised.map(add) } : state;
}

export async function act(actor: Actor, action: Action, now = Date.now(), db = DB()): Promise<State> {
  let changes: Change[];
  try { changes = plan(await loadRows(actor, now, db), meOf(actor), action, now, randomUUID); } catch (e) { if (e instanceof NotPossible) throw new AuthError(e.message, 409); throw e; }
  const me = { business_id: actor.businessId, user_id: actor.userId }, shop = { business_id: actor.businessId };
  for (const c of changes) {
    if (c.to === "items" && "add" in c) got(await db.from("whatsapp_items").insert({ ...c.add, ...me }).select("id"));
    else if (c.to === "items") { if (!got<unknown[]>(await db.from("whatsapp_items").update(c.set).match({ ...me, id: c.id, status: "open" }).select("id")).length) throw new AuthError("This was already dealt with.", 409); }
    else if (c.to === "asks") { if (c.ids.length) got(await db.from("whatsapp_asks").update(c.set).match(me).in("id", c.ids).select("id")); }
    else if (c.to === "designs") got(await db.from("whatsapp_designs").update(c.set).match({ ...shop, id: c.id }).select("id"));
    else if (c.to === "topics") got(await db.from("whatsapp_topics").upsert({ ...shop, topic: c.topic, decision: c.decision, decided_at: new Date(now).toISOString() }, { onConflict: "business_id,topic" }).select("topic"));
    else if (c.to === "parts") got(await db.from("business_parts").upsert({ ...shop, ...c.set }, { onConflict: "business_id" }).select("business_id"));
    else if (c.to === "chats") { got(await db.from("whatsapp_chats").update({ chosen: false }).match(me).select("id")); if (c.ids.length) got(await db.from("whatsapp_chats").update({ chosen: true }).match(me).in("id", c.ids).select("id")); }
    else if (c.to === "link") {
      if (!(await hired(actor.businessId, "whatsapp", db))) throw new AuthError("The WhatsApp Assistant does not work here yet.", 409);
      const old = got<{ attempt: number } | null>(await db.from("whatsapp_links").select("attempt").match(me).maybeSingle());
      got(await db.from("whatsapp_links").upsert({ ...me, status: "linking", phone: c.phone, attempt: (old?.attempt ?? 0) + 1, asked_at: new Date(now).toISOString(), code: null, trouble: null }, { onConflict: "business_id,user_id" }).select("id"));
    }
    else if (c.to === "staff") { const r = await db.rpc("whatsapp_tell_staff", { p_business: actor.businessId, p_user: actor.userId, p_design: c.design, p_since: c.since }); if (r.error) throw new AuthError("Your staff could not be told. Try again.", 503); }
    else {
      got(await db.from("whatsapp_links").update({ phone: null, code: null, trouble: null }).match(me).select("id"));
      const files = got<string[]>(await db.rpc("whatsapp_stop", { p_business: actor.businessId, p_user: actor.userId }));
      if (files.length) { const gone = await db.storage.from(EVIDENCE_BUCKET).remove(files); if (gone.error) { console.error("whatsapp stop: files left in storage", files.length); throw new AuthError("Reading has stopped and your messages are deleted. Some photos or voice notes are still being deleted. Contact Threadflo so we can confirm it.", 503); } }
    }
  }
  return readState(actor, now, db);
}

/** A photo or voice note from this person's own item, or a design the shop posted. */
export async function mediaUrl(actor: Actor, id: string, kind: string | null, db = DB()): Promise<string> {
  const own = kind === "design" ? await db.from("whatsapp_designs").select("photo").match({ business_id: actor.businessId, id }).maybeSingle() : await db.from("whatsapp_items").select("data").match({ business_id: actor.businessId, user_id: actor.userId, id }).maybeSingle();
  const row = got<any>(own), path = kind === "design" ? row?.photo : kind === "voice" ? row?.data?.voice?.file : row?.data?.photo;
  if (typeof path !== "string" || !path) throw new AuthError("Not found", 404);
  const signed = await db.storage.from(EVIDENCE_BUCKET).createSignedUrl(path, 60); if (signed.error || !signed.data?.signedUrl) throw new AuthError("Not found", 404);
  return signed.data.signedUrl;
}
/** Only for the tab bar. A missing table or row must never hide a shop's work. */
export async function partsFor(business: string, db = DB()): Promise<Parts> { const r = await db.from("business_parts").select("purchase,production,sales").eq("business_id", business).maybeSingle(); return (!r.error && r.data) || ALL_PARTS; }
