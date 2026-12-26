import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { unsaid } from "@/lib/instagram/claims";
import { instagramMakeOn, wordsAi } from "@/lib/instagram/release";
import { ASK_MOST, applyRules, cleanRule, cleanUnderstood, dayInIndia, daysNow, DAYS_MOST, DAYS_WORDS_MOST, isDay, LIKED_MOST, NO_STYLE, plain, RULES_MOST, WORDS_MOST, type Days, type Example, type ExampleAsk, type Rule, type Style, type StyleChange, type Understood, type WordsAsk } from "@/lib/instagram/style";
import { factsText, openaiAsk, ownWords, suggest, understand, WordsDown, type Ask, type Directions, type Fact, type Suggestion } from "@/lib/instagram/words";
import { label } from "@/lib/passport/shared";
import { resolveProductKnowledge } from "@/lib/passport/resolved";
import { AuthError } from "@/lib/server/auth";
import { catalogueContext } from "@/lib/server/item-master-catalogue";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { passportAccess } from "@/lib/server/shared-passport";
import { validateProfile } from "@/lib/smart-capture/validation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { actualVariantFacts } from "@/lib/threadflo/catalogue-filters";
/**
 * The owner's directions for the shop's Instagram, and the words an AI suggests from them (docs/integrations/instagram.md).
 * Works with nothing connected. The AI sees an item's photo and confirmed details and what the owner typed. It never sees a
 * buyer's message.
 */
type DB = Pick<ReturnType<typeof createSupabaseAdminClient>, "from" | "rpc">;
/** What tests replace: the database, the clock, the AI and the items. */
export type StyleWorld = { db: DB; now: () => number; ask: Ask | null; facts: (ids: string[]) => Promise<Fact[]> };
export const styleWorld = (actor: OperationalActor): StyleWorld => { const ai = wordsAi(); return { db: createSupabaseAdminClient(), now: Date.now, ask: ai && openaiAsk(ai), facts: (ids) => itemFacts(actor, ids) }; };
/** Times a day one shop may ask the AI. Far more than a shop posts; it stops a stuck phone from running up a bill. */
export const ASKS_A_DAY = 60;

const got = <T,>(r: { data: unknown; error: unknown }): T => { if (r.error) throw new AuthError("Threadflo could not reach its records. Try again.", 503); return r.data as T; };
type Row = { words: string; understood: unknown; rules: Rule[]; days: Days[]; rev: number };
const rowOf = async (db: DB, business: string) => got<Row | null>(await db.from("instagram_styles").select("words,understood,rules,days,rev").eq("business_id", business).maybeSingle());
export async function readStyle(db: DB, business: string, now: number): Promise<Style> {
  const row = await rowOf(db, business); if (!row) return NO_STYLE;
  return { words: row.words, understood: row.understood ? cleanUnderstood(row.understood) : null, rules: row.rules, days: daysNow(row.days, dayInIndia(now)) };
}
/** Changes the row it read, or reads again: two phones never undo each other. */
async function save(w: Pick<StyleWorld, "db" | "now">, who: { businessId: string; userId: string }, change: (row: Omit<Row, "rev">) => Partial<Omit<Row, "rev">>) {
  for (let turn = 0; turn < 4; turn++) {
    const row = await rowOf(w.db, who.businessId), set = { ...change(row ?? { words: "", understood: null, rules: [], days: [] }), updated_by: who.userId, updated_at: new Date(w.now()).toISOString() };
    if (!row) { const r = await w.db.from("instagram_styles").insert({ business_id: who.businessId, ...set }).select("rev"); if (!r.error) return; if ((r.error as { code?: string }).code === "23505") continue; got(r); }
    else if (got<unknown[]>(await w.db.from("instagram_styles").update({ ...set, rev: row.rev + 1 }).eq("business_id", who.businessId).eq("rev", row.rev).select("rev")).length) return;
  }
  throw new AuthError("Someone else changed this just now. Try again.", 409);
}
export const STYLE_CHANGES: ReadonlySet<string> = new Set<StyleChange["do"]>(["style", "every", "forget", "days", "undays"]);
export async function changeStyle(w: Pick<StyleWorld, "db" | "now">, who: { businessId: string; userId: string }, c: StyleChange): Promise<void> {
  if (!instagramMakeOn(who.businessId)) throw new AuthError("This is not available yet.", 404);
  if (c.do === "style") { const words = plain(c.words, WORDS_MOST), understood: Understood = cleanUnderstood(c.understood); if (!words) throw new AuthError("Say first how your Instagram should feel.", 400); return save(w, who, () => ({ words, understood })); }
  if (c.do === "every") {
    const rule = cleanRule(c.rule); if (!rule) throw new AuthError("That is not possible here.", 400); const said = JSON.stringify(rule);
    // The newest wins: the same change twice is kept once, and "write B, not A" replaces "write A, not B".
    return save(w, who, ({ rules }) => ({ rules: [...rules.filter((r) => { const { id: _id, ...old } = r; return JSON.stringify(old) !== said && !(r.kind === "swap" && rule.kind === "swap" && [r.from, r.to].some((x) => x.toLowerCase() === rule.from.toLowerCase())); }), { id: randomUUID(), ...rule }].slice(-RULES_MOST) }));
  }
  if (c.do === "forget") return save(w, who, ({ rules }) => ({ rules: rules.filter((r) => r.id !== c.rule) }));
  if (c.do === "undays") return save(w, who, ({ days }) => ({ days: days.filter((d) => d.id !== c.id) }));
  if (c.do === "days") {
    const words = plain(c.words, DAYS_WORDS_MOST), today = dayInIndia(w.now()); if (!words) throw new AuthError("Say what should change for these days.", 400);
    if (!isDay(c.until) || c.until < today) throw new AuthError("Choose a last day from today on.", 400); if (c.until > dayInIndia(w.now() + 366 * 86_400_000)) throw new AuthError("Choose a day within a year.", 400);
    return save(w, who, ({ days }) => { const rest = daysNow(days, today).filter((d) => d.id !== c.id); if (rest.length >= DAYS_MOST) throw new AuthError(`Keep up to ${DAYS_MOST}. Remove one first.`, 409); return { days: [...rest, { id: randomUUID(), words, until: c.until }] }; });
  }
  throw new AuthError("That is not possible here.", 400);
}

