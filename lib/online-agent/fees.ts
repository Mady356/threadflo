/**
 * The small fee, worked out. A shop owes something only for a piece that a shopper put in the bag from the chat, and kept.
 * Nothing here charges anybody: the owner sees what it would have cost. Who decides the numbers: Advik (DEC-009).
 */
import { dayOf } from "./rules";

export type Terms = { /** Hundredths of a percent. */ share: number; /** Paise for one piece. */ most: number; /** Paise for one month. */ month: number };
/** Proposed, not decided: 2% of what was kept, never more than ₹100 a piece or ₹2,000 a month. */
export const TERMS: Terms = { share: 200, most: 10_000, month: 200_000 };
/** Days after a piece was sent before it counts as kept. Long enough for the parcel to arrive and for a return to start. */
export const SETTLES_AFTER = 21;
/** Shopify shows an app only the last 60 days of orders, so a piece not settled by then is let go, with no fee. */
export const GIVES_UP_AFTER = 58;
const DAY = 86_400_000;

/** What Shopify says about one ordered piece that came from a chat. No customer is in it. */
export type Bought = {
  ref: string; line: string; order: string; name: string; /** Which product, so only one the chat showed can count. */ product: string; title: string; orderedAt: string;
  /** When the last parcel of the order left, once nothing of this line is still to be sent. */ sentAt: string | null;
  quantity: number; kept: number; /** Paise, after every discount. */ each: number; paid: boolean; returning: boolean; cancelled: boolean;
};
/** `feeEach` is for one piece. The database decides how many count, and stops at the month's limit. */
export type Settled = Bought & { state: "waiting" | "kept" | "not_kept"; why: "cancelled" | "returned" | "not_paid" | "too_late" | null; settlesOn: string | null; feeEach: number };

/** Whole rupees, so a statement is easy to read. */
export const feeFor = (each: number, t: Pick<Terms, "share" | "most">) => Math.min(Math.round((each * t.share) / 1_000_000) * 100, t.most);

/** `complete` is false when orders could not be read to the end: then nothing is settled, because a return may be in the part not read. */
export function settle(b: Bought, now: number, t: Pick<Terms, "share" | "most">, complete = true): Settled {
  const settlesOn = b.sentAt ? dayOf(Date.parse(b.sentAt) + SETTLES_AFTER * DAY) : null;
  const say = (state: Settled["state"], why: Settled["why"] = null, feeEach = 0): Settled => ({ ...b, state, why, settlesOn, feeEach });
  if (!complete) return say("waiting");
  if (b.cancelled) return say("not_kept", "cancelled");
  if (b.kept === 0) return say("not_kept", "returned");
  // Before anything else: past this day Shopify no longer shows the order, so a return after it would never be seen.
  if (now - Date.parse(b.orderedAt) > GIVES_UP_AFTER * DAY) return say("not_kept", b.returning ? "returned" : b.paid ? "too_late" : "not_paid");
  if (settlesOn && settlesOn <= dayOf(now) && b.paid && !b.returning) return say("kept", null, feeFor(b.each, t));
  return say("waiting");
}
