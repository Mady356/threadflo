/**
 * The WhatsApp part, as rules with no database or screen in them. `look` turns stored rows into what one person sees;
 * `plan` turns one tap into the changes to store. The live app and the sample both run through here.
 */
export type Role = "buyer" | "supplier" | "karigar";
export type Kind = "purchase" | "order" | "job" | "answer" | "promise_to_us" | "promise_by_us";
/** `key` marks the numbers a total is worked out from. No value: nobody said it. */
export type Field = { label: string; value: string | null; key?: "quantity" | "rate" | "total" };
export type Line = { who: string; text: string; me?: boolean };
/** `part` is the area of the shop that knew it. */
export type Known = { part: keyof Parts; text: string };
export type ItemData = {
  title: string; source: "chat" | "message" | "voice_note" | "bill" | "demand"; fields?: Field[]; lines?: Line[]; reply?: string;
  photo?: string; voice?: { file?: string; seconds: number }; heard?: string; check?: string; question?: string;
  /** Threadflo could not read or open these messages, so the person has to. */
  unopened?: true;
  /** The garment or fabric, in plain words, for looking it up. */
  about?: string;
  /** What the rest of the shop knows about this, worked out each time it is opened and never stored. */
  known?: Known[];
  /** What Threadflo first wrote, kept when a person corrected it. */
  first?: Field[]; wrong?: true;
  /** Its draft is waiting in Purchase, which lists its own unfinished purchases. */
  placed?: true;
};
export type ItemRow = { id: string; user_id: string; kind: Kind; status: "open" | "approved" | "done" | "dismissed"; person: string; role: Role | null; phone: string | null; design_id: string | null; due_on: string | null; said_at: string; decided_at: string | null; data: ItemData };
export type AskRow = { id: string; user_id: string; design_id: string | null; topic: string | null; person_key: string; booked: boolean; asked_at: string; told_at: string | null; person?: string | null; phone?: string | null; words?: string | null; wants?: string | null };
export type DesignRow = { id: string; name: string; photo: string | null; posted_at: string; groups: number; reposted_at: string | null; hidden_at: string | null };
export type ChatRow = { id: string; name: string; people: number | null; role: Role | null; phone: string | null; chosen: boolean };
export type Parts = { purchase: boolean; production: boolean; sales: boolean };
/** `items` and `chats` are this person's only. `asks` from others carry no person, phone or words. */
/** A person's own number, on its way to being linked or cut off again. The code is what they type on their phone. */
export type LinkRow = { status: "off" | "linking" | "linked" | "dropped"; phone: string | null; code: string | null; trouble: string | null; asked_at: string | null };
export type Link = { step: "start" | "waiting" | "code" | "linked"; phone: string | null; code: string | null; trouble: string | null };
export type Rows = { linked: boolean; link?: LinkRow | null; people: number; items: ItemRow[]; asks: AskRow[]; designs: DesignRow[]; chats: ChatRow[]; topics: { topic: string; decision: "stock" | "no" }[]; parts: Parts;
  /** The parts this person's role lets them make records in, and which of their records already became an order. */ can: Parts; made: string[] };
export type Me = { id: string; admin: boolean };

export type Item = Omit<ItemRow, "user_id" | "data"> & ItemData;
export type Buyer = { id: string; name: string; phone: string | null; words: string | null; wants: string | null; asked: string };
export type Design = { id: string; name: string; photo: string | null; asked: number; booked: number; waiting: number; mine: Buyer[]; staff: number; days: number; groups: number; reposted: string | null };
export type Topic = { name: string; buyers: number; latest: string; mine: Buyer[]; staff: number; planned: boolean };
export type Person = { key: string; name: string; role: Role; phone: string | null; line: string; open: Item[]; promised: Item[]; before: Item[] };
export type State = {
  linked: boolean; link: Link; reading: number; inShop: number; admin: boolean; today: string; parts: Parts; chats: ChatRow[];
  approve: Item[]; answer: Item[]; promised: Item[]; /** Approved, and still to be finished as a purchase, order or job in a part the shop uses. */ finish: Item[]; people: Person[]; more: Design[]; topics: Topic[]; quiet: Design[];
  /** Every design still shown, so a page stays open after its last buyer is told. */
  designs: Design[]; sees: { orders: number; promises: number; designs: number };
};
export type Action =
  | { do: "approve"; id: string; fields?: Field[] } | { do: "wrong" | "dismiss" | "done" | "later"; id: string }
  | { do: "make" | "back" | "keep" | "repost" | "hide"; design: string } | { do: "told"; ask: string }
  | { do: "topic"; topic: string; decision: "stock" | "no" } | { do: "chats"; ids: string[] } | { do: "part"; part: keyof Parts; on: boolean } | { do: "stop" } | { do: "link"; phone: string };
