/** What the shop's owner sees, worked out from stored rows. No database or screen here: the live app and the sample both use it. */
import { feeFor, TERMS, type Settled, type Terms } from "./fees";
import { dayOf, dayText, EMPTY, monthStart, type Line, type Settings, type Wanted } from "./rules";

export type AgentRow = { shop: string; domains: string[]; live: boolean; settings: Settings; fee_share: number; fee_most: number; month_most: number; orders_to: string | null; orders_cursor: string | null; orders_at: string | null };
export type ChatRow = { id: string; opened_at: string; asks: number; adds: number; person: boolean; talk: Line[]; wanted: Wanted | null };
export type SaleRow = { line_id: string; chat_id: string | null; order_id: string; order_name: string; title: string; ordered_at: string; sent_at: string | null; quantity: number; kept: number; each_paise: number; paid: boolean; coming_back: boolean; cancelled: boolean; state: Settled["state"]; why: Settled["why"]; settles_on: string | null; fee: number; settled_at: string | null };
export type Rows = {
  connection: { account_id: string; account_name: string | null; granted_scope: string[] } | null; agent: AgentRow | null;
  /** Real chats only: the owner's own tries are never in here. `counts` is this month, then the one before. */
  counts: { chats: number; added: number }[]; ever: boolean; chats: ChatRow[]; wanted: { wanted: Wanted; opened_at: string }[]; sales: SaleRow[];
};
export type Month = { name: string; chats: number; added: number; kept: number; value: number; fee: number };
export type Sale = { id: string; title: string; order: string; amount: number; state: Settled["state"]; note: string; fee: number };
export type Talk = { id: string; when: string; first: string; outcome: string; lines: Line[] };
export type State = {
  connected: boolean; shop: string; address: string; set: boolean; live: boolean; /** A shopper has used it, so it is really on the store. */ seen: boolean;
  settings: Settings; terms: Terms; month: Month; before: Month; waiting: { pieces: number; value: number; atMost: number };
  asked: { name: string; chats: number; detail: string }[]; talks: Talk[]; sales: Sale[]; ordersAt: string | null; ordersAllowed: boolean; editor: string | null;
  /** Asking for sold out pieces, a separate switch on the same block. Absent until the database has that part. */ soldOut?: { live: boolean; waiting: number } | null;
};

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const WHY: Record<string, string> = { cancelled: "Order cancelled. No fee.", returned: "Came back. No fee.", not_paid: "Never marked paid in Shopify. No fee.", too_late: "Sent too late to check. No fee." };
export function saleNote(s: SaleRow, today: string) {
  if (s.state === "kept") return s.kept < s.quantity ? `${s.kept} of ${s.quantity} kept` : "Kept";
  if (s.state === "not_kept") return WHY[s.why ?? ""] ?? "No fee.";
  if (s.coming_back) return "Being returned. No fee unless it is kept.";
  if (!s.sent_at) return "Waiting for you to send it";
  if (s.settles_on && s.settles_on > today) return `Counts as kept after ${dayText(s.settles_on)}`;
  return s.paid ? "Being checked" : "Waiting to be marked paid in Shopify";
}
/** The same thing asked for in several chats, most asked first. */
export function askedFor(rows: Rows["wanted"]): State["asked"] {
  const by = new Map<string, { name: string; chats: number; details: string[] }>();
  for (const { wanted } of rows) {
    const what = wanted.what.trim(), colour = wanted.colour.trim(), key = `${colour} ${what}`.toLowerCase().replace(/[^a-z\u0900-\u097f ]/g, "").replace(/s\b/g, "").trim();
    if (!key) continue;
    const name = `${colour} ${what}`.trim(), row = by.get(key) ?? { name: name[0].toUpperCase() + name.slice(1).toLowerCase(), chats: 0, details: [] };
    row.chats += 1; if (wanted.detail && !row.details.includes(wanted.detail)) row.details.push(wanted.detail); by.set(key, row);
  }
  return [...by.values()].sort((a, b) => b.chats - a.chats).map(({ name, chats, details }) => ({ name, chats, detail: details.slice(0, 3).join(" · ") }));
}

export function ownerView(rows: Rows, now: number, clientId = ""): State {
  const { connection, agent } = rows, today = dayOf(now), starts = [monthStart(now), monthStart(now, 1)], started = (at: string | null, i: number) => at !== null && Date.parse(at) >= Date.parse(starts[i]) && (i === 0 || Date.parse(at) < Date.parse(starts[0]));
  const month = (i: number): Month => {
    const kept = rows.sales.filter((s) => s.state === "kept" && started(s.settled_at, i));
    return { name: new Date(Date.parse(starts[i]) + 86_400_000).toLocaleDateString("en-GB", { month: "long", timeZone: "Asia/Kolkata" }), chats: rows.counts[i]?.chats ?? 0, added: rows.counts[i]?.added ?? 0,
      kept: kept.reduce((n, s) => n + s.kept, 0), value: kept.reduce((n, s) => n + s.kept * s.each_paise, 0), fee: kept.reduce((n, s) => n + s.fee, 0) };
  };
  const terms = agent ? { share: agent.fee_share, most: agent.fee_most, month: agent.month_most } : TERMS, waiting = rows.sales.filter((s) => s.state === "waiting");
  // Named for an ordinary visitor: the store's main address, not its myshopify one.
  const address = agent?.domains[0] ?? connection?.account_id ?? "";
  return {
    connected: Boolean(connection && (!agent || agent.shop === connection.account_id)), shop: connection?.account_name || connection?.account_id || "", address, set: agent !== null, live: Boolean(agent?.live && connection?.account_id === agent.shop), seen: rows.ever,
    settings: agent?.settings ?? { ...EMPTY, name: connection?.account_name ? `${connection.account_name} assistant`.slice(0, 40) : "" }, terms, month: month(0), before: month(1),
    waiting: { pieces: waiting.reduce((n, s) => n + s.kept, 0), value: waiting.reduce((n, s) => n + s.kept * s.each_paise, 0), atMost: Math.min(waiting.reduce((n, s) => n + feeFor(s.each_paise, terms) * s.kept, 0), terms.month) },
    asked: askedFor(rows.wanted), ordersAt: agent?.orders_at ?? null, ordersAllowed: connection?.granted_scope.includes("read_orders") ?? false,
    talks: rows.chats.filter((c) => c.talk.length).map((c) => ({ id: c.id, when: c.opened_at, first: c.talk.find((l) => l.who === "shopper")?.text ?? "", lines: c.talk, outcome: c.adds ? `${some(c.adds, "piece")} put in the bag` : c.person ? "Sent on to you" : c.wanted ? "Did not find it" : some(c.asks, "question") })),
    sales: [...rows.sales].sort((a, b) => b.ordered_at.localeCompare(a.ordered_at)).map((s) => ({ id: s.line_id, title: s.title, order: s.order_name, amount: s.each_paise * (s.state === "not_kept" ? s.quantity : s.kept), state: s.state, note: saleNote(s, today), fee: s.fee })),
    // Opens the shop's own theme editor with Threadflo's block ready to switch on. The owner saves it; Threadflo never edits a theme.
    editor: connection && clientId ? `https://${connection.account_id}/admin/themes/current/editor?context=apps&activateAppId=${clientId}/agent` : null,
  };
}
