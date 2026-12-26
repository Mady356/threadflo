import type { ProductionOrder } from "@/lib/production/orders";
/** Asks the server for a production order filled in from what shoppers asked for. Nothing is saved until the owner saves it. */
export async function startFromAsked(variant: string, entity: string, signal?: AbortSignal): Promise<ProductionOrder> {
  const response = await fetch("/api/online-agent/sold-out", { method: "POST", credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: "plan", variant, entity }), signal }).catch((e) => { if (signal?.aborted) throw e; throw Error("Check your internet connection and try again."); });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.plan) throw Error(body?.error || "This could not be opened. Try again.");
  return body.plan as ProductionOrder;
}
