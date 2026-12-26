"use client";
/**
 * Sold out pieces, for a shop's owner: what shoppers asked for on the shop's own Shopify pages, and what to do about it. Figma, "90 ·
 * Proposed" W1 and W2 (3218:4675, 3220:4849), agreed by Maadhavan on 26 December 2026. It has no menu of its own: the switch sits with the
 * online agent, and one line shows on the item. The owner messages people from their own WhatsApp; nothing here sends anything.
 */
import { useEffect, useState, type ReactNode } from "react";
import { KEEP_DAYS, messageFor, type Asked, type SoldOut } from "@/lib/online-agent/asks";
import { Heading, NavRow, Notice, RecordRow, Value } from "../connections/parts";
import { Button, Sheet } from "../ui";
import { Frame, OnStore, useAct } from "./parts";

export type Known = { rows: { label: string; value: string }[]; /** Made in this shop, or nobody knows. */ make: boolean; entity: string | null; /** Free pieces of this size in the shop. */ shop: number | null };
type Props = {
  state: SoldOut; view: string; go: (view: string, replace?: boolean) => void; back: () => void; act: (body: Record<string, unknown>) => Promise<SoldOut>;
  /** What Threadflo knows about the matched item. */ known: (variant: string) => Promise<Known>; /** The owner opened WhatsApp for this person. */ opened: (id: string) => void; makeHref: (variant: string, entity: string | null) => string;
};
const times = (n: number) => (n === 1 ? "Once" : `${n.toLocaleString("en-IN")} times`);
const people = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "person is" : "people are"} waiting`;

export function SoldOutPages(props: Props) {
  const { state, view, back } = props, at = view.slice("soldout:".length), piece = [...state.pieces, ...state.stopped].find((p) => p.variant === at);
  if (at === "store") return <OnStore editor={state.editor} back={back}>{state.live ? null : <Notice tone="attention" title="Asking is off">Shoppers see nothing until you also turn it on here.</Notice>}</OnStore>;
  if (at) return piece ? <AskedFor key={at} {...props} piece={piece} /> : <Frame title="Asked for online" back={back}><p className="cx-status">Nobody is waiting for this piece any more.</p></Frame>;
  return state.live ? <On {...props} /> : <Off {...props} />;
}

/** What an owner sees before turning it on: a shopper's side and their own, on a made-up shop. */
function Off({ state, go, back, act }: Props) {
  const { busy, error, run } = useAct(act);
  return <Frame title="Sold out pieces" context="Off" back={back} error={error} footer={<Button variant="primary" loading={busy} disabled={!state.connected} onClick={() => run({ do: "live", on: true }, () => { if (!state.seen) go("soldout:store"); })}>Turn it on</Button>}>
    {state.connected ? null : <Notice tone="attention" title="Connect Shopify first">The box sits on your own store’s pages, so Threadflo needs to be able to read it.</Notice>}
    <Heading>What a shopper sees</Heading><p className="cx-status">An example from a made-up shop.</p>
    <div className="oa-soldout" role="img" aria-label="Under the shop’s Sold out button, a box: Want one in XL? Kesar Lane can message you if there is another. Ask for XL.">
      <span className="oa-soldout-own">Sold out</span><div><b>Want one in XL?</b><i>Kesar Lane can message you if there is another.</i><span>Ask for XL</span></div>
    </div>
    <Heading>What you see, on the item</Heading>
    <RecordRow title="Asked for online" detail="4 waiting for XL · tapped 23 times this week" chevron={false} />
    <p className="cx-status">Taps are counted without names. A number is kept for {KEEP_DAYS} days, then deleted.</p>
    <Notice title="It never does these">It does not follow a shopper, message anyone, promise a piece or change your store. You decide.</Notice>
  </Frame>;
}

const row = (piece: Asked, go: Props["go"], value = piece.waiting ? `${piece.waiting.toLocaleString("en-IN")} waiting` : "") =>
  <RecordRow key={piece.variant} title={piece.title} detail={(piece.back ? [piece.choice, "on your store again"].filter(Boolean).join(" · ") : piece.line) || "Sold out"} value={value} onClick={() => go(`soldout:${piece.variant}`)} />;
function On({ state, go, back, act }: Props) {
  const { busy, error, run } = useAct(act), stopped = state.stopped.filter((p, i, all) => !p.whole || all.findIndex((o) => o.whole && o.product === p.product) === i); // A whole piece is one row, however many sizes it had.
  return <Frame title="Sold out pieces" context={state.address} back={back} error={error} footer={<Button loading={busy} onClick={() => run({ do: "live", on: false })}>Turn it off</Button>}>
    {!state.connected ? <Notice tone="attention" title="Shopify is not connected">Shoppers cannot ask now. Connect the store again to carry on.</Notice>
      : state.seen ? <Notice tone="success" title="On">Shoppers can ask for a sold out piece on {state.address}.</Notice> : <Notice tone="attention" title="On, but no shopper has used it yet">Put it on your store once, in Shopify.</Notice>}
    {state.stale ? <Notice tone="attention" title="Shopify could not be read">Names and stock are from the last time it could.</Notice> : null}
    {state.seen ? null : <NavRow title="Put it on my store" onClick={() => go("soldout:store")} />}
    {state.pieces.length ? <section aria-label="Asked for online"><Heading>Asked for online</Heading>{state.pieces.map((p) => row(p, go))}</section> : state.seen ? <p className="cx-status">Nobody is waiting for a sold out piece now.</p> : null}
    {stopped.length ? <section aria-label="Not making again"><Heading>Not making again</Heading>{stopped.map((p) => row(p, go, ""))}</section> : null}
    {state.seen ? <section aria-label="Manage"><Heading>Manage</Heading><NavRow title="Put it on my store" onClick={() => go("soldout:store")} /></section> : null}
  </Frame>;
}

function AskedFor({ state, piece, go, back, act, known: load, opened, makeHref }: Props & { piece: Asked }) {
  const { busy, error, run } = useAct(act), [known, setKnown] = useState<Known | null | undefined>(undefined), [done, setDone] = useState<string[]>([]), [sure, setSure] = useState(false);
  useEffect(() => { let here = true; load(piece.variant).then((k) => { if (here) setKnown(k); }, () => { if (here) setKnown(null); }); return () => { here = false; }; }, [load, piece.variant]);
  const waiting = piece.people.map((p) => (done.includes(p.id) ? { ...p, messaged: true } : p)), next = waiting.find((p) => !p.messaged), left = waiting.filter((p) => !p.messaged).length, size = piece.bySize && piece.choice ? ` in ${piece.choice}` : "", others = [...state.pieces].filter((p) => piece.siblings.includes(p.variant));
  const message = (id: string) => { setDone((d) => [...d, id]); opened(id); };
  // Nobody said which size: then what is in stock for one of them says nothing.
  const make = known === undefined || known?.make !== false, inShop = !piece.back && !piece.whole && known?.shop ? known.shop : 0, numbers = waiting.length > 0 || others.some((p) => p.people.length > 0);
  const stop = (whole: boolean) => run({ do: "stop", variant: piece.variant, on: true, whole }, () => setSure(false));
  let footer: ReactNode;
  if (piece.stopped) footer = <Button variant="primary" loading={busy} onClick={() => run({ do: "stop", variant: piece.variant, on: false, whole: piece.whole })}>Let shoppers ask again</Button>;
  else if (piece.back && next) footer = <a className="tf-button tf-action-primary tf-primary" href={next.href} target="_blank" rel="noreferrer" onClick={() => message(next.id)}>Message the next one</a>;
  else footer = <>{make ? <a className="tf-button tf-action-primary tf-primary" aria-disabled={known === undefined || undefined} href={known === undefined ? undefined : makeHref(piece.variant, known?.entity ?? null)}>Make more{size}</a> : null}<Button disabled={busy} onClick={() => setSure(true)}>Not making it again</Button></>;
  return <Frame title="Asked for online" context={[piece.title, piece.choice].filter(Boolean).join(" · ")} back={back} error={error} footer={footer}>
    {piece.stopped ? <Notice title="You are not making it again">Shoppers no longer see the box on this piece.</Notice> : null}
    {piece.back ? <Notice tone="success" title={`${piece.left ? `${piece.left.toLocaleString("en-IN")}${size}` : piece.bySize && piece.choice ? piece.choice : "It"} ${piece.left && piece.left > 1 ? "are" : "is"} on your store again`}>{left ? `${people(left)}. The oldest come first.` : "Everybody who asked has been messaged."}</Notice>
      : inShop ? <Notice tone="attention" title={`${inShop.toLocaleString("en-IN")}${size} in the shop, but your store says sold out`}>Change the stock in Shopify first, so the page you send people to can sell it.</Notice> : null}
    {piece.back || piece.stopped ? null : <div className="oa-known">{piece.week ? <Value label="Tapped this week" value={times(piece.week)} /> : piece.opens ? <Value label="Page opened this week" value={times(piece.opens)} /> : null}{piece.whole ? null : known?.rows.map((r) => <Value key={r.label} label={r.label} value={r.value} />)}</div>}
    {waiting.length ? <section aria-label="Waiting"><Heading>{piece.back ? "Message them" : left ? `${left.toLocaleString("en-IN")} waiting${left > 1 ? ", oldest first" : ""}` : "Messaged"}</Heading>
      {waiting.map((p) => <a key={p.id} className="tf-directory-row" href={p.href} target="_blank" rel="noreferrer" onClick={() => message(p.id)}>
        <span className="tf-directory-identity"><strong>{p.phone}</strong><small>Asked {p.asked}{p.ifLeft && !p.messaged ? " · if one is left" : ""}</small></span>{p.messaged ? <span className="tf-directory-value">Messaged</span> : piece.back ? <span className="tf-directory-value">Message</span> : null}<img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" />
      </a>)}</section> : piece.stopped ? null : <p className="cx-status">Nobody has left a number yet.</p>}
    {waiting.length && piece.back ? <section aria-label="The message"><Heading>WhatsApp opens with</Heading><p className="oa-words">{messageFor(state.shop, { title: piece.title, choice: piece.choice, bySize: piece.bySize }, true, piece.url)}</p><p className="cx-status">You read it and press send. Each number is deleted after {KEEP_DAYS} days.</p></section>
      : waiting.length ? <p className="cx-status">Open one to message them on WhatsApp. Each number is deleted after {KEEP_DAYS} days.</p> : null}
    {others.length ? <section aria-label="Also sold out"><Heading>Also sold out</Heading>{others.map((p) => row(p, go))}</section> : null}
    {sure ? <Sheet title="Not making it again?" onClose={() => setSure(false)} paused={busy} compact className="cx-sheet"><div className="cx-sheet-body">
      <p>{numbers ? "The numbers left for it will be deleted now, and shoppers" : "Shoppers"} will no longer see the box. You can let them ask again later.</p>
      {piece.choice ? <Button variant="danger" loading={busy} onClick={() => stop(false)}>Just {piece.choice}</Button> : null}<Button variant="danger" loading={busy} onClick={() => stop(Boolean(piece.choice) || piece.whole)}>{piece.choice ? "The whole piece" : "Not making it again"}</Button><Button onClick={() => setSure(false)} disabled={busy}>Keep it</Button>
    </div></Sheet> : null}
  </Frame>;
}
