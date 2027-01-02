/**
 * 15 · Risky orders. Shiprocket's own risk band, on a cash-on-delivery order that is not sent yet. Threadflo makes no band of
 * its own, and says nothing of the customer or the area.
 */
import { onlineOrder } from "@/lib/threadflo/online-orders";
import { parcelsOnOrder } from "../courier-lines";
import type { AgentModule } from "../module";

/**
 * The names of the bands are not listed in Shiprocket's reference for rto_risk; its help page speaks of "High RTO" and "Low RTO"
 * (support.shiprocket.in, article 152000000310). So any band with the word "high" counts, and no other.
 */
export const isHigh = (risk: string | null) => { const words = (risk ?? "").replace(/[_-]+/g, " "); return /\bhigh\b/i.test(words) && !/\b(?:not|no|non)\b/i.test(words); };

export const agent: AgentModule = {
  lines: {
    async online_order(ctx, params) {
      const found = await parcelsOnOrder(ctx, params);
      if (!found) return [];
      const order = onlineOrder(found.order, new Map(), new Map(), ctx.now), parcels = found.parcels.filter(one => one.provider === "shiprocket");
      if (order.status !== "to_send" || !order.cashOnDelivery || parcels.some(one => !["booked", "unknown", "cancelled"].includes(one.state))) return [];
      const risk = parcels.find(one => one.risk?.trim())?.risk?.trim() ?? null;
      return isHigh(risk) ? [{ kind: "notice", tone: "attention", title: "Shiprocket marks this order high risk",
        text: `Ring to confirm before you send it, or ask for part of the money first. The risk band is Shiprocket’s own, “${risk}”. Threadflo only shows it.` }] : [];
    },
  },
};
