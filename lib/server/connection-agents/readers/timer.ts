/**
 * The one timer for every reader (/api/integrations/couriers/timer, twice an hour). The readers go side by side, so a slow
 * provider holds up nobody but itself. Each begins no business after BEGIN_MS, and one business takes each of them about a
 * minute at most. Whatever is still going at STOP_MS is not waited for: every reader may stop half way, and goes on from there
 * next time. While THREADFLO_CONNECTION_AGENTS is blank nothing is asked of the database or of anyone else.
 */
import { namedBusinesses } from "@/lib/connection-agents/release";
import { readBooksDue } from "../books-reader";
import { readDelhiveryDue } from "./delhivery";
import { readRazorpayDue } from "./razorpay";
import { readDue } from "./shiprocket";
import type { Turns } from "./turns";

/** The route may take five minutes. */
export const BEGIN_MS = 180_000, STOP_MS = 280_000;
type Reader = (until: number) => Promise<Turns>;
const READERS: Record<string, Reader> = { shiprocket: until => readDue(until), delhivery: until => readDelhiveryDue(until), razorpay: until => readRazorpayDue(until), zoho_books: until => readBooksDue(until) };

/** For each reader its turns, or "stopped" when it ran out of time, or "failed" when it could not even begin. */
export async function readAllDue({ readers = READERS, begin = BEGIN_MS, stop = STOP_MS }: { readers?: Record<string, Reader>; begin?: number; stop?: number } = {}): Promise<Record<string, Turns | "stopped" | "failed">> {
  if (!namedBusinesses().length) return {};
  const until = Date.now() + begin;
  let bell: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"stopped">(resolve => { bell = setTimeout(() => resolve("stopped"), stop); });
  try { return Object.fromEntries(await Promise.all(Object.entries(readers).map(async ([name, read]) => [name, await Promise.race([read(until).catch(() => "failed" as const), late])] as const))); }
  finally { clearTimeout(bell); }
}
