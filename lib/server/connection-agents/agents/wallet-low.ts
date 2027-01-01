/** 16 · Wallet running low. The Shiprocket wallet beside what a usual day's labels cost. It adds no money. */
import { money, shortDay } from "@/lib/connection-agents/lines";
import { allParcels } from "../courier-lines";
import type { AgentContext, AgentModule } from "../module";
import type { Parcel } from "../parcels";

const DAY = 86_400_000;
/** First guesses, as the guide says: how old a balance may be, how far back a usual day is taken from, and the least to tell by. */
const FRESH_DAYS = 2, BACK_DAYS = 30, LEAST_DAYS = 3, LEAST_PARCELS = 5;

/** The middle one of the days on which parcels were booked. Null: too few to tell. */
export function usualDay(parcels: Pick<Parcel, "state" | "booked_at" | "freight">[], now: Date): number | null {
  const days = new Map<string, number>();
  let n = 0;
  for (const one of parcels) {
    if (one.state === "cancelled" || !one.booked_at || !one.freight || one.freight <= 0) continue;
    const at = Date.parse(one.booked_at), day = shortDay(one.booked_at, now);
    // Today is not over, so it is not a day's worth yet.
    if (at > now.getTime() || at < now.getTime() - BACK_DAYS * DAY || day === shortDay(now.toISOString(), now)) continue;
    days.set(day, (days.get(day) ?? 0) + one.freight); n += 1;
  }
  const sums = [...days.values()].sort((a, b) => a - b), middle = Math.floor(sums.length / 2);
  return sums.length < LEAST_DAYS || n < LEAST_PARCELS ? null : sums.length % 2 ? sums[middle] : (sums[middle - 1] + sums[middle]) / 2;
}
/** "about ₹1,100": no finer than it is known. */
const about = (value: number) => { const step = value >= 1000 ? 100 : 10; return money(Math.max(step, Math.round(value / step) * step)); };

async function low(ctx: AgentContext): Promise<{ balance: number; usual: number } | null> {
  const { data, error } = await ctx.db.from("courier_wallets").select("balance,observed_at").eq("business_id", ctx.actor.businessId).eq("provider", "shiprocket").eq("provider_account_id", ctx.connected.get("shiprocket") ?? "").maybeSingle();
  if (error || !data) return null;
  const row = data as unknown as { balance: string | number | null; observed_at: string }, balance = row.balance === null ? NaN : Number(row.balance), age = ctx.now.getTime() - Date.parse(row.observed_at);
  if (!Number.isFinite(balance) || !(age <= FRESH_DAYS * DAY)) return null;
  const from = new Date(ctx.now.getTime() - BACK_DAYS * DAY).toISOString(), to = new Date(ctx.now.getTime() + 1).toISOString();
  const usual = usualDay(await allParcels(ctx, { couriers: ["shiprocket"], between: { column: "booked_at", from, to } }), ctx.now);
  return usual !== null && balance < usual ? { balance, usual } : null;
}

export const agent: AgentModule = {
  async count(ctx) {
    const found = await low(ctx);
    return found ? `${money(found.balance)} left` : null;
  },
  lines: {
    async online_orders(ctx, params) {
      const found = params.get("view") === "done" ? null : await low(ctx);
      return found ? [{ kind: "notice", tone: "attention", title: `Shiprocket wallet: ${money(found.balance)}`, text: `A usual day’s labels cost about ${about(found.usual)}. Add money before you book.` }] : [];
    },
  },
};
