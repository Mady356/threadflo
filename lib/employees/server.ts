import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { billInboxOn } from "@/lib/communications/bill-inbox";
import { dayOf } from "@/lib/whatsapp/model";
import { readerKey } from "@/lib/whatsapp/read";
import { loadRows, partsFor } from "@/lib/whatsapp/server";
import { employee, releasedTo, type EmployeeKey, type Together } from "./registry";
import { whatsappWork, type Work } from "./work";

type Actor = Pick<OperationalActor, "businessId" | "userId" | "role" | "businessGroupId">;
/** `at_work` or `stopped`: hired now, or once. `can_hire`: never hired. */
export type EmployeeState = "at_work" | "stopped" | "can_hire";
export type EmployeeView = { key: EmployeeKey; name: string; does: string; never: string[]; home: string; state: EmployeeState; since: string | null;
  /** `needs` says what is missing, in words for the owner. Null when it is ready. */
  jobs: { key: string; name: string; does: string; ready: boolean; needs: string | null }[]; together: (Together & { on: boolean })[]; work: Work | null };
export type Team = { manage: boolean; employees: EmployeeView[] };
const DB = () => createSupabaseAdminClient() as any, manages = (a: Actor) => a.role === "owner" || a.role === "admin";
const got = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw new AuthError("Your employees could not be opened. Try again.", 503); return r.data as T; };

/** Hired now. Not knowing counts as no: an employee never works on a guess. */
export async function hired(business: string, key: EmployeeKey, db = DB()): Promise<boolean> {
  const r = await db.from("business_employees").select("let_go_at").eq("business_id", business).eq("employee", key).maybeSingle(); return !r.error && Boolean(r.data) && !r.data.let_go_at;
}
/** What is missing before each job can start. Never another employee, and never another area of the app. */
async function whatsappNeeds(actor: Actor, db: any): Promise<Record<string, string | null>> {
  const link = got<{ status: string; sender_id: string | null } | null>(await db.from("whatsapp_links").select("status,sender_id").eq("business_id", actor.businessId).eq("user_id", actor.userId).maybeSingle());
  const chats = link?.status !== "linked" || !link.sender_id ? "Your number is not connected yet." : readerKey() ? null : "Threadflo has not switched the reader on yet.";
  return { chats, karigars: chats, bills: billInboxOn() ? null : "Threadflo has not switched this on yet." };
}
export async function readTeam(actor: Actor, now = Date.now(), db = DB()): Promise<Team> {
  const open = releasedTo(actor.businessId); if (!open.length) throw new AuthError("This is not available yet.", 404);
  const [rows, parts] = await Promise.all([db.from("business_employees").select("employee,hired_at,let_go_at").eq("business_id", actor.businessId).then((r: any) => got<{ employee: string; hired_at: string; let_go_at: string | null }[]>(r)), partsFor(actor.businessId, db)]);
  return { manage: manages(actor), employees: await Promise.all(open.map(async ({ released: _, ...e }): Promise<EmployeeView> => {
    const row = rows.find((r: { employee: string }) => r.employee === e.key), state: EmployeeState = !row ? "can_hire" : row.let_go_at ? "stopped" : "at_work", needs = await whatsappNeeds(actor, db);
    return { ...e, state, since: state === "at_work" ? row!.hired_at : null, jobs: e.jobs.map((j) => ({ ...j, ready: !needs[j.key], needs: needs[j.key] ?? null })), together: e.together.map((t) => ({ ...t, on: parts[t.with] })), work: row ? whatsappWork((await loadRows(actor, now, db)).items, dayOf(now)) : null };
  })) };
}
/** Hiring and letting go. What an employee made stays, and hiring again carries on from there. */
export async function setHired(actor: Actor, key: unknown, hire: unknown, now = Date.now(), db = DB()): Promise<Team> {
  const e = employee(key); if (!e || !e.released(actor.businessId) || typeof hire !== "boolean") throw new AuthError("This is not available yet.", 404);
  if (!manages(actor)) throw new AuthError("Only the owner or an admin can change who works here.", 403);
  const at = new Date(now).toISOString(), on = await hired(actor.businessId, e.key, db);
  if (hire && !on) got(await db.from("business_employees").upsert({ business_id: actor.businessId, employee: e.key, hired_at: at, hired_by: actor.userId, let_go_at: null }, { onConflict: "business_id,employee" }).select("employee"));
  if (!hire && on) got(await db.from("business_employees").update({ let_go_at: at }).eq("business_id", actor.businessId).eq("employee", e.key).select("employee"));
  return readTeam(actor, now, db);
}
