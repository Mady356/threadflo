import { assembleSnapshot } from "@/lib/intelligence/pilot-pulse/snapshot";
import type { SignalName } from "@/lib/intelligence/pilot-pulse/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { MAX_BUSINESSES, PILOT_SIGNALS, WINDOW_DAYS } from "./signals";

/**
 * Pilot health: the app tells HQ how the shops in the pilot are doing (docs/architecture/hq-pilots.md).
 *
 * Off until THREADFLO_HQ_PILOT_KEY is set. Each run asks HQ which businesses are in the pilot, counts what those
 * businesses did in the last seven days, and sends the counts. What leaves the app is a business id, a day, a short
 * code and a number: never a name, a price, a bill or a message. HQ never calls the app, and holds no login to it.
 */

type Env = Record<string, string | undefined>;
export type Rows = { rows: unknown[] } | { code: string };
export type ReadRows = (signal: SignalName, from: string, to: string, businesses: string[]) => Promise<Rows>;
type Deps = { env?: Env; send?: typeof fetch; rows?: ReadRows; now?: () => number };
export type SendResult = { state: "off" } | { state: "no_shops" } | { state: "sent"; shops: number; read: number; unread: number } | { state: "failed"; reason: string };

const HQ = "https://hq.threadflo.in", REPORT = "/api/internal/hq-pilots/report";
const KEY = /^tfpl_[A-Za-z0-9_-]{43}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, CODE = /^[a-z0-9][a-z0-9_.:-]{0,47}$/;

/** Where the counts go, or null while the link is off. The key is only ever sent to an https address. */
export function pilotLink(env: Env = process.env) {
  const key = env.THREADFLO_HQ_PILOT_KEY ?? "", origin = env.THREADFLO_HQ_PILOT_ORIGIN || HQ;
  return KEY.test(key) && /^https:\/\/[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(origin) ? { key, url: origin + REPORT } : null;
}

/** The last seven India days, today included, up to now. */
export function pilotWindow(now: number) {
  const today = new Date(now + 330 * 60_000).toISOString().slice(0, 10);
  return { from: new Date(Date.parse(today + "T00:00:00Z") - (WINDOW_DAYS - 1) * 86_400_000 - 330 * 60_000).toISOString(), to: new Date(now).toISOString() };
}

/** A database error as a short code. Its message is never read: it can quote a value. */
export function errorCode(error: { code?: unknown } | null | undefined) {
  const code = typeof error?.code === "string" ? error.code.toLowerCase() : "";
  if (code === "pgrst202" || code === "42883") return "rows_function_missing";
  return /^[a-z0-9]{5,8}$/.test(code) ? "db_" + code : "rows_unreadable";
}

const readRows: ReadRows = async (signal, from, to, businesses) => {
  try {
    const { data, error } = await createSupabaseAdminClient().rpc("pilot_pulse_rows", { p_signal: signal, p_from: from, p_to: to, p_businesses: businesses }).abortSignal(AbortSignal.timeout(20_000));
    if (error) return { code: errorCode(error) };
    return Array.isArray(data) ? { rows: data } : { code: "rows_unreadable" };
  } catch { return { code: "database_unavailable" }; }
};

/** One run. Never throws, and returns nothing that holds a count. */
export async function sendPilotHealth(deps: Deps = {}): Promise<SendResult> {
  const link = pilotLink(deps.env ?? process.env);
  if (!link) return { state: "off" };
  const send = deps.send ?? fetch, read = deps.rows ?? readRows, now = (deps.now ?? Date.now)();
  const post = async (body: unknown): Promise<{ status: number; answer: Record<string, unknown> | null }> => {
    try {
      const response = await send(link.url, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25_000),
        headers: { authorization: "Bearer " + link.key, "content-type": "application/json" }, body: JSON.stringify(body) });
      const answer = await response.json().catch(() => null);
      return { status: response.status, answer: answer && typeof answer === "object" && !Array.isArray(answer) ? answer : null };
    } catch { return { status: 0, answer: null }; }
  };
  // Why HQ did not take it, as a short code. A 200 that is not HQ's own answer (a page in front of HQ, say) is named as that.
  const refused = (status: number, answer: Record<string, unknown> | null) => "hq_" + (typeof answer?.error === "string" && CODE.test(answer.error) ? answer.error : status === 200 ? "answer_unreadable" : status || "unreachable");

  const asked = await post({ action: "shops" });
  if (asked.status !== 200 || !Array.isArray(asked.answer?.shops)) return { state: "failed", reason: refused(asked.status, asked.answer) };
  const businesses = [...new Set(asked.answer.shops.filter((id): id is string => typeof id === "string" && UUID.test(id)))].slice(0, MAX_BUSINESSES);
  // No shop is listed: nothing is read.
  if (!businesses.length) return { state: "no_shops" };

  const window = pilotWindow(now), rows: Record<string, unknown[]> = {}, unread: Record<string, string> = {};
  // A few at a time: each is one short read, and the database has other work.
  const waiting = [...PILOT_SIGNALS];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let signal = waiting.shift(); signal; signal = waiting.shift()) {
      // Whatever goes wrong with one read, that kind of record is sent as unread and the run goes on.
      const result: unknown = await Promise.resolve().then(() => read(signal, window.from, window.to, businesses)).catch(() => null);
      const found: { rows?: unknown; code?: unknown } = result && typeof result === "object" ? result : {};
      if (Array.isArray(found.rows)) rows[signal] = found.rows; else unread[signal] = typeof found.code === "string" && CODE.test(found.code) ? found.code : "rows_unreadable";
    }
  }));
  if (!Object.keys(rows).length) {
    const codes = new Set(Object.values(unread)), reason = codes.size === 1 ? [...codes][0] : "rows_unreadable";
    await post({ action: "failed", reason });
    return { state: "failed", reason };
  }
  // No name leaves the app: a business is its id, and HQ puts the founders' own name for it on the page.
  const { snapshot } = assembleSnapshot({ generatedAt: window.to, window, rows, organisations: Object.fromEntries(businesses.map(id => [id, {}])) });
  const sent = await post({ action: "snapshot", snapshot, unread });
  return sent.status === 200 && sent.answer?.ok === true ? { state: "sent", shops: businesses.length, read: Object.keys(rows).length, unread: Object.keys(unread).length }
    : { state: "failed", reason: refused(sent.status, sent.answer) };
}
