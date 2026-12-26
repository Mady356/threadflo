import { AuthError } from "./auth";
import { salesDatabase } from "./sales-database";
import { UUID } from "./sales-workspace";
import type { OperationalActor } from "./operational/authz";
import { eInvoiceEligibility, hsnDigits, type GstRegistrationReview } from "@/lib/tax/compliance";
import { gstinState } from "@/lib/tax/gst";
import { alreadyConfirmed, cleanHsn, goodHsn, groupProfile, joinCodes, missingAnswer, type GstAnswers, type GstGroup, type GstItem, type GstOverview, type GstSaved } from "@/lib/tax/item-gst";

type Db = ReturnType<typeof salesDatabase>;
const indiaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const words = (value: unknown, most: number) => { if (value == null) return ""; if (typeof value !== "string" || value.length > most) throw new AuthError("Check what you typed and try again.", 400); return value.trim(); };

async function rpc<T>(db: Db, actor: OperationalActor, entity: string, name: string, args: Record<string, unknown>): Promise<T> {
  // The database checks the same role and branch again before it reads or writes anything.
  if (!["owner", "admin", "manager"].includes(actor.role)) throw new AuthError("Ask an owner or manager to confirm GST.", 403);
  if (!UUID.test(entity)) throw new AuthError("Choose a branch.", 400);
  const { data, error } = await db.rpc(name, { p_business: actor.businessId, p_group: actor.businessGroupId, p_entity: entity, p_actor: actor.userId, ...args });
  if (!error) return data as T;
  if (/item_gst_denied/.test(error.message)) throw new AuthError("You cannot confirm GST for this branch. Ask an owner.", 403);
  if (/item_gst_invalid/.test(error.message)) throw new AuthError("Check the answers and try again.", 400);
  throw new AuthError("GST for your items is not reachable right now. Try again.", 503);
}

/** Every group of the branch, and what Business details still needs before a GST bill. */
export async function gstOverview(actor: OperationalActor, entity: string, db: Db = salesDatabase()): Promise<GstOverview> {
  const today = indiaToday(), found = await rpc<{ items: number; waiting: number; groups: Omit<GstGroup, "codes">[] }>(db, actor, entity, "item_gst_groups", { p_on: today });
  const { data: branch, error } = await db.from("company_entities").select("gstin,address,gst_registration_review").eq("id", entity).eq("business_group_id", actor.businessGroupId).maybeSingle();
  if (error || !branch) throw new AuthError("The branch's GST details are not reachable right now. Try again.", 503);
  const review = branch.gst_registration_review as GstRegistrationReview | null, gstin = String(branch.gstin || "");
  const registered = Boolean(review && review.kind === "regular" && review.gstin === gstin && gstinState(gstin) && String(branch.address || "").trim());
  // Once the registration is checked, "review" is only ever about turnover.
  const settled = registered && eInvoiceEligibility({ date: today, today, transaction: "B2B", gstin, review }).status !== "review";
  return { today, items: found.items, waiting: found.waiting, groups: joinCodes(found.groups), digits: hsnDigits(registered ? review : null, today), details: !registered ? "registration" : settled ? "done" : "turnover" };
}

export type GstGroupKey = { category: string; codes: string[]; confirmed: boolean; rule: string | null; rate: string | null };
export function readGroupKey(value: unknown): GstGroupKey {
  const given = (value || {}) as Record<string, unknown>, codes = given.codes;
  if (!Array.isArray(codes) || !codes.length || codes.length > 12 || codes.some(code => typeof code !== "string" || (code && !goodHsn(code)))) throw new AuthError("Open the group again.", 400);
  const key = { category: words(given.category, 200), codes, confirmed: given.confirmed === true, rule: words(given.rule, 20) || null, rate: words(given.rate, 8) || null };
  if (!key.category) throw new AuthError("Open the group again.", 400);
  return key;
}
const where = (key: GstGroupKey) => ({ p_category: key.category, p_hsn: key.codes, p_confirmed: key.confirmed, p_rule: key.confirmed ? key.rule : null, p_rate: key.confirmed ? key.rate : null });

export async function gstItems(actor: OperationalActor, entity: string, key: GstGroupKey, db: Db = salesDatabase()): Promise<{ items: GstItem[]; more: boolean }> {
  return rpc(db, actor, entity, "item_gst_group", { p_on: indiaToday(), ...where(key) });
}

/** One step. The screen asks again with the same operation until `left` is 0, so a dropped connection loses nothing and doubles nothing. */
export async function confirmGst(actor: OperationalActor, body: Record<string, unknown>, db: Db = salesDatabase()): Promise<GstSaved> {
  const today = indiaToday(), given = (body.answers || {}) as Record<string, unknown>, key = readGroupKey(body.group);
  const answers = { hsn: cleanHsn(words(given.hsn, 20)), form: words(given.form, 40), rate: words(given.rate, 8), basis: words(given.basis, 20), note: words(given.note, 200), from: words(given.from, 10) } as GstAnswers;
  // "Same as our other ones" counts only when the database says there is one such answer, and it is this one.
  const known = answers.basis === "alike" && !key.confirmed ? alreadyConfirmed(key, (await gstOverview(actor, words(body.entity, 40), db)).groups) : null;
  const missing = missingAnswer(answers, today, known);
  if (missing) throw new AuthError(missing.text, 400);
  const chosen = (value: unknown) => { if (value == null) return null; if (!Array.isArray(value) || value.length > 2000 || value.some(id => !UUID.test(String(id)))) throw new AuthError("Choose the items again.", 400); return value as string[]; };
  const only = chosen(body.only), except = chosen(body.except);
  if (!UUID.test(String(body.operation || "")) || only?.length === 0) throw new AuthError("Choose the items again.", 400);
  let profile;
  try { profile = groupProfile(answers, { category: key.category, codes: key.codes, from: words((body.group as GstGroup).from, 8) as GstGroup["from"] }, known); }
  catch (reason) { throw new AuthError((reason as Error).message, 400); }
  return rpc(db, actor, words(body.entity, 40), "confirm_item_gst", { p_on: today, p_operation: body.operation, ...where(key), p_only: only, p_except: except,
    p_profile: { ...profile, reviewedBy: actor.userId, reviewedAt: new Date().toISOString() } });
}
