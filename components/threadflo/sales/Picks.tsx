"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { addDays, comingWords, DAYS_OPEN, indiaDay, longDay, plural, priceWords, rowWords, sendMessage, stockWords, whatsappLink, type PicksChange, type PicksDetail, type PicksOffer, type PicksRow, type PicksShop } from "@/lib/picks/model";
import { copyText } from "@/lib/share/native";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { ProductionFlow } from "../production/ProductionFlow";
import { Alert, Button, DirectoryRecord, EditableField, Photo, Sheet, TaskHeader } from "../ui";
import "./sales-v2.css";
import "./picks.css";
/** Picks, for the shop's staff (docs/integrations/picks-link.md, Figma 3232:5028 and 3232:5030). Off unless the business is named in THREADFLO_PICKS. */
export const usePicksOn = () => useWorkspaceBootstrap().data?.picks === true;

async function ask<T>(entity: string, query: Record<string, string> | null, change?: PicksChange, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/sales/picks${change ? "" : `?${new URLSearchParams({ entity, ...query })}`}`, change ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entity, ...change }) } : { cache: "no-store", signal }), body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || "That did not work. Try again."); return body as T;
}
const wrong = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");
/** A phone may refuse a new window after a wait. Then the button that is left opens it. */
const openWhatsApp = (href: string) => { const opened = window.open(href, "_blank"); if (opened) opened.opener = null; return Boolean(opened); };
const Piece = ({ name, detail, photo, onRemove }: { name: string; detail: string; photo: string | null; onRemove?: () => void }) => <div className="pk-piece"><Photo src={photo} icon={<span className="pk-none">No photo</span>} /><span><strong>{name}</strong><small>{detail}</small></span>{onRemove ? <button type="button" aria-label={`Leave out ${name}`} onClick={onRemove}><X size={16} strokeWidth={1.8} /></button> : null}</div>;
const Choice = ({ title, detail, on, change, disabled }: { title: string; detail: string; on: boolean; change: (on: boolean) => void; disabled: boolean }) => <label className="pk-choice"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => change(e.target.checked)} /><span><strong>{title}</strong><small>{detail}</small></span></label>;

/** The pieces she liked, what goes on her page, and the shop's own WhatsApp with the link in it. */
export function SendPicks({ entity, location, customer, liked, onClose, onRemove, onSent }: { entity: string; location: string; customer: { id: string; name: string; phone: string }; liked: string[]; onClose: () => void; onRemove: (id: string) => void; onSent: () => void }) {
  const router = useRouter(), [offer, setOffer] = useState<PicksOffer | null>(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0), [prices, setPrices] = useState(true), [video, setVideo] = useState(true), [details, setDetails] = useState(false), [busy, setBusy] = useState(false), [sent, setSent] = useState<{ id: string; link: string; note: string; kept: string[] } | null>(null);
  // One send is one page, however often it is asked for.
  const [id] = useState(() => crypto.randomUUID()), [asked] = useState(() => liked.slice(0, 12).join(","));
  useEffect(() => {
    const controller = new AbortController(); setError("");
    ask<PicksOffer>(entity, { location, items: asked }, undefined, controller.signal).then((found) => { setOffer(found); if (!found.shop && found.canSetShop) setDetails(true); }).catch((e) => { if (!controller.signal.aborted) setError(wrong(e)); });
    return () => controller.abort();
  }, [entity, location, asked, attempt]);
  const pieces = (offer?.items ?? []).filter((i) => (sent ? sent.kept.includes(i.id) : liked.includes(i.id))), ready = pieces.filter((i) => i.photo), bare = pieces.length - ready.length, message = (link: string, count = ready.length) => sendMessage(customer.name, count, link), left = liked.length - liked.slice(0, 12).length;
  async function make(how: "whatsapp" | "copy") {
    setBusy(true); setError("");
    try {
      const made = await ask<{ id: string; link: string; pieces: number }>(entity, null, { do: "send", id, location, customer: customer.id, items: ready.map((i) => i.id), prices, video });
      const done = how === "copy" ? await copyText(made.link) : openWhatsApp(whatsappLink(customer.phone, message(made.link, made.pieces)));
      setSent({ ...made, kept: ready.map((i) => i.id), note: how === "copy" ? (done ? "Link copied" : "The link is ready to copy") : done ? "WhatsApp opened with your message" : "The link is ready" }); onSent();
    } catch (e) { setError(wrong(e)); } finally { setBusy(false); }
  }
  // What happened is said at the top, so a long list must not hide it.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error || sent) body.current?.scrollTo({ top: 0 }); }, [error, sent]);
  const until = longDay(addDays(indiaDay(new Date()), DAYS_OPEN));
  return <ProductionFlow label="Send picks" locked={busy} onClose={onClose} className="pk-flow">
    <TaskHeader title="Send picks" context={`${customer.name}${customer.phone ? ` · •••• ${customer.phone.slice(-4)}` : ""}`} onBack={onClose} backLabel="Back to Sales" backDisabled={busy} />
    <div className="pk-body" ref={body}>
      {error ? <Alert title={error} tone="urgent">{offer ? null : <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}</Alert> : null}
      {!offer ? (error ? null : <p role="status" className="pk-note">Getting the pieces…</p>) : <>
        {sent ? <Alert title={sent.note}><p>{sent.note.startsWith("WhatsApp") ? "Press send there. " : ""}Anyone with the link can open it until {until}.</p></Alert> : null}
        {offer.shop ? null : <Alert title="Your shop’s details are missing">{offer.canSetShop ? <Button variant="primary" onClick={() => setDetails(true)}>Add them</Button> : <p>Ask an owner or admin to open Send picks once and add them.</p>}</Alert>}
        <div className="pk-heading"><h2>{plural(pieces.length, "piece")}</h2>{sent ? null : <button type="button" onClick={onClose}>Add</button>}</div>
        <div>{pieces.map((i) => <Piece key={i.id} name={i.name} photo={i.photo} detail={i.photo ? `${priceWords(i.price, i.from).replace("Ask for the price", "No price")} · ${stockWords(i.here, i.elsewhere)}` : "No photo, so it is left out"} onRemove={sent ? undefined : () => onRemove(i.id)} />)}</div>
        {left > 0 && !sent ? <p className="pk-note">A page holds 12 pieces. {plural(left, "more piece")} she liked {left === 1 ? "is" : "are"} not on it.</p> : null}
        {!pieces.length ? <p className="pk-note">No pieces left. Go back and tap the heart on the ones she liked.</p> : bare && !ready.length ? <p className="pk-note">Her page needs photos. Add a photo to one of these first.</p> : null}
        <div className="pk-heading"><h2>On her page</h2>{offer.shop && offer.canSetShop && !sent ? <button type="button" onClick={() => setDetails(true)}>Shop details</button> : null}</div>
        <div><Choice title="Prices" detail="With GST" on={prices} change={setPrices} disabled={busy || Boolean(sent)} /><Choice title="Video call" detail="She can ask for one" on={video} change={setVideo} disabled={busy || Boolean(sent)} /></div>
        <h2>WhatsApp opens with</h2>
        <p className="pk-message">{sent ? message(sent.link) : message("[the link]")}</p>
        {sent ? null : <p className="pk-note">Anyone with the link can open it. It stops on {until}.</p>}
      </>}
    </div>
    <footer className="pk-footer">
      {sent ? <><Button variant="primary" onClick={() => { if (!openWhatsApp(whatsappLink(customer.phone, message(sent.link)))) window.location.assign(whatsappLink(customer.phone, message(sent.link))); }}>Open WhatsApp</Button><Button onClick={() => router.push(`/sales/picks?id=${sent.id}`)}>See her picks</Button></>
        : <><Button variant="primary" loading={busy} disabled={!offer?.shop || !ready.length} onClick={() => void make("whatsapp")}>Open WhatsApp</Button><Button disabled={busy || !offer?.shop || !ready.length} onClick={() => void make("copy")}>Copy the link</Button></>}
    </footer>
    {details && offer ? <ShopDetails entity={entity} offer={offer} onClose={() => setDetails(false)} onSaved={(shop) => { setOffer({ ...offer, shop }); setDetails(false); }} /> : null}
  </ProductionFlow>;
}
function ShopDetails({ entity, offer, onClose, onSaved }: { entity: string; offer: PicksOffer; onClose: () => void; onSaved: (shop: PicksShop) => void }) {
  const [shop, setShop] = useState<PicksShop>(offer.shop ?? { ...offer.suggest, whatsapp: "" }), [busy, setBusy] = useState(false), [error, setError] = useState(""), type = (key: keyof PicksShop) => (e: { target: { value: string } }) => setShop({ ...shop, [key]: e.target.value });
  const save = async () => { setBusy(true); setError(""); try { onSaved((await ask<{ shop: PicksShop }>(entity, null, { do: "shop", shop })).shop); } catch (e) { setError(wrong(e)); setBusy(false); } };
  return <Sheet title="Your shop on her page" onClose={onClose} paused={busy} initialFocus="container" className="pk-sheet">
    <p>{offer.shop ? "This is what she sees." : "This is what she sees. We ask only once."}</p>
    <EditableField label="Shop name"><input maxLength={80} value={shop.name} onChange={type("name")} /></EditableField>
    <EditableField label="WhatsApp number she replies to"><input type="tel" inputMode="tel" autoComplete="off" maxLength={20} value={shop.whatsapp} onChange={type("whatsapp")} /></EditableField>
    <EditableField label="Address, for the map"><input maxLength={200} value={shop.address} onChange={type("address")} /></EditableField>
    {error ? <p role="alert" className="pk-error">{error}</p> : <p className="pk-note">An owner or admin can change it later here.</p>}
    <Button variant="primary" loading={busy} onClick={() => void save()}>{offer.shop ? "Save" : "Save and go on"}</Button>
  </Sheet>;
}

/** Above the drafts in Draft Sales. If picks are off, none are open or they cannot be read, Draft Sales is as it was. */
export function PicksSent({ entity, query }: { entity: string; query: string }) {
  const on = usePicksOn(), [rows, setRows] = useState<PicksRow[]>([]);
  useEffect(() => { setRows([]); if (!on || !entity) return; const controller = new AbortController(); ask<{ picks: PicksRow[] }>(entity, {}, undefined, controller.signal).then((r) => setRows(r.picks)).catch(() => { /* The drafts below do not wait for these. */ }); return () => controller.abort(); }, [on, entity]);
  const today = indiaDay(new Date()), shown = rows.filter((r) => r.customer.toLowerCase().includes(query.trim().toLowerCase())); if (!shown.length) return null;
  return <section className="pk-sent" aria-label="Picks sent"><h2>Picks sent</h2>{shown.map((r) => <DirectoryRecord key={r.id} name={r.customer} detail={rowWords(r, today)} value={r.hearts ? plural(r.hearts, "heart") : undefined} href={`/sales/picks?id=${r.id}`} />)}</section>;
}

/** What they liked and when they are coming. Totals only. */
export function PicksAnswers() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId || "", on = usePicksOn(), id = useSearchParams().get("id") || "", router = useRouter(), [picks, setPicks] = useState<PicksDetail | null>(null), [error, setError] = useState(""), [stopping, setStopping] = useState(false), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const load = useCallback((signal?: AbortSignal) => { setError(""); ask<PicksDetail>(entity, { id }, undefined, signal).then((p) => { if (live.current) setPicks(p); }).catch((e) => { if (live.current && !signal?.aborted) setError(wrong(e)); }); }, [entity, id]);
  useEffect(() => { if (!entity || !on) return; const controller = new AbortController(); setPicks(null); load(controller.signal); return () => controller.abort(); }, [entity, on, load]);
  // Coming back from WhatsApp shows what changed meanwhile.
  useEffect(() => { const again = () => { if (document.visibilityState === "visible" && entity && on) load(); }; document.addEventListener("visibilitychange", again); return () => document.removeEventListener("visibilitychange", again); }, [entity, on, load]);
  const today = indiaDay(new Date()), clock = (at: string) => { const d = indiaDay(new Date(at)), time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(at)).toLowerCase(); return `${d === today ? "today" : longDay(d)}, ${time}`; };
  const stop = async () => { setBusy(true); try { await ask(entity, null, { do: "stop", id }); router.push("/sales/drafts"); } catch (e) { setError(wrong(e)); setStopping(false); setBusy(false); } };
  const coming = picks && comingWords(picks.coming, today);
  return <section className="sales-v2 pk-answers">
    <TaskHeader title={picks?.customer || "Picks"} context={picks ? `Picks · sent ${clock(picks.sent)}` : undefined} back="/sales/drafts" backLabel="Back to Draft Sales" />
    <div className="pk-body">
      {!on && entity ? <p className="pk-note">Picks are not available yet.</p> : error ? <Alert title={error} tone="urgent">{picks ? null : <Button onClick={() => load()}>Try again</Button>}</Alert> : !picks ? <p role="status" className="pk-note">Opening…</p> : null}
      {picks ? <>
        {picks.closed ? <Alert title="This link has stopped"><p>The page now says these picks have closed.</p></Alert> : coming ? <Alert title={coming}><p>{picks.comingSaid ? `Chosen on the page ${clock(picks.comingSaid)}` : "Chosen on the page"}</p></Alert> : null}
        <h2>{picks.hearts ? "What they liked" : "No hearts yet"}</h2>
        <div>{picks.items.map((i) => <Piece key={i.n} name={i.name} photo={i.photo} detail={[i.hearts ? plural(i.hearts, "heart") : "", stockWords(i.here, i.elsewhere)].filter(Boolean).join(" · ")} />)}</div>
        <div className="pk-heading"><h2>The link</h2>{picks.closed ? null : <button type="button" onClick={() => setStopping(true)}>Stop it now</button>}</div>
        <dl className="pk-facts"><div><dt>Opened</dt><dd>{picks.opens ? plural(picks.opens, "time") : "Not yet"}</dd></div>{picks.closed ? null : <div><dt>Stops by itself on</dt><dd>{longDay(indiaDay(new Date(picks.expires)))}</dd></div>}</dl>
        {picks.closed ? null : <Button variant="navigation" className="pk-copy" onClick={() => void copyText(picks.link).then(setCopied)}>{copied ? "Link copied" : "Copy the link"}</Button>}
      </> : null}
    </div>
    {picks ? <footer className="pk-footer"><Button variant="primary" onClick={() => router.push(`/sales?${new URLSearchParams({ visit: crypto.randomUUID(), customer: picks.customerId, entity })}`)}>Start her sale</Button><a className="tf-button tf-action-secondary" data-tf-action="secondary" href={whatsappLink(picks.phone)} target="_blank" rel="noreferrer">Message her</a></footer> : null}
    {stopping ? <Sheet title="Stop this link?" onClose={() => setStopping(false)} paused={busy} compact className="pk-sheet"><p>The page will say these picks have closed. This cannot be undone, but you can send new ones.</p><Button variant="danger" loading={busy} onClick={() => void stop()}>Stop the link</Button><Button disabled={busy} onClick={() => setStopping(false)}>Keep it open</Button></Sheet> : null}
  </section>;
}
