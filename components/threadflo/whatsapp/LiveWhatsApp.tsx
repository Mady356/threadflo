"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Empty, Screen } from "@/components/threadflo/ui";
import { startFromWhatsapp } from "@/lib/whatsapp/start";
import type { Action, State } from "@/lib/whatsapp/model";
import { WhatsApp } from "./WhatsApp";

async function ask(action?: Action): Promise<State> {
  const response = await fetch("/api/whatsapp", { cache: "no-store", credentials: "include", ...(action ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action) } : {}) }).catch(() => { throw Error("No connection. Check your internet and try again."); });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || "That did not work. Try again.");
  return body as State;
}
/** Lives in the layout, so moving between its screens keeps what was loaded. */
export function LiveWhatsApp() {
  const { data, loading, refresh } = useWorkspaceBootstrap(), on = Boolean(data?.whatsapp), router = useRouter(), pathname = usePathname(), moved = useRef(false);
  const [state, setState] = useState<State | null>(null), [error, setError] = useState(""), turn = useRef(0);
  const load = useCallback(() => { const mine = ++turn.current; setError(""); void ask().then((s) => { if (mine === turn.current) setState(s); }, (e: Error) => { if (mine === turn.current) setError(e.message); }); }, []);
  useEffect(() => { if (!on) return; load(); const again = () => { if (document.visibilityState === "visible") load(); }; document.addEventListener("visibilitychange", again); return () => document.removeEventListener("visibilitychange", again); }, [on, load]);
  // While a number is being linked, or its chats are arriving, the page keeps up by itself.
  const coming = state !== null && (state.link.step === "waiting" || state.link.step === "code" || (state.linked && !state.chats.length));
  useEffect(() => { if (!coming) return; const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 4000); return () => clearInterval(t); }, [coming, load]);
  // A tap answers with the new state. Any read that started before it is dropped.
  const act = async (action: Action) => { const mine = ++turn.current, next = await ask(action); if (mine === turn.current) setState(next); if (action.do === "part") refresh(); return next; };
  const go = (path: string, replace?: boolean) => { moved.current = true; const href = path ? `/whatsapp/${path}` : "/whatsapp"; if (replace) router.replace(href); else router.push(href); };
  const finish = async (id: string) => { const entity = data?.activeEntityId; if (!entity) throw Error("Choose a branch in More, then try again."); moved.current = true; router.push((await startFromWhatsapp(id, entity)).href); };
  if (!on) return loading && !data ? <div className="tf-loading" role="status">Opening…</div> : <Screen title="Page not found" back="/" detail><Empty title="This page is unavailable" /></Screen>;
  if (!state) return error ? <Screen title="WhatsApp" back="/" detail><Empty title={error} /><button type="button" className="tf-button tf-primary" onClick={load}>Try again</button></Screen> : <div className="tf-loading" role="status">Opening…</div>;
  return <WhatsApp state={state} act={act} finish={finish} path={pathname.replace(/^\/whatsapp\/?/, "")} go={go} settings={Object.values(state.parts).some(Boolean) ? undefined : () => router.push("/more")} back={() => (moved.current ? router.back() : go("", true))} />;
}
