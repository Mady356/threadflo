import type { Finish } from "./finish";
/** Asks the server to start a purchase, order or job from a record this person approved in WhatsApp. */
export async function startFromWhatsapp(id: string, entity: string, signal?: AbortSignal): Promise<Finish> {
  const response = await fetch(`/api/whatsapp/records/${encodeURIComponent(id)}`, { method: "POST", credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entity }), signal }).catch((e) => { if (signal?.aborted) throw e; throw Error("No connection. Check your internet and try again."); });
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.href !== "string") throw Error(body?.error || "This could not be opened. Try again.");
  return body as Finish;
}