/** What a person has confirmed about each item. A guess the app made from a photo is not a fact until someone accepts it. */
export async function itemFacts(actor: OperationalActor, ids: string[]): Promise<Fact[]> {
  const db = createSupabaseAdminClient();
  return Promise.all(ids.map(async (id) => {
    const { product } = await passportAccess(actor, id);
    const [own, records, pricing] = await Promise.all([
      db.from("products").select("*").eq("id", id).eq("business_group_id", actor.businessGroupId).maybeSingle(),
      db.from("clothing_profiles").select("document").eq("business_id", actor.businessId).eq("entity_id", product.current_entity_id).eq("target_type", "product").eq("target_id", id).limit(12),
      catalogueContext(actor, id).catch(() => null),
    ]);
    const p = got<Record<string, unknown> | null>(own); if (!p) throw new AuthError("An item is no longer here.", 404);
    const master = p.item_master_id ? got<Record<string, unknown> | null>(await db.from("item_masters").select("*").eq("id", String(p.item_master_id)).eq("business_group_id", actor.businessGroupId).maybeSingle()) : null;
    const plainly = actualVariantFacts(p, master ?? undefined), details = new Map<string, Set<string>>(), add = (name: string, value: unknown) => { const v = plain(typeof value === "string" ? label(value) : Array.isArray(value) ? label(value) : "", 120); if (v) details.set(name, (details.get(name) ?? new Set()).add(v)); };
    add("Kind", plainly.category); add("Colour", plainly.colour); add("Fabric", plainly.fabric); add("Design", master?.print_design_type); add("Occasion", p.occasion);
    const scoped = got<{ document: { subject?: { scope?: string } } }[]>(records).filter((r) => ["design", "variant"].includes(r.document?.subject?.scope ?? ""));
    if (scoped.length === 1) try { for (const f of resolveProductKnowledge(validateProfile(scoped[0].document)).fields) if (f.selected?.availability === "value") add(label(f.attribute), f.selected.value); } catch { /* A record that cannot be read adds nothing: fewer facts, never wrong ones. */ }
    return { name: plain(product.title, 120) || "Item", details: [...details].slice(0, 25).map(([k, v]) => [k, [...v].join(", ")] as [string, string]), price: pricing?.price.amount ?? null };
  }));
}

