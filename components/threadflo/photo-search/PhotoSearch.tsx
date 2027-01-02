"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Heart } from "lucide-react";
import { choices, COLOURS, narrowed, NO_WISH, placeWords, priceSteps, ranked, requestText, rupees, sameDesign, shown, summary, swatchOf, type Choice, type Found, type Liked, type Outcome, type Piece, type Wish } from "@/lib/photo-search/model";
import { colourName } from "@/lib/threadflo/shop-colours";
import { Alert, Button, Photo, Sheet, TaskHeader } from "../ui";
import { askPhotoSearch, PhotoPick, ReadyNote, usePhotosReady, wrong } from "./parts";
import "../sales/sales-v2.css";
import "../sales/catalogue.css";
import "../sales/picks.css";
import "./photo-search.css";

const PAGE = 24, same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const flip = (list: string[], value: string) => (list.some((v) => same(v, value)) ? list.filter((v) => !same(v, value)) : [...list, value]);
/** The choices on offer, with any she has already made that nothing fits any more, so they can still be taken back. */
const withChosen = (offered: Choice[], chosen: string[], label = (v: string) => v) => [...offered, ...chosen.filter((v) => !offered.some((o) => same(o.value, v))).map((v) => ({ value: v, label: label(v), count: 0 }))];

function Row({ label, children }: { label: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  // A row opens with what is chosen in view, past the label that stays at its left.
  useEffect(() => {
    const all = row.current, on = all?.querySelector<HTMLElement>('.ps-chip[aria-pressed="true"]'); if (!all || !on) return;
    const frame = all.getBoundingClientRect(), chip = on.getBoundingClientRect(); if (chip.right > frame.right || chip.left < frame.left + 62) all.scrollLeft += chip.left - frame.left - 78;
  }, []);
  return <div ref={row} className="ps-row" role="group" aria-label={label}><span>{label}</span>{children}</div>;
}
function Chip({ on, count, swatch, children, onClick }: { on: boolean; count?: number; swatch?: string; children: ReactNode; onClick: () => void }) {
  return <button type="button" className="ps-chip" aria-pressed={on} onClick={onClick}><span>{swatch ? <i style={{ background: swatch }} aria-hidden="true" /> : null}{children}{count === undefined ? null : <small>{count}</small>}</span></button>;
}
/** One piece the shop has, as a Sales card: what it is, what it costs and where it is. */
function Card({ piece, also, hearts, liked, billed, busy, onOpen, onHeart, onMore }: { piece: Piece; also: string[]; hearts: boolean; liked: boolean; billed: boolean; busy: boolean; onOpen: () => void; onHeart: () => void; onMore?: () => void }) {
  return <article className="wf-catalogue-card ps-card" data-stock-state={piece.here > 0 ? "available" : "elsewhere"}>
    <div className="wf-product-media">
      <button type="button" className="wf-product-image" disabled={busy} onClick={onOpen} aria-label={`Open ${piece.name}${piece.colour ? `, ${piece.colour}` : ""}`}><Photo src={piece.photo} icon={<span className="wf-no-photo">No photo</span>} /></button>
      {piece.here > 0 ? (billed ? <span className="wf-stock-state">On the bill</span> : null) : <span className="wf-stock-state">In another place</span>}
      {hearts ? <button type="button" className="pk-heart" aria-pressed={liked} aria-label={`Customer likes ${piece.name}`} onClick={onHeart}><span><Heart size={18} strokeWidth={1.8} aria-hidden="true" /></span></button> : null}
    </div>
    <button type="button" className="wf-product-name" disabled={busy} onClick={onOpen} title={piece.name}>{piece.name}</button>
    <small>{[piece.colour, piece.fabric].filter(Boolean).join(" · ") || "Colour not set"}</small>
    <small>{piece.price === null ? "Price not set" : rupees(piece.price)} · <span data-here={piece.here > 0}>{placeWords(piece)}</span></small>
    {also.length ? <small>Also in {also.slice(0, 3).join(", ")}{also.length > 3 ? ` and ${also.length - 3} more` : ""}</small> : null}
    {onMore ? <button type="button" className="ps-more" disabled={busy} onClick={onMore}>More like this</button> : null}
  </article>;
}

/**
 * Find from a photo, in Sales. A customer shows a picture; staff see the closest pieces the shop has and narrow them as she
 * talks: another colour, a lower price, only what is here. It also opens from an item's page, to see more like that item.
 * Sales stays underneath, so a piece opens as it always does.
 */
export function PhotoSearch({ entity, location, start, from, hidden, limit, hearts, reactions, bill, onClose, onOpen, onHeart, onRequest }: {
  entity: string; location: string;
  /** The picture the scanner's camera showed when Find from a photo was pressed, ready to have the garment boxed. */
  start: string | null;
  /** An item of the shop's own to start from, with no customer's photo. `at` changes each time it is asked for. */
  from: { id: string; name: string; at: number } | null;
  /** True while Sales shows something of its own on top, such as an item's page. What was found is kept meanwhile. */
  hidden: boolean;
  /** A price limit already set for this visit, offered among the price choices. */
  limit: number | null;
  hearts: boolean; reactions: Record<string, string>;
  /** Items on the bill. With the ones she liked, they tell afterwards whether a search led anywhere. */
  bill: string[];
  onClose: () => void; onOpen: (product: string) => Promise<void>; onHeart: (product: string) => void; onRequest: (text: string) => void;
}) {
  const chosen = [...bill, ...Object.keys(reactions).filter((id) => reactions[id] === "like")], ready = usePhotosReady(entity, true), dialog = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null), scrolled = useRef(0);
  const [first, setFirst] = useState(start), [photo, setPhoto] = useState(""), [found, setFound] = useState<Found | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [wish, setWish] = useState<Wish>(NO_WISH), [like, setLike] = useState<{ product: string; source: Piece | null; design: string; photo: string | null; name: string; pieces: Piece[]; ready: number } | null>(null), [opening, setOpening] = useState(""), [more, setMore] = useState(false), [everyColour, setEveryColour] = useState(false), [amount, setAmount] = useState(""), [showing, setShowing] = useState(PAGE);
  const [note, setNote] = useState<string | null>(null), [saved, setSaved] = useState(false), shownNow = useRef(showing); shownNow.current = showing;
  // What this ask showed, and what was already chosen before it, to say afterwards whether it led anywhere.
  const seen = useRef(new Set<string>()), before = useRef(new Set<string>()), latest = useRef({ found, wish, chosen, saved }); latest.current = { found, wish, chosen, saved };
  // Where the list from her photo was, to come back to the same place after looking at more like one piece.
  const hers = useRef({ top: 0, showing: PAGE });
  const tell = useCallback((said?: Outcome) => {
    const now = latest.current; if (!now.found?.ask) return;
    const outcome = said ?? (now.chosen.some((id) => seen.current.has(id) && !before.current.has(id)) ? "liked" : now.saved ? "nothing" : "shown");
    // Sent as the screen closes, so it must outlive it. Losing one is no loss to the sale.
    void fetch("/api/photo-search", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entity, do: "said", ask: now.found.ask, wish: now.wish, outcome, shown: ranked(now.found.pieces, now.wish).length }) }).catch(() => {});
  }, [entity]);
  useEffect(() => () => tell(), [tell]);
  // A native dialog keeps the rest of Sales out of reach. It steps aside while Sales shows an item's page, and comes back where it was.
  useEffect(() => {
    const element = dialog.current; if (!element) return;
    if (hidden) { scrolled.current = body.current?.scrollTop ?? 0; if (element.open) element.close(); }
    else if (!element.open) { element.showModal(); if (body.current) body.current.scrollTop = scrolled.current; }
  }, [hidden]);
  useEffect(() => { const element = dialog.current; return () => { if (element?.open) element.close(); }; }, []);
  useEffect(() => { if (error) body.current?.scrollTo({ top: 0 }); }, [error]);

  const likeThis = useCallback(async (product: string, name: string, known: Piece | null, signal?: { gone: boolean }, inPlace = false) => {
    const next = await askPhotoSearch<Liked>(entity, { do: "like", location, product }); if (signal?.gone) return;
    for (const p of next.pieces) seen.current.add(p.id);
    setLike({ product, source: next.source ?? known, design: next.design, photo: next.photo, name, pieces: next.pieces, ready: next.ready });
    if (!inPlace) { scrolled.current = 0; setShowing(PAGE); body.current?.scrollTo({ top: 0 }); }
  }, [entity, location]);
  // Item photos that became ready after the answer came, such as ones added since this was last opened: ask once more, in place.
  const caughtUp = !ready.working && ready.ready !== null ? ready.ready : null, again = useRef(""), liking = useRef<string | null>(null); liking.current = like?.product ?? null;
  useEffect(() => {
    if (!like || caughtUp === null || caughtUp === like.ready) return;
    const product = like.product, key = `${product}:${caughtUp}`; if (again.current === key) return; again.current = key;
    likeThis(product, like.name, like.source, { get gone() { return liking.current !== product; } }, true).catch(() => { /* What is on the screen stays. */ });
  }, [like, caughtUp, likeThis]);
  // Asked for from an item's page in Sales: the pieces closest to that item.
  const fromId = from?.id, fromName = from?.name, fromAt = from?.at, [tries, setTries] = useState(0), [asking, setAsking] = useState<"" | "busy" | "failed">(from ? "busy" : "");
  useEffect(() => {
    if (!fromId) return; const signal = { gone: false }; setBusy(true); setAsking("busy"); setError(""); if (!liking.current) hers.current = { top: scrolled.current, showing: shownNow.current };
    likeThis(fromId, fromName || "This item", null, signal).then(() => { if (!signal.gone) setAsking(""); }, (e) => { if (!signal.gone) { setError(wrong(e)); setAsking("failed"); } }).finally(() => { if (!signal.gone) setBusy(false); });
    return () => { signal.gone = true; };
  }, [fromId, fromName, fromAt, tries, likeThis]);

  async function find(data: string) {
    setBusy(true); setError("");
    try {
      const next = await askPhotoSearch<Found>(entity, { do: "find", location, photo: data });
      tell(); seen.current = new Set(next.pieces.map((p) => p.id)); before.current = new Set(chosen);
      setPhoto(data); setFound(next); setFirst(null); setWish(NO_WISH); setLike(null); setAsking(""); setSaved(false); setMore(false); setEveryColour(false); setAmount(""); setShowing(PAGE);
    } catch (e) { setError(wrong(e)); } finally { setBusy(false); }
  }
  async function moreLike(piece: Piece) { if (!like) hers.current = { top: body.current?.scrollTop ?? 0, showing }; setOpening(piece.id); setError(""); try { await likeThis(piece.id, piece.name, piece); } catch (e) { setError(wrong(e)); } finally { setOpening(""); } }
  async function open(product: string) { setOpening(product); setError(""); try { await onOpen(product); } catch (e) { setError(wrong(e)); } finally { setOpening(""); } }
  function another() { tell(); setFound(null); setPhoto(""); setFirst(null); setLike(null); setAsking(""); setError(""); }
  /** A price she named that is not among the ones offered. */
  function limitTo() { const rupees = Number(amount); if (rupees > 0) setWish((now) => ({ ...now, max: rupees })); setAmount(""); }
  function keep() { const text = (note ?? "").trim().slice(0, 300); if (!text) return; onRequest(text); setSaved(true); setNote(null); tell("nothing"); }

  const pool = like ? like.pieces : found ? found.pieces : [], offered = choices(pool, wish), { pieces: list } = shown(pool, wish), named = Array.isArray(wish.colour) ? wish.colour : [];
  const design = like?.design, family = design ? list.filter((p) => p.design === design) : [], rest = design ? list.filter((p) => p.design !== design) : list, steps = priceSteps(pool, wish, limit);
  const kinds = withChosen(offered.kinds, wish.kind ? [wish.kind] : []), fabrics = withChosen(offered.fabrics, wish.fabric), work = withChosen(offered.work, wish.work);
  // A colour the shop has none of can still be named, so that what she asked for is kept. With every colour on offer the row keeps its order, so a chip does not jump when it is tapped.
  const colours = everyColour ? [...offered.colours, ...COLOURS.filter((value) => !offered.colours.some((c) => c.value === value)).map((value) => ({ value, label: colourName(value), count: 0 }))] : withChosen(offered.colours, named, colourName);
  const card = (piece: Piece, withMore = true) => <Card key={piece.id} piece={piece} hearts={hearts} liked={reactions[piece.id] === "like"} billed={bill.includes(piece.id)} busy={Boolean(opening)} also={[...new Set(sameDesign(pool, piece).map((p) => p.colour).filter(Boolean))]} onOpen={() => void open(piece.id)} onHeart={() => onHeart(piece.id)} onMore={withMore ? () => void moreLike(piece) : undefined} />;
  const back = like && found ? () => { setLike(null); setShowing(hers.current.showing); requestAnimationFrame(() => body.current?.scrollTo({ top: hers.current.top })); } : onClose;
  // A design that is sold as its colours has no colour of its own to keep to, so only the look of it is compared.
  const byColour = !like || like.pieces.some((p) => p.near !== null);
  return <dialog ref={dialog} className="pr-flow-page ps-flow" aria-label={like ? "More like this" : "Find from a photo"} onCancel={(e) => { e.preventDefault(); if (!busy && !e.currentTarget.querySelector('[role="dialog"]')) back(); }}>
    <TaskHeader title={like || (asking && !found) ? "More like this" : "Find from a photo"} onBack={back} backLabel={like && found ? "Back to her photo" : "Back to Sales"} backDisabled={busy} />
    <div className="ps-body" ref={body}>
      {error ? <Alert title={error} tone="urgent" /> : null}
      {!found && !like ? (asking ? (asking === "busy" ? <p className="ps-note" role="status">Looking for pieces like {from?.name || "this item"}…</p> : <Button className="ps-show" onClick={() => setTries(tries + 1)}>Try again</Button>) : <>
        <PhotoPick start={first} lead="Take a photo of the picture on her phone, or choose one she sent you. Threadflo shows the closest pieces you have." action="Find pieces like this" busy={busy} onPhoto={(data) => void find(data)} />
        <ReadyNote state={ready} />
      </>) : <>
        {like ? <div className="ps-hers"><button type="button" disabled={Boolean(opening)} aria-label={`Open ${like.source?.name || like.name}${like.source?.colour ? `, ${like.source.colour}` : ""}`} onClick={() => void open(like.product)}>
          <Photo src={like.source?.photo ?? like.photo} icon={<span className="wf-no-photo">No photo</span>} />
          <span><strong>{like.source?.name || like.name}</strong>{like.source ? <small>{[like.source.colour, like.source.price === null ? "" : rupees(like.source.price), placeWords(like.source)].filter(Boolean).join(" · ")}</small> : null}</span>
          <em>Open</em>
        </button></div> : <div className="ps-hers">
          <img src={photo} alt="" />
          <span><strong>Her photo</strong></span>
          <button type="button" className="ps-link" onClick={another}>Another photo</button>
        </div>}
        {pool.length ? <div className="ps-asks" key={like ? like.product : "hers"} aria-label="What she asks for">
          {kinds.length > 1 || wish.kind ? <Row label="Kind">{kinds.map((k) => <Chip key={k.value} on={same(wish.kind, k.value)} count={k.count} onClick={() => setWish({ ...wish, kind: same(wish.kind, k.value) ? "" : k.value })}>{k.label}</Chip>)}</Row> : null}
          <Row label="Colour">
            {byColour ? <Chip on={wish.colour === "photo"} onClick={() => setWish({ ...wish, colour: "photo" })}>{like ? "Same colour" : "As in the photo"}</Chip> : null}
            <Chip on={wish.colour === "any" || (!byColour && wish.colour === "photo")} onClick={() => setWish({ ...wish, colour: "any" })}>Any colour</Chip>
            {colours.map((c) => <Chip key={c.value} on={named.includes(c.value)} count={c.count} swatch={swatchOf(c.value)} onClick={() => { const next = flip(named, c.value); setWish({ ...wish, colour: next.length ? next : "photo" }); }}>{c.label}</Chip>)}
            <button type="button" className="ps-chip" aria-expanded={everyColour} onClick={() => setEveryColour(!everyColour)}><span>{everyColour ? "Fewer colours" : "Other colours"}</span></button>
          </Row>
          <Row label="Price">
            {steps.map((s) => <Chip key={s.value} on={wish.max === s.value} count={s.count} onClick={() => setWish({ ...wish, max: wish.max === s.value ? null : s.value })}>Up to {rupees(s.value)}</Chip>)}
            <form className="ps-amount" onSubmit={(e) => { e.preventDefault(); limitTo(); }}><label><span>Up to ₹</span><input inputMode="numeric" pattern="[0-9]*" maxLength={7} placeholder="Other" aria-label="Another price limit, in rupees" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} onBlur={limitTo} /></label></form>
            {offered.elsewhere || wish.here ? <Chip on={wish.here} onClick={() => setWish({ ...wish, here: !wish.here })}>Only here</Chip> : null}
          </Row>
          {more || wish.fabric.length || wish.work.length ? <>
            {fabrics.length ? <Row label="Fabric">{fabrics.map((f) => <Chip key={f.value} on={wish.fabric.some((v) => same(v, f.value))} count={f.count} onClick={() => setWish({ ...wish, fabric: flip(wish.fabric, f.value) })}>{f.label}</Chip>)}</Row> : null}
            {work.length ? <Row label="Work">{work.map((w) => <Chip key={w.value} on={wish.work.some((v) => same(v, w.value))} count={w.count} onClick={() => setWish({ ...wish, work: flip(wish.work, w.value) })}>{w.label}</Chip>)}</Row> : null}
          </> : fabrics.length || work.length ? <button type="button" className="ps-link" aria-expanded="false" onClick={() => setMore(true)}>Fabric and work</button> : null}
        </div> : null}
        <p className="ps-summary"><span role="status">{pool.length ? summary(offered, wish, pool.length) : like ? "Nothing to show. This item may have no photo yet." : ready.ready === 0 ? "None of your items has a photo that can be searched yet." : "Nothing of yours is close to this."}</span>{narrowed(wish) ? <button type="button" className="ps-link" onClick={() => setWish({ ...NO_WISH, colour: wish.colour === "any" ? "any" : "photo" })}>Clear</button> : null}</p>
        {family.length ? <><h2>{like?.source ? "Same design, other colours" : "Colours of this design"}</h2><div className="wf-catalogue-grid ps-grid">{family.map((p) => card(p, false))}</div></> : null}
        {family.length && rest.length ? <h2>Looks closest</h2> : null}
        {rest.length ? <div className="wf-catalogue-grid ps-grid">{rest.slice(0, showing).map((p) => card(p))}</div> : null}
        {rest.length > showing ? <Button className="ps-show" onClick={() => setShowing(showing + PAGE)}>Show more</Button> : null}
        {ready.working || ready.problem ? <ReadyNote state={ready} /> : null}
      </>}
    </div>
    {found ? <footer className="ps-footer"><Button disabled={saved || busy} onClick={() => setNote(requestText(wish, found.read))}>{saved ? "Saved with this visit" : "Nothing here fits"}</Button></footer> : null}
    {note !== null ? <Sheet title="Nothing here fits" onClose={() => setNote(null)} compact initialFocus="container" className="pk-sheet ps-sheet">
      <p>Save what she asked for with this visit, so the shop knows what it did not have.</p>
      <label>What she asked for<textarea value={note} maxLength={300} rows={3} onChange={(e) => setNote(e.target.value)} /></label>
      <Button variant="primary" disabled={!note.trim()} onClick={keep}>Save with this visit</Button>
    </Sheet> : null}
  </dialog>;
}
