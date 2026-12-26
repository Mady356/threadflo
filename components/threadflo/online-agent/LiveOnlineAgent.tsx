"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Line } from "@/lib/online-agent/rules";
import type { State } from "@/lib/online-agent/view";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { MoreSurface } from "../MoreSurface";
import { Notice } from "../connections/parts";
import { Button } from "../ui";
import { LiveSoldOut } from "./LiveSoldOut";
import { OnlineAgent, type TryIt } from "./OnlineAgent";
import { startChat } from "./chat";

const HERE = "/more/integrations/shopify/online-agent";
async function ask<T = State>(body?: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/online-agent", body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" }).catch(() => { throw Error("Check your internet connection and try again."); }), json = await response.json().catch(() => null);
  if (!response.ok || !json) throw Error(json?.error || "That did not work. Try again.");
  return json as T;
}
/** A made-up shop answered by the real AI. Nothing is stored, so this page keeps what was said and sends it back. */
const tryExample: TryIt = (into) => {
  let talk: Line[] = []; const line = (who: Line["who"], text: string, pieces: Line["pieces"] = []): Line => ({ who, text, at: "", pieces });
  return startChat({ into, name: "Kesar Lane assistant", care: "A made-up shop, answered by the real AI. It can be wrong. Nothing you write here is saved.", item: async (handle) => (await import("@/lib/online-agent/sample")).sampleProduct(handle), send: async (body) => {
    if (body.added) return { ok: true };
    const r = await ask<{ say: string; pieces: { id: string; title: string; price: string }[] }>({ do: "example", say: body.say, talk }); talk = [...talk, line("shopper", String(body.say)), line("agent", r.say, r.pieces.map(({ id, title, price }) => ({ id, title, price })))].slice(-12); return r;
  } });
};
export function LiveOnlineAgent() {
  const router = useRouter(), params = useSearchParams(), view = params.get("view") ?? "", from = params.get("return"), [state, setState] = useState<State | null>(null), [error, setError] = useState("");
  const load = useCallback(() => { setError(""); ask().then((s) => { setState(s); // Orders read more than an hour ago are read again, quietly: the page already shows the last known figures.
    if (s.set && s.seen && s.ordersAllowed && (!s.ordersAt || Date.now() - Date.parse(s.ordersAt) > 3_600_000)) ask({ do: "orders" }).then(setState, () => undefined); }, (e: Error) => setError(e.message)); }, []);
  // Sold out pieces has its own switch and its own list, so it opens whether or not the chat was ever set up. Coming back from it reads this page again.
  const soldOut = view === "soldout" || view.startsWith("soldout:"); useEffect(() => { if (!soldOut) load(); }, [soldOut, load]);
  useEffect(() => { document.querySelector(".cx-screen > .more-body")?.scrollTo({ top: 0 }); }, [view]);
  // The view is in the address, so the phone's own Back button moves one screen.
  const go = (next: string, replace = false) => window.history[replace ? "replaceState" : "pushState"]({ oa: true }, "", next ? `${HERE}?view=${encodeURIComponent(next)}` : HERE);
  // Opened from an item: Back goes to that item, not to a page the owner never saw.
  const back = () => { if (view && window.history.state?.oa) window.history.back(); else if (view && from) router.push(safeMoreReturn(from, "/more/products")); else if (view) go("", true); else router.push("/more/integrations/shopify"); };
  const name = state?.settings.name || "Online agent", address = state?.address ?? "";
  const tryIt = useCallback<TryIt>((into) => startChat({ into, name, root: `https://${address}/`, send: (body) => (body.added ? Promise.resolve({ ok: true }) : ask({ do: "try", say: body.say, chat: body.chat })) }), [name, address]);
  if (soldOut) return <LiveSoldOut view={view} go={go} back={back} />;
  if (!state) return <MoreSurface title="Online agent" back="/more/integrations/shopify" operationalHeader className="cx-screen">{error ? <><Notice tone="error" title="It could not be opened">{error}</Notice><Button onClick={load}>Retry</Button></> : <p className="cx-status" role="status">Opening…</p>}</MoreSurface>;
  return <OnlineAgent state={state} view={view} go={go} back={back} tryIt={tryIt} tryExample={tryExample} act={async (body) => { const next = await ask(body); setState(next); return next; }} />;
}
