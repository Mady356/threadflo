"use client";
import type { InstagramRow } from "@/lib/instagram/model";
import { useCallback, useEffect, useState } from "react";

export type MetaState = "unavailable" | "not_connected" | "choose_account" | "connected" | "expired";
export type ChannelState = "unavailable" | "not_connected" | "connected" | "attention";
export type ProviderStates = {
  meta_ads: { state: MetaState; adAccountId?: string | null; adAccountName?: string | null; expiresAt?: string | null; updatedAt?: string | null };
  shopify: { state: ChannelState; accountName?: string | null };
  razorpay: { state: ChannelState; accountName?: string | null };
  shiprocket?: { state: ChannelState; accountName?: string | null };
  delhivery?: { state: ChannelState; accountName?: string | null };
};
/** Stored state for the providers that are not managed through Threadflo Bridge. */
export function useProviderStates() {
  const [state, setState] = useState<{ data: ProviderStates | null; forwardBills?: boolean; /** Shopify's orders, products and stock are read, not only its name. */ shopOrders?: boolean; googleShop?: boolean; instagram?: InstagramRow | null; loading: boolean; error: string }>({ data: null, loading: true, error: "" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: "" }));
    void fetch("/api/integrations/connections", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !body.providers) throw Error(response.status === 403 ? "Connections are not available to your role." : body.error || "Connection status unavailable.");
        if (!controller.signal.aborted) setState({ data: body.providers, forwardBills: body.forwardBills === true, shopOrders: body.shopOrders === true, googleShop: body.googleShop === true, instagram: body.instagram ?? null, loading: false, error: "" });
      })
      .catch((error) => { if (!controller.signal.aborted) setState({ data: null, loading: false, error: error.message }); });
    return () => controller.abort();
  }, [attempt]);
  return { ...state, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