export type Change =
  | { to: "items"; id: string; set: Partial<ItemRow> } | { to: "items"; add: ItemRow } | { to: "asks"; ids: string[]; set: Partial<AskRow> }
  | { to: "designs"; id: string; set: Partial<DesignRow> } | { to: "topics"; topic: string; decision: "stock" | "no" }
  | { to: "chats"; ids: string[] } | { to: "parts"; set: Parts } | { to: "staff"; design: string; since: string } | { to: "stop" } | { to: "link"; phone: string };
export class NotPossible extends Error {}

const DAY = 86_400_000, ZONE = "Asia/Kolkata";
export const WEEK = 7 * DAY;
/** The date in the shop. */
export const dayOf = (at: number | string) => new Date(at).toLocaleDateString("en-CA", { timeZone: ZONE });
const daysApart = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
export const daysAgo = (at: string, now: number) => Math.max(0, daysApart(dayOf(at), dayOf(now)));
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const agoText = (at: string, now: number) => { const d = daysAgo(at, now); return d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`; };
export const dueText = (due: string, today: string) => { const d = daysApart(due, today); return d === 0 ? "Due today" : d === 1 ? "Due yesterday" : d > 1 ? `Due ${d} days ago` : d === -1 ? "Tomorrow" : new Date(due).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }); };
export const waitText = (at: string, now: number) => { const d = daysAgo(at, now); return d === 0 ? "Asked today" : `Waiting ${some(d, "day")}`; };
export const firstName = (name: string) => name.trim().split(/\s+/)[0];
export const totalOf = (item: { fields?: Field[] }) => item.fields?.find((f) => f.key === "total")?.value ?? null;
/** Where each kind of record is finished. */
export const PART_OF = { purchase: "purchase", order: "sales", job: "production" } as const satisfies Record<string, keyof Parts>;
export const isRecord = (kind: Kind): kind is keyof typeof PART_OF => kind in PART_OF;

const numberIn = (text: string | null | undefined) => { const m = text?.replaceAll(",", "").match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
/** The total again, when the record has one quantity and one rate. Otherwise the fields as they are. */
export function workOut(fields: Field[]): Field[] {
  const only = (key: Field["key"]) => { const found = fields.filter((f) => f.key === key); return found.length === 1 ? numberIn(found[0].value) : null; };
  const quantity = only("quantity"), rate = only("rate");
  if (quantity === null || rate === null || !fields.some((f) => f.key === "total")) return fields;
  return fields.map((f) => (f.key === "total" ? { ...f, value: `₹${(Math.round(quantity * rate * 100) / 100).toLocaleString("en-IN")}` } : f));
}

const buyers = (asks: AskRow[]) => new Set(asks.map((a) => a.person_key)).size;
/** One line per buyer: their latest question. */
function latest(asks: AskRow[]) { const by = new Map<string, AskRow>(); for (const a of asks) { const b = by.get(a.person_key); if (!b || a.asked_at > b.asked_at) by.set(a.person_key, a); } return [...by.values()].sort((a, b) => b.asked_at.localeCompare(a.asked_at)); }
const buyer = (a: AskRow, now: number): Buyer => ({ id: a.id, name: a.person || "A buyer", phone: a.phone ?? null, words: a.words ?? null, wants: a.wants ?? null, asked: agoText(a.asked_at, now) });
/** Buyers only a worker talks to: counted, never named. */
const throughStaff = (asks: AskRow[], me: string) => { const mine = new Set(asks.filter((a) => a.user_id === me).map((a) => a.person_key)); return buyers(asks.filter((a) => !mine.has(a.person_key))); };

const TROUBLE: Record<string, string> = {
  logged_out: "Your WhatsApp was disconnected from Threadflo. Link it again to carry on.",
  restricted: "WhatsApp refused to connect this number. Look for a warning in WhatsApp on your phone, and talk to Threadflo before you try again.",
  wrong_number: "A different phone was linked, so it was removed and nothing was kept. Use the phone with the number you typed.",
  code_refused: "WhatsApp would not give a code. Wait an hour before you try again.",
  code_expired: "That code ran out. Ask for a new one.",
  outdated: "Threadflo needs an update before it can link to WhatsApp. We are on it.",
};
function linkOf({ linked, link }: Rows): Link {
  const step = linked || link?.status === "linked" ? "linked" : link?.status === "linking" ? (link.code ? "code" : "waiting") : "start";
  return { step, phone: link?.phone ?? null, code: step === "code" ? link!.code : null, trouble: step === "start" && link?.trouble ? TROUBLE[link.trouble] ?? "The link to WhatsApp stopped. Try linking again." : null };
}
/** After a refusal, trying again straight away makes things worse for the number. */
const WAIT: Record<string, number> = { restricted: 7 * DAY, code_refused: DAY / 24 };
/** "98000 00001" and "+91 98000 00001" are the same Indian number. Null when it is not a full number. */
export function fullPhone(typed: unknown): string | null {
  const raw = typeof typed === "string" ? typed.trim() : "", d = raw.replace(/\D/g, "").replace(/^0+/, "");
  const full = !raw.startsWith("+") && d.length === 10 ? `91${d}` : d; return /^[1-9]\d{9,14}$/.test(full) ? full : null;
}

export function look(rows: Rows, me: Me, now: number): State {
  const today = dayOf(now), since = new Date(now - WEEK).toISOString();
  const items = rows.items.filter((i) => i.user_id === me.id).map(({ user_id: _user, data, ...row }): Item => ({ ...row, ...data }));
  const open = items.filter((i) => i.status === "open").sort((a, b) => a.said_at.localeCompare(b.said_at));
  const promises = open.filter((i) => i.kind.startsWith("promise")).sort((a, b) => (a.due_on ?? "").localeCompare(b.due_on ?? ""));
  const asks = rows.asks.filter((a) => a.asked_at >= since);

  const designs = rows.designs.filter((d) => !d.hidden_at).map((d): Design => {
    const all = asks.filter((a) => a.design_id === d.id), bookedBy = new Set(all.filter((a) => a.booked).map((a) => a.person_key)), waiting = all.filter((a) => !bookedBy.has(a.person_key) && !a.told_at);
    return { id: d.id, name: d.name, photo: d.photo, asked: buyers(all), booked: bookedBy.size, waiting: buyers(waiting), mine: latest(waiting.filter((a) => a.user_id === me.id)).map((a) => buyer(a, now)), staff: throughStaff(waiting, me.id), days: daysAgo(d.reposted_at ?? d.posted_at, now), groups: d.groups, reposted: d.reposted_at };
  });
  const everAsked = new Set(rows.asks.map((a) => a.design_id)), topics = new Map<string, AskRow[]>();
  for (const a of asks) if (a.topic) topics.set(a.topic, [...(topics.get(a.topic) ?? []), a]);
  const decided = new Map(rows.topics.map((t) => [t.topic, t.decision]));

  const people = new Map<string, Person>(), add = (name: string, role: Role | null, phone: string | null) => {
    if (!role) return undefined; const key = `${role}:${name.toLowerCase()}`;
    if (!people.has(key)) people.set(key, { key, name, role, phone, line: "Nothing open", open: [], promised: [], before: [] });
    const p = people.get(key)!; p.phone ??= phone; return p;
  };
  for (const c of rows.chats) if (c.chosen && c.people === null) add(c.name, c.role, c.phone);
  for (const i of items) { const p = add(i.person, i.role, i.phone); if (!p) continue; if (i.status === "approved") p.before.push(i); else if (i.status === "open") (i.kind.startsWith("promise") ? p.promised : p.open).push(i); }
  for (const p of people.values()) {
    p.before.sort((a, b) => b.said_at.localeCompare(a.said_at));
    const record = p.open.find((i) => isRecord(i.kind)), asked = p.open.find((i) => i.kind === "answer"), promise = p.promised[0];
    const same = record ? p.open.filter((i) => i.kind === record.kind).length : 0;
    p.line = record ? `${some(same, record.kind)} to approve` : asked ? waitText(asked.said_at, now) : promise ? (promise.due_on ? (promise.due_on > today ? `Promised for ${dueText(promise.due_on, today).replace("Tomorrow", "tomorrow")}` : dueText(promise.due_on, today)) : "Promised") : "Nothing open";
  }
  const rank = (p: Person) => (p.open.length ? 0 : p.promised.length ? 1 : 2);

  const week = items.filter((i) => i.said_at >= since), made = new Set(rows.made);
  // A week on Home is enough: after that it was finished somewhere else, or was not needed.
  const finish = items.filter((i) => i.status === "approved" && isRecord(i.kind) && rows.parts[PART_OF[i.kind]] && rows.can[PART_OF[i.kind]] && !i.placed && !made.has(i.id) && (i.decided_at ?? "") >= since).sort((a, b) => a.decided_at!.localeCompare(b.decided_at!));
  return {
    linked: rows.linked, link: linkOf(rows), reading: rows.chats.filter((c) => c.chosen).length, inShop: rows.people, admin: me.admin, today, parts: rows.parts, chats: rows.chats, designs,
    approve: open.filter((i) => isRecord(i.kind)), answer: open.filter((i) => i.kind === "answer"),
    // A promise stays out of sight until its day.
    promised: promises.filter((i) => !i.due_on || i.due_on <= today), finish,
    people: [...people.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)),
    more: designs.filter((d) => d.asked > 0).sort((a, b) => b.waiting - a.waiting || b.asked - a.asked),
    topics: [...topics].filter(([name]) => decided.get(name) !== "no").map(([name, list]): Topic => { const l = latest(list); return { name, buyers: l.length, latest: agoText(l[0].asked_at, now), mine: l.filter((a) => a.user_id === me.id).map((a) => buyer(a, now)), staff: throughStaff(list, me.id), planned: decided.get(name) === "stock" }; }).sort((a, b) => b.buyers - a.buyers),
    quiet: designs.filter((d) => !everAsked.has(d.id) && d.days >= 7).sort((a, b) => b.days - a.days),
    sees: { orders: week.filter((i) => i.kind === "order" && i.status !== "dismissed").length, promises: week.filter((i) => i.kind.startsWith("promise") && i.status !== "dismissed").length, designs: new Set(asks.filter((a) => a.user_id === me.id && a.design_id).map((a) => a.design_id)).size },
  };
}

const clean = (fields: unknown): Field[] => {
  if (!Array.isArray(fields) || fields.length > 40) throw new NotPossible("That could not be saved. Check what you changed.");
  return fields.map((f) => ({ label: String(f?.label ?? "").slice(0, 60), value: typeof f?.value === "string" && f.value.trim() ? f.value.trim().slice(0, 200) : null, ...(["quantity", "rate", "total"].includes(f?.key) ? { key: f.key } : {}) }));
};
const plural = (n: number, name: string) => `${n} ${name.toLowerCase()}${n === 1 || /s$/i.test(name) ? "" : "s"}`;

/** What one tap changes. Throws NotPossible, in words for the person, when it no longer applies. */
export function plan(rows: Rows, me: Me, act: Action, now: number, id: () => string): Change[] {
  const at = new Date(now).toISOString(), state = look(rows, me, now);
  if ("id" in act) {
    const row = rows.items.find((i) => i.id === act.id && i.user_id === me.id && i.status === "open");
    if (!row) throw new NotPossible("This was already dealt with.");
    const end = (status: ItemRow["status"], data = row.data): Change[] => [{ to: "items", id: row.id, set: { status, decided_at: at, data } }];
    if (act.do === "approve") {
      if (!isRecord(row.kind)) throw new NotPossible("This has nothing to approve.");
      if (!act.fields) return end("approved");
      const before = row.data.fields ?? [], after = clean(act.fields);
      if (after.length !== before.length || after.some((f, i) => f.label !== before[i].label)) throw new NotPossible("This changed since you opened it. Go back and open it again.");
      const fields = workOut(after.map((f, i) => ({ ...before[i], value: f.value }))), changed = fields.some((f, i) => f.value !== before[i].value);
      const karigar = row.kind === "job" ? fields.find((f) => f.label === "Karigar")?.value : null;
      return [{ to: "items", id: row.id, set: { status: "approved", decided_at: at, data: changed ? { ...row.data, fields, first: before } : row.data, ...(karigar && karigar !== row.person ? { person: karigar, role: "karigar", phone: null } : {}) } }];
    }
    if (act.do === "wrong") return end("dismissed", { ...row.data, wrong: true });
    if (act.do === "dismiss") return end("dismissed");
    if (act.do === "done") return end("done");
    return [{ to: "items", id: row.id, set: { due_on: dayOf(now + DAY) } }];
  }
  if ("design" in act) {
    const design = state.designs.find((d) => d.id === act.design); if (!design) throw new NotPossible("This design is no longer here.");
    const waiting = rows.asks.filter((a) => a.user_id === me.id && a.design_id === design.id && !a.told_at && !a.booked);
    if (act.do === "repost") return [{ to: "designs", id: design.id, set: { reposted_at: at } }];
    if (act.do === "hide") return [{ to: "designs", id: design.id, set: { hidden_at: at } }];
    if (act.do === "back") return [{ to: "staff", design: design.id, since: new Date(now - WEEK).toISOString() }];
    if (act.do === "keep") return [...design.mine.map((b): Change => ({ to: "items", add: { id: id(), user_id: me.id, kind: "answer", status: "open", person: b.name, role: "buyer", phone: b.phone, design_id: design.id, due_on: null, said_at: at, decided_at: null,
      data: { source: "demand", title: `Tell ${firstName(b.name)} the ${design.name.toLowerCase()} is back`, reply: backText(design.name), ...(b.words ? { lines: [{ who: b.name, text: b.words }] } : {}) } } })), { to: "asks", ids: waiting.map((a) => a.id), set: { told_at: at } }];
    const open = rows.items.find((i) => i.user_id === me.id && i.kind === "job" && i.status === "open" && i.design_id === design.id);
    if (open) return [];
    if (!design.waiting) throw new NotPossible("Nobody is waiting for this now.");
    // The last job for this design, if this person approved one here. Nothing is guessed without it.
    const last = rows.items.filter((i) => i.user_id === me.id && i.kind === "job" && i.status === "approved" && i.design_id === design.id).sort((a, b) => b.said_at.localeCompare(a.said_at))[0], rate = last?.data.fields?.find((f) => f.key === "rate")?.value;
    return [{ to: "items", add: { id: id(), user_id: me.id, kind: "job", status: "open", person: last?.person ?? "Karigar not chosen", role: last ? "karigar" : null, phone: last?.phone ?? null, design_id: design.id, due_on: null, said_at: at, decided_at: null,
      data: { source: "demand", title: `${last ? `Job for ${firstName(last.person)}` : "New job"}: ${plural(design.waiting, design.name)}`, check: `${some(design.waiting, "buyer")} waiting${design.booked ? `, after ${design.booked} booked in chat` : ""}. Check your stock first.`,
        fields: [{ label: "Pieces", value: String(design.waiting), key: "quantity" }, { label: "Karigar", value: last?.person ?? null }, { label: "Rate", value: rate ?? null, key: "rate" }, { label: "Due", value: null }] } } }];
  }
  if (act.do === "told") {
    const ask = rows.asks.find((a) => a.id === act.ask && a.user_id === me.id); if (!ask) throw new NotPossible("This buyer is no longer on the list.");
    return [{ to: "asks", ids: rows.asks.filter((a) => a.user_id === me.id && a.design_id === ask.design_id && a.person_key === ask.person_key).map((a) => a.id), set: { told_at: at } }];
  }
  if (act.do === "topic") { if (!state.topics.some((t) => t.name === act.topic) || !["stock", "no"].includes(act.decision)) throw new NotPossible("This is no longer on the list."); return [{ to: "topics", topic: act.topic, decision: act.decision }]; }
  if (act.do === "chats") { const known = new Set(rows.chats.map((c) => c.id)); if (!Array.isArray(act.ids) || act.ids.some((c) => !known.has(c))) throw new NotPossible("Your chats changed. Open this page again."); return [{ to: "chats", ids: act.ids }]; }
  if (act.do === "part") { if (!me.admin) throw new NotPossible("Only the owner or an admin can change parts."); if (!(act.part in rows.parts) || typeof act.on !== "boolean") throw new NotPossible("That part is not known."); return [{ to: "parts", set: { ...rows.parts, [act.part]: act.on } }]; }
  if (act.do === "stop") return [{ to: "stop" }];
  if (act.do === "link") {
    const phone = fullPhone(act.phone), { link } = rows; if (!phone) throw new NotPossible("That is not a full phone number.");
    if (state.link.step === "linked") throw new NotPossible("Your number is already linked.");
    if (link?.trouble && link.asked_at && now - Date.parse(link.asked_at) < (WAIT[link.trouble] ?? 0)) throw new NotPossible(state.link.trouble ?? "Wait before you try again.");
    return [{ to: "link", phone }];
  }
  throw new NotPossible("That is not possible here.");
}
export const backText = (design: string) => `The ${design.toLowerCase()} is back. Shall I keep one for you?`;
/** Opens WhatsApp with the words filled in. The person presses send. Without a number, WhatsApp asks which chat. */
export const waLink = (phone: string | null, text = "") => `https://wa.me/${phone ?? ""}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

/** The same changes on rows in memory: the sample, and a check on the live code. */
export function apply(rows: Rows, me: Me, changes: Change[]): Rows {
  let next = { ...rows };
  for (const c of changes) {
    if (c.to === "items") next.items = "add" in c ? [...next.items, c.add] : next.items.map((i) => (i.id === c.id ? { ...i, ...c.set } : i));
    else if (c.to === "asks") next.asks = next.asks.map((a) => (c.ids.includes(a.id) ? { ...a, ...c.set } : a));
    else if (c.to === "designs") next.designs = next.designs.map((d) => (d.id === c.id ? { ...d, ...c.set } : d));
    else if (c.to === "topics") next.topics = [...next.topics.filter((t) => t.topic !== c.topic), { topic: c.topic, decision: c.decision }];
    else if (c.to === "chats") next.chats = next.chats.map((x) => ({ ...x, chosen: c.ids.includes(x.id) }));
    else if (c.to === "parts") next.parts = c.set;
    else if (c.to === "staff") next.asks = next.asks.map((a) => (a.design_id === c.design && a.user_id !== me.id && !a.booked ? { ...a, told_at: a.told_at ?? new Date().toISOString() } : a));
    else if (c.to === "link") next = { ...next, link: { status: "linking", phone: c.phone, code: "ABCD2345", trouble: null, asked_at: null } };
    else next = { ...next, linked: false, link: null, chats: [], items: next.items.filter((i) => i.status === "approved").map(({ data: { lines: _l, photo: _p, voice: _v, heard: _h, reply: _r, ...data }, ...i }) => ({ ...i, data })) };
  }
  return next;
}