/** A photo from a phone, opened and made small before it goes anywhere. */
async function small(photo: unknown): Promise<string | undefined> {
  if (photo === undefined || photo === "") return undefined;
  if (typeof photo !== "string" || photo.length > 700_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo)) throw new AuthError("This photo cannot be opened.", 400);
  try { return (await sharp(Buffer.from(photo, "base64"), { limitInputPixels: 40_000_000 }).rotate().resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 72 }).toBuffer()).toString("base64"); }
  catch { throw new AuthError("This photo cannot be opened.", 400); }
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, LATER = "Threadflo cannot write words just now. Write your own, or try again in a little while.";
async function start(w: StyleWorld, business: string): Promise<Ask> {
  if (!instagramMakeOn(business)) throw new AuthError("This is not available yet.", 404); if (!w.ask) throw new AuthError(LATER, 503);
  if (!got<boolean>(await w.db.rpc("instagram_asked", { p_business: business, p_day: dayInIndia(w.now()), p_most: ASKS_A_DAY }))) throw new AuthError("That is the most for one day. Write your own words, or ask again tomorrow.", 429);
  return w.ask;
}
const down = (e: unknown): never => { if (e instanceof WordsDown) { console.error("[instagram] words", e.message); throw new AuthError(LATER, 503); } throw e; };
/** Asks once, and once more when what came back said something nobody told it. */
async function honestly<T>(first: (avoid?: string[]) => Promise<T>, wrong: (t: T) => string[]): Promise<T> {
  const one = await first(), bad = wrong(one); return bad.length ? first(bad) : one;
}

export async function writeWords(w: StyleWorld, business: string, c: WordsAsk): Promise<{ options: string[] }> {
  const items = Array.isArray(c.items) ? [...new Set(c.items)].slice(0, 5) : []; if (!items.every((id) => typeof id === "string" && UUID.test(id))) throw new AuthError("That is not possible here.", 400);
  const ask = plain(c.ask, ASK_MOST), seen = (Array.isArray(c.seen) ? c.seen : []).slice(-9).map((s) => plain(s, 400)).filter(Boolean), photo = await small(c.photo), style = await readStyle(w.db, business, w.now()), facts = await w.facts(items);
  const directions: Directions = { words: style.words, understood: style.understood, rules: style.rules, days: style.days.map((d) => d.words) };
  // A price goes in only where the owner wants it: always, or asked for this time.
  const priced = style.understood?.price === "show" || /\b(?:price|rate|cost|da+m|k[ei]+mat|rupees?|rs)\b|₹|कीमत|दाम|रेट/iu.test(ask), told = factsText(facts, priced), said = ownWords(directions), ai = await start(w, business);
  const good = new Map<string, Suggestion>(), wrong = (all: Suggestion[]) => { const why = new Set<string>(); for (const s of all) { const bad = unsaid(s.words, s.english, told, ask, said); if (bad.length) bad.forEach((b) => why.add(b)); else if (!seen.includes(s.words)) good.set(s.words, s); } return good.size >= 2 ? [] : [...why]; };
  try { wrong(await honestly((avoid) => suggest(ai, { facts: told, directions, kind: c.items.length ? "a post about these items" : "a post with the photo", ask, photo, seen, avoid }), wrong)); } catch (e) { if (!good.size) down(e); }
  if (!good.size) throw new AuthError("Threadflo found nothing to say that it could stand behind. Write your own, or add details to the item.", 422);
  return { options: [...good.keys()].slice(0, 3) };
}
export async function showExample(w: StyleWorld, business: string, c: ExampleAsk): Promise<Example> {
  const words = plain(c.words, WORDS_MOST); if (!words) throw new AuthError("Say first how your Instagram should feel.", 400); if (c.item !== undefined && !(typeof c.item === "string" && UUID.test(c.item))) throw new AuthError("That is not possible here.", 400);
  const [photo, ...liked] = await Promise.all([c.photo, ...(Array.isArray(c.liked) ? c.liked : []).slice(0, LIKED_MOST)].map(small)), facts = c.item ? await w.facts([c.item]) : [], { rules } = await readStyle(w.db, business, w.now()), ai = await start(w, business);
  const told = factsText(facts, true), said = ownWords({ words, rules, days: [] });
  try {
    const wrong = (a: { understood: unknown; sample: Suggestion }) => unsaid(a.sample.words, a.sample.english, cleanUnderstood(a.understood).price === "show" ? told : factsText(facts, false), "", said);
    const answer = await honestly((avoid) => understand(ai, { words, facts: factsText(facts, true), photo, liked: liked.filter((x): x is string => Boolean(x)), avoid }), wrong);
    // Still not clean: what was understood is shown, and the example carries only the item's own name.
    return { understood: cleanUnderstood(answer.understood), words: wrong(answer).length ? facts[0]?.name ?? "" : applyRules(answer.sample.words, rules) };
  } catch (e) { return down(e); }
}
