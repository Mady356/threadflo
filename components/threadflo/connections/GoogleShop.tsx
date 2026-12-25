"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { copyText } from "@/lib/share/native";
import { NAME_MOST, nameProblem, STOCK, tidy, WHY, type GoogleChange, type GoogleItem, type GoogleView } from "@/lib/google-shop/model";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { MoreSurface } from "../MoreSurface";
import { Button, SearchInput, Sheet } from "../ui";
import { ConnectField, Heading, Notice, RecordRow, when } from "./parts";
import "./google-shop.css";

export type GoogleCall = (change?: GoogleChange) => Promise<GoogleView>;
const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`, count = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
const DAY = 86_400_000, PART = 200;

/** Show your shop on Google. Proposed screens, not yet approved: only businesses named in THREADFLO_GOOGLE_SHOP see them. */
export function GoogleShop() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId;
  const call = useCallback<GoogleCall>(async (change) => {
    const response = await fetch(`/api/integrations/google-shop${change ? "" : `?entity=${entity}`}`, change ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entity, ...change }) } : { cache: "no-store" }), body = await response.json().catch(() => null);
    if (!response.ok || !body?.shop) throw Error(body?.error || "Something went wrong. Try again.");
    return body;
  }, [entity]);
  return entity ? <GoogleScreens key={entity} call={call} /> : <Page title="Google"><p className="cx-status" role="status">Opening…</p></Page>;
}
const Page = ({ title, context, onBack, footer, children }: { title: string; context?: string; onBack?: () => void; footer?: ReactNode; children: ReactNode }) => <MoreSurface title={title} context={context} back="/more/integrations" onBack={onBack} operationalHeader className="cx-screen gs" footer={footer}>{children}</MoreSurface>;

export function GoogleScreens({ call }: { call: GoogleCall }) {
  const [view, setView] = useState<GoogleView | null>(null), [page, setPage] = useState<"home" | "items" | "places" | "connect">("home"), [error, setError] = useState(""), [busy, setBusy] = useState(false), [stopping, setStopping] = useState(false);
  const run = useCallback(async (changes: (GoogleChange | undefined)[], then?: () => void) => { setBusy(true); setError(""); try { let latest: GoogleView | null = null; for (const change of changes) latest = await call(change); if (latest) setView(latest); then?.(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }, [call]);
  useEffect(() => { void run([undefined]); }, [run]);
  const go = (next: typeof page) => { setError(""); setPage(next); window.scrollTo(0, 0); }, home = () => go("home"), wrong = error && <Notice tone="error" title="That did not work">{error}</Notice>;
  if (!view) return <Page title="Google">{error ? <>{wrong}<Button onClick={() => void run([undefined])}>Try again</Button></> : <p className="cx-status" role="status">Checking your items…</p>}</Page>;
  const shared = { view, busy, wrong, run, home }, set = Boolean(view.shop.places.length && view.shop.storeCode);
  if (page === "items") return <Items {...shared} next={set ? home : () => go(view.shop.places.length ? "connect" : "places")} />;
  if (page === "places") return <Places {...shared} next={view.shop.storeCode ? home : () => go("connect")} />;
  if (page === "connect") return <Connect {...shared} />;

  const shown = view.items.filter((i) => i.shown), stuck = shown.filter((i) => i.why).length, { shop } = view, quiet = shop.lookedAt && Date.now() - Date.parse(shop.lookedAt) > 3 * DAY;
  if (!shown.length) return <Page title="Google" footer={<Button variant="primary" onClick={() => go("items")}>Choose items</Button>}>
    {wrong}<Notice title="People nearby can find what you have">When someone searches Google for a piece you stock, it can show the photo, the price and that it is in your shop. It is free.</Notice>
    <section className="gs-says"><Heading>What Google gets</Heading><p>The photo, name, colour and price of the items you choose.</p><p>Whether each one is in the shop, nearly gone or sold out.</p></section>
    <section className="gs-says"><Heading>What it never gets</Heading><p>How many pieces you have, what you paid, your suppliers, your item codes or your customers.</p></section>
  </Page>;
  return <Page title="Google" context={view.branch} footer={<>{shop.paused ? <Button variant="primary" loading={busy} onClick={() => void run([{ do: "resume" }])}>Show on Google again</Button> : !shop.lookedAt ? <Button variant="primary" onClick={() => go(shop.places.length ? "connect" : "places")}>Connect Google</Button> : null}{shop.lookedAt && !shop.paused && <Button onClick={() => setStopping(true)}>Stop showing on Google</Button>}</>}>
    {wrong}
    {shop.paused ? <Notice tone="attention" title="Not shown on Google now">Google takes the items down in about a day. What you chose is kept.</Notice>
      : !shop.lookedAt ? <Notice tone="attention" title={set ? "Google has not looked yet" : "Not on Google yet"}>{set ? "Once both links are in Google Merchant Center, it opens them within a day." : "Connect Google once. Until then nobody can see these items."}</Notice>
      : quiet ? <Notice tone="error" title={`Google has not looked since ${when(shop.lookedAt)}`}>Open Google Merchant Center and check that the two links are still there.</Notice>
      : <Notice tone="success" title={`Google last looked ${when(shop.lookedAt)}`}>It looks about once a day, so a sale or a new price can take a day to show.</Notice>}
    <section aria-label="Your shop on Google">
      <RecordRow title="Items" detail={stuck ? `${count(stuck, "item")} waiting for something` : "What a buyer can find"} value={shown.length.toLocaleString("en-IN")} onClick={() => go("items")} />
      <RecordRow title="What counts as the shop" detail={shop.places.map((id) => view.places.find((p) => p.id === id)?.name).filter(Boolean).join(", ") || "Not chosen yet"} value={shop.places.length ? "" : "Choose"} onClick={() => go("places")} />
      <RecordRow title="Connect Google" detail={shop.storeCode ? `Store code ${shop.storeCode}` : "Store code and two links"} value={shop.lookedAt ? "Done" : "To do"} onClick={() => go("connect")} />
    </section>
    {shop.lookedAt && !shop.paused && <p className="cx-status">Google decides what it shows. If an item is missing, Google Merchant Center says why.</p>}
    {stopping && <Sheet title="Stop showing on Google?" onClose={() => setStopping(false)} paused={busy} compact className="cx-sheet"><div className="cx-sheet-body">
      <p>Google takes your items down in about a day, and their photos stop opening. What you chose is kept.</p>
      <Button variant="danger" loading={busy} onClick={() => void run([{ do: "pause" }], () => setStopping(false))}>Stop showing</Button><Button onClick={() => setStopping(false)} disabled={busy}>Keep showing</Button>
    </div></Sheet>}
  </Page>;
}
type Shared = { view: GoogleView; busy: boolean; wrong: ReactNode; run: (changes: (GoogleChange | undefined)[], then?: () => void) => Promise<void>; home: () => void };

function Items({ view, busy, wrong, run, home, next }: Shared & { next: () => void }) {
  const [names, setNames] = useState<Record<string, string>>({}), [picked, setPicked] = useState(() => new Set(view.items.filter((i) => i.shown).map((i) => i.id))), [query, setQuery] = useState(""), [open, setOpen] = useState<GoogleItem | null>(null);
  const nameOf = (i: GoogleItem) => names[i.id] ?? i.name, needs = (i: GoogleItem) => !nameOf(i), pick = (ids: string[], on: boolean) => setPicked((old) => { const all = new Set(old); for (const id of ids) if (on) all.add(id); else all.delete(id); return all; });
  const add = view.items.filter((i) => picked.has(i.id) && (!i.shown || nameOf(i) !== i.name)), stop = view.items.filter((i) => i.shown && !picked.has(i.id)), ready = view.items.filter((i) => !i.shown && !needs(i)), every = ready.length > 0 && ready.every((i) => picked.has(i.id));
  const save = () => void run([...parts(add).map((some) => ({ do: "show" as const, items: some.map((i) => ({ id: i.id, name: nameOf(i) })) })), ...parts(stop).map((some) => ({ do: "stop" as const, items: some.map((i) => i.id) }))], next);
  const found = (i: GoogleItem) => `${nameOf(i)} ${i.title}`.toLowerCase().includes(query.trim().toLowerCase());
  const list = (items: GoogleItem[]) => items.filter(found).map((i) => <div className="gs-item" key={i.id}>
    <label>{needs(i) ? <span className="gs-gap" aria-hidden /> : <input type="checkbox" checked={picked.has(i.id)} onChange={(e) => pick([i.id], e.target.checked)} aria-label={nameOf(i)} />}
      {/* eslint-disable-next-line @next/next/no-img-element -- private pictures do not go through the shared optimiser */}
      {i.photo ? <img src={i.photo} alt="" loading="lazy" /> : <span className="gs-none" aria-hidden />}
      <span className="gs-words"><strong>{nameOf(i) || i.title || "No name"}</strong>{needs(i) ? <small className="gs-fix">Needs a name buyers can read</small> : i.why ? <small className="gs-fix">Not on Google now: {WHY[i.why].toLowerCase()}</small> : <small>{[i.price !== null && rupees(i.price), STOCK[i.stock]].filter(Boolean).join(" · ")}</small>}</span></label>
    <button type="button" className="gs-edit" onClick={() => setOpen(i)} aria-label={`Change the name of ${nameOf(i) || i.title}`}>{needs(i) ? "Name it" : <img src="/approved/icons/sales-draft-rename.svg" width="18" height="18" alt="" />}</button>
  </div>);
  const on = view.items.filter((i) => i.shown), off = view.items.filter((i) => !i.shown);
  return <Page title="Items for Google" context={`${picked.size.toLocaleString("en-IN")} chosen`} onBack={home} footer={<Button variant="primary" loading={busy} disabled={!add.length && !stop.length} onClick={save}>{stop.length && !add.length ? `Take ${count(stop.length, "item")} off` : on.length ? "Save" : add.length ? `Show ${count(add.length, "item")} on Google` : "Choose items to show"}</Button>}>
    {wrong}
    {view.items.length > 12 && <SearchInput value={query} onChange={setQuery} placeholder="Search items" />}
    {on.length > 0 && <section><Heading>On Google</Heading>{list(on)}</section>}
    {off.length > 0 && <section><div className="gs-head"><Heading>{on.length ? "Ready to add" : "Ready for Google"}</Heading>{ready.length > 1 && <button type="button" onClick={() => pick(ready.map((i) => i.id), !every)}>{every ? "Choose none" : `Choose all ${ready.length.toLocaleString("en-IN")}`}</button>}</div>{list(off)}</section>}
    {!view.items.length && <Notice tone="attention" title="No item is ready yet">An item needs a photo, a price and a piece in the shop.</Notice>}
    {view.left.length > 0 && <section><Heading>Not ready</Heading><dl className="gs-left">{view.left.map((l) => <div key={l.why}><dt>{WHY[l.why]}</dt><dd>{l.count.toLocaleString("en-IN")}</dd></div>)}</dl><p className="cx-status">Add the photo or price in Items, and they appear here.</p></section>}
    {view.unchecked > 0 && <p className="cx-status">{count(view.unchecked, "older item")} were not looked at.</p>}
    <p className="cx-status">Google refuses photos with writing or a logo added on top.</p>
    {open && <NameSheet item={open} name={nameOf(open)} onClose={() => setOpen(null)} onSave={(name) => { setNames({ ...names, [open.id]: name }); pick([open.id], true); setOpen(null); }} />}
  </Page>;
}
const parts = <T,>(all: T[]) => Array.from({ length: Math.ceil(all.length / PART) }, (_, i) => all.slice(i * PART, (i + 1) * PART));

function NameSheet({ item, name, onSave, onClose }: { item: GoogleItem; name: string; onSave: (name: string) => void; onClose: () => void }) {
  const [text, setText] = useState(name), [error, setError] = useState("");
  const save = () => { const problem = nameProblem(text); if (problem) setError(problem); else onSave(tidy(text)); };
  return <Sheet title="Name on Google" onClose={onClose} compact className="cx-sheet"><form className="cx-sheet-body" onSubmit={(e) => { e.preventDefault(); save(); }}>
    {/* eslint-disable-next-line @next/next/no-img-element -- private pictures do not go through the shared optimiser */}
    {item.photo && <img className="gs-large" src={item.photo} alt={name || item.title} />}
    <p>What a buyer would call it, with its colour. In Threadflo it is {item.title || "not named"}, and stays so.</p>
    <ConnectField label="Name" error={error}><input value={text} maxLength={NAME_MOST} placeholder="Maroon silk saree" onChange={(e) => { setText(e.target.value); setError(""); }} autoFocus /></ConnectField>
    <Button variant="primary" type="submit">Use this name</Button>
  </form></Sheet>;
}

function Places({ view, busy, wrong, run, home, next }: Shared & { next: () => void }) {
  const [picked, setPicked] = useState(view.shop.places);
  return <Page title="What counts as the shop" onBack={home} footer={<Button variant="primary" loading={busy} disabled={!picked.length} onClick={() => void run([{ do: "shop", places: picked }], next)}>Save</Button>}>
    {wrong}<p className="cx-status">Choose every place a customer can buy from today, such as the store room behind the shop. Leave out a godown somewhere else.</p>
    <div>{view.places.map((p) => <label className="gs-place" key={p.id}><input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((id) => id !== p.id))} /><strong>{p.name}</strong></label>)}</div>
  </Page>;
}

function Connect({ view, busy, wrong, run, home }: Shared) {
  const { shop } = view, [code, setCode] = useState(shop.storeCode), saved = Boolean(shop.storeCode) && code.trim() === shop.storeCode;
  return <Page title="Connect Google" onBack={home} footer={<Button variant="primary" onClick={home}>{shop.lookedAt ? "Done" : "I have done these"}</Button>}>
    {wrong}<p className="cx-status">Once, best on a computer. Google may name its menus a little differently.</p>
    <ol className="gs-steps">
      <Step title="Your shop on Google Maps">You need a Google Business Profile for this shop, verified by Google.<Out href="https://business.google.com/">Open Business Profile</Out></Step>
      <Step title="A code for the shop">In the Business Profile: the menu, Business Profile settings, Advanced settings, Store code. Type the same code in both places.
        <form onSubmit={(e) => { e.preventDefault(); void run([{ do: "shop", storeCode: code }]); }}><ConnectField label="Store code"><input value={code} maxLength={64} placeholder="SHOP1" autoCapitalize="characters" autoComplete="off" onChange={(e) => setCode(e.target.value)} /></ConnectField><Button type="submit" loading={busy} disabled={!code.trim() || saved}>{saved ? "Saved" : "Save the code"}</Button></form></Step>
      <Step title="Google Merchant Center">Sign in with the same Google account and add your shop. Then: Settings, Add-ons, Free local listings, India. For the product page, choose “Product pages without in-store availability”.<Out href="https://merchants.google.com/">Open Merchant Center</Out></Step>
      <Step title="The link to your items">Products, Add products, Add products from a file, Enter a link to your file.<Copy value={shop.links?.items} /></Step>
      <Step title="The link to your stock">A day after the store code, because Google needs that long to see it: Settings, Data sources, Supplemental sources, Add local inventory, from a file, Enter a link to your file. Choose the same country and language as the first link.{!shop.storeCode ? <em>Save the store code first.</em> : !shop.places.length ? <em>First choose what counts as the shop.</em> : <Copy value={shop.links?.stock} />}</Step>
      <Step title="Google checks the shop">In Free local listings, press Request inventory verification. Google writes to you and may ask for photos of pieces with their price tags.</Step>
    </ol>
  </Page>;
}
const Step = ({ title, children }: { title: string; children: ReactNode }) => <li><strong>{title}</strong><div>{children}</div></li>;
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="tf-button" href={href} target="_blank" rel="noreferrer">{children}</a>;
function Copy({ value }: { value?: string }) {
  const [state, setState] = useState("Copy the link");
  if (!value) return <em>Choose your items first.</em>;
  return <><code>{value}</code><Button onClick={async () => { setState((await copyText(value)) ? "Copied" : "Hold the link to copy it"); }}>{state}</Button></>;
}
