/**
 * Groups for the customer alterations already on the screen, by promised date.
 *
 * Work that is ready is never called late: it waits for the customer, not for
 * the shop. Server only (the tracker uses node:crypto): screens import the types.
 */
import { trackServiceJobs, type ServiceStatus } from "@/lib/intelligence/order-operations/alterations";
import { businessToday, isCalendarDate } from "@/lib/threadflo/business-calendar";
import { shortDate } from "./short-date";

export type AlterationGroup = "Late" | "Due today" | "Later" | "Work ready" | "No date promised";
export type AlterationGroupsView = Record<string, { group: AlterationGroup; detail: string }>;
export type AlterationFacts = { id: string; revision: number; orderId: string; stage: string; promisedOn: string | null };

const STATUS: Record<string, ServiceStatus> = { received: "not_started", with_karigar: "with_tailor", ready: "ready", handed_over: "delivered" };

export function alterationGroups(rows: AlterationFacts[], now: Date = new Date()): AlterationGroupsView | null {
  const asOf = businessToday(null, now);
  // A stage or date that cannot be read is not the same as "no date promised".
  if (rows.some((row) => !STATUS[row.stage] || (row.promisedOn && !isCalendarDate(row.promisedOn)))) return null;
  const open = rows.filter((row) => STATUS[row.stage] !== "delivered");
  // With no date on any of them, one heading over the whole list would say nothing.
  if (!open.some((row) => row.promisedOn && row.stage !== "ready")) return null;
  const cases = new Map(trackServiceJobs({
    asOf, orders: [],
    jobs: open.map((row) => ({
      id: row.id, revision: String(row.revision), kind: "alteration" as const, source: "customer_custody" as const, orderId: row.orderId, orderLineId: null,
      status: STATUS[row.stage], statusSince: null, promisedOn: row.promisedOn, tailorId: null, measurementsRef: null,
    })),
  }).cases.map((found) => [found.jobId, found]));
  return Object.fromEntries(open.map((row) => {
    const promised = row.promisedOn ? `Promised ${shortDate(row.promisedOn)}` : "", found = cases.get(row.id);
    if (row.stage === "ready") return [row.id, { group: "Work ready" as const, detail: promised }];
    if (!row.promisedOn) return [row.id, { group: "No date promised" as const, detail: "" }];
    if (found?.flags.includes("overdue")) {
      const days = -found.daysToPromise!;
      return [row.id, { group: "Late" as const, detail: `${promised} · ${days} ${days === 1 ? "day" : "days"} late` }];
    }
    return [row.id, { group: found?.daysToPromise === 0 ? "Due today" as const : "Later" as const, detail: promised }];
  }));
}
