/** What one employee has in hand, in the same shape for every employee, so one screen can show any of them. */
import { isRecord, type ItemRow, type ItemData } from "@/lib/whatsapp/model";

export type Waiting = { id: string; title: string; note: string; href: string };
/** `right`: saved as it was read. `corrected`: a person changed something first. `wrong`: a person said it was not that. */
export type Done = { id: string; title: string; at: string; outcome: "right" | "corrected" | "wrong" };
/** One person's own view. Work from a colleague's chats is never in it. `missed` is what the employee could not read or open. */
export type Work = { waiting: Waiting[]; missed: Waiting[]; done: Done[]; counts: { waiting: number; missed: number; right: number; corrected: number; wrong: number } };

const NOTE: Record<ItemRow["kind"], string> = { purchase: "Purchase to approve", order: "Order to approve", job: "Job to approve", answer: "To answer", promise_to_us: "Promised to you", promise_by_us: "You promised" };
export function whatsappWork(items: ItemRow[], today: string): Work {
  const open = items.filter((i) => i.status === "open" && (!i.kind.startsWith("promise") || !i.due_on || i.due_on <= today)).sort((a, b) => a.said_at.localeCompare(b.said_at));
  const show = (i: ItemRow): Waiting => ({ id: i.id, title: i.data.title, note: NOTE[i.kind], href: `/whatsapp/${isRecord(i.kind) ? "approve" : i.kind === "answer" ? "answer" : "promised"}/${i.id}` });
  const waiting = open.filter((i) => !i.data.unopened).map(show), missed = open.filter((i) => i.data.unopened).map(show);
  const done = items.filter((i) => isRecord(i.kind) && i.decided_at && (i.status === "approved" || i.data.wrong)).sort((a, b) => b.decided_at!.localeCompare(a.decided_at!)).map((i): Done => ({ id: i.id, title: i.data.title, at: i.decided_at!, outcome: i.data.wrong ? "wrong" : i.data.first ? "corrected" : "right" }));
  const many = (o: Done["outcome"]) => done.filter((d) => d.outcome === o).length;
  return { waiting, missed, done: done.slice(0, 50), counts: { waiting: waiting.length, missed: missed.length, right: many("right"), corrected: many("corrected"), wrong: many("wrong") } };
}
