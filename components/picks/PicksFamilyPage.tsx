"use client";
import { useEffect, useRef, useState } from "react";
import { addDays, comeMessage, comingWords, FURTHEST, indiaDay, indiaHour, likeItMessage, mapLink, newOnesMessage, plural, shortDay, STATE, videoMessage, whatsappLink, type Coming, type Part, type PicksAnswer, type PicksPage } from "@/lib/picks/model";
import "./picks.css";
/**
 * What she and her family open (Figma 3232:5029). No app and no sign-in. Hearts are kept on the phone that tapped, so a
 * person can take their own back; the shop only ever gets the totals.
 */
type Open = Extract<PicksPage, { closed: false }>;
const Heart = ({ on }: { on: boolean }) => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" /></svg>;

export function PicksFamilyPage({ page, link }: { page: PicksPage | null; link: string }) {
  if (page && !page.closed) return <OpenPicks page={page} link={link} />;
  return <main className="pp">{page ? <p className="pp-shop">{page.shop.name}</p> : null}
    <div className="pp-closed">
      <h1>{page ? "These picks have closed" : "This link does not open anything"}</h1><p>{page ? `Ask ${page.shop.name} to send you new ones.` : "Check that you have the whole link, or ask the shop to send it again."}</p>
      {page ? <a className="pp-button" href={whatsappLink(page.shop.whatsapp, newOnesMessage(page.shop.name))}>Message {page.shop.name}</a> : null}
    </div>
    <p className="pp-by">Sent with threadflo</p>
  </main>;
}

function OpenPicks({ page, link }: { page: Open; link: string }) {
  const { shop, code } = page, kept = `picks:${code}`, [mine, setMine] = useState<number[]>([]), [hearts, setHearts] = useState(() => new Map(page.items.map((i) => [i.n, i.hearts]))), [coming, setComing] = useState(page.coming), [choosing, setChoosing] = useState(false), [note, setNote] = useState(""), busy = useRef(new Set<number>()), counted = useRef(false);
  const answer = (body: PicksAnswer) => fetch(`/api/picks/${code}`, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => { if (r.status === 410) { setNote("These picks have just closed."); return false; } return r.ok; }, () => false);
  useEffect(() => {
    try { const saved = JSON.parse(localStorage.getItem(kept) || "[]"); if (Array.isArray(saved)) setMine(saved.filter((n) => Number.isInteger(n))); } catch { /* This phone keeps nothing, so a heart here cannot be taken back. */ }
    // Counted from the page, not by the server, so WhatsApp fetching its preview is not a person. Once for each visit.
    if (counted.current) return; counted.current = true;
    try { if (sessionStorage.getItem(kept)) return; sessionStorage.setItem(kept, "1"); } catch { /* Counted again next time. */ }
    void fetch(`/api/picks/${code}`, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: "open" }) }).catch(() => {});
  }, [code, kept]);
  const keep = (next: number[]) => { setMine(next); try { localStorage.setItem(kept, JSON.stringify(next)); } catch { /* As above. */ } };
  const tap = async (n: number) => {
    if (busy.current.has(n)) return; busy.current.add(n); setNote("");
    const on = !mine.includes(n), step = (by: number) => setHearts((h) => new Map(h).set(n, Math.max(0, (h.get(n) ?? 0) + by)));
    keep(on ? [...mine, n] : mine.filter((x) => x !== n)); step(on ? 1 : -1);
    if (!(await answer({ do: "heart", n, on }))) { setMine((now) => { const back = on ? now.filter((x) => x !== n) : [...now, n]; try { localStorage.setItem(kept, JSON.stringify(back)); } catch { /* As above. */ } return back; }); step(on ? -1 : 1); setNote((was) => was || "That did not go through. Check your internet and tap again."); }
    busy.current.delete(n);
  };
  const [first, ...rest] = page.items, words = comingWords(coming, page.today), card = (i: Open["items"][number], wide: boolean) => {
    const on = mine.includes(i.n), count = hearts.get(i.n) ?? 0;
    return <article key={i.n} className={`pp-piece${wide ? " pp-wide" : ""}`} data-state={i.state}>
      <div className="pp-photo">{i.photo ? <img src={i.photo} alt={i.name} loading={wide ? "eager" : "lazy"} decoding="async" /> : <span className="pp-none">No photo</span>}{i.state === "gone" ? <span className="pp-gone">Gone</span> : null}
        <button type="button" className="pp-heart" aria-pressed={on} aria-label={`Like ${i.name}${count ? `, ${plural(count, "heart")}` : ""}`} onClick={() => void tap(i.n)}><Heart on={on} />{count ? <span>{count}</span> : null}</button></div>
      <h2>{i.name}</h2>
      {i.state === "gone" ? <a className="pp-ask" href={whatsappLink(shop.whatsapp, likeItMessage(shop.name, i.name))}>Ask for one like it</a> : <p>{[i.price, STATE[i.state]].filter(Boolean).join(" · ")}</p>}
    </article>;
  };
  return <main className="pp">
    <p className="pp-shop">{shop.name}</p>
    <header className="pp-intro"><h1>{page.items.length === 1 ? "One piece, picked for you" : `${page.items.length} pieces, picked for you`}</h1><p>Tap the heart on the ones you like. {shop.name} can see the hearts, not who tapped.</p></header>
    <div className="pp-list">{card(first, true)}{rest.map((i, at) => card(i, rest.length % 2 === 1 && at === rest.length - 1))}</div>
    <p className="pp-by">Sent with threadflo</p>
    <div className="pp-bar">
      {note ? <p className="pp-note" role="alert">{note}</p> : null}
      {words ? <><div className="pp-coming"><strong>{words}</strong><a href={mapLink(shop)} target="_blank" rel="noreferrer">{shop.address} · Map</a></div><button type="button" className="pp-button pp-quiet pp-small" onClick={() => setChoosing(true)}>Change</button></>
        : <><button type="button" className="pp-button" onClick={() => setChoosing(true)}>Come and see it</button>{page.video ? <a className="pp-button pp-quiet" href={whatsappLink(shop.whatsapp, videoMessage(shop.name, link))}>Video call</a> : null}</>}
    </div>
    {choosing ? <Choose page={page} link={link} was={coming} onClose={() => setChoosing(false)} onTold={(c) => { setComing(c); setChoosing(false); void answer({ do: "coming", ...c }); }} /> : null}
  </main>;
}

const PARTS: [Exclude<Part, "later">, string, number][] = [["morning", "Morning", 12], ["afternoon", "Afternoon", 17], ["evening", "Evening", 24]];
function Choose({ page, link, was, onClose, onTold }: { page: Open; link: string; was: Coming | null; onClose: () => void; onTold: (c: Coming) => void }) {
  const [now] = useState(() => new Date()), today = indiaDay(now), hour = indiaHour(now), near = [today, addDays(today, 1), addDays(today, 2)].filter((d) => d !== today || hour < 20), kept = was?.day && was.day >= today ? was : null;
  const [day, setDay] = useState<string | "later">(kept?.day ? (near.includes(kept.day) ? kept.day : "later") : near[0]), [other, setOther] = useState(kept?.day && !near.includes(kept.day) ? kept.day : ""), date = day === "later" ? other : day;
  const parts = PARTS.filter(([, , ends]) => date !== today || hour < ends - 1), [wanted, setPart] = useState<Exclude<Part, "later">>(kept && kept.part !== "later" ? kept.part : "afternoon"), part = parts.some(([p]) => p === wanted) ? wanted : parts[0]?.[0] ?? "evening";
  const said: Coming = date ? { day: date, part } : { day: null, part: "later" }, message = comeMessage(page.shop.name, said, today, link), box = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  const chip = (key: string, label: string, on: boolean, tap: () => void) => <button key={key} type="button" className="pp-chip" aria-pressed={on} onClick={tap}>{label}</button>;
  return <dialog ref={box} className="pp-sheet" aria-labelledby="pp-when" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="pp-sheet-body">
      <h2 id="pp-when">When will you come?</h2>
      <div className="pp-chips" role="group" aria-label="Day">{near.map((d) => chip(d, d === today ? "Today" : shortDay(d), day === d, () => setDay(d)))}{chip("later", "Later", day === "later", () => setDay("later"))}</div>
      {day === "later" ? <label className="pp-date"><span>Which day? Leave it empty if you are not sure yet.</span><input type="date" min={today} max={addDays(today, FURTHEST)} value={other} onChange={(e) => setOther(e.target.value >= today && e.target.value <= addDays(today, FURTHEST) ? e.target.value : "")} /></label> : null}
      {date ? <div className="pp-chips" role="group" aria-label="Time">{parts.map(([key, label]) => chip(key, label, part === key, () => setPart(key)))}</div> : null}
      <div className="pp-words"><small>WhatsApp opens with</small><p>{message.replace(` ${link}`, "")}</p></div>
      <a className="pp-button" href={whatsappLink(page.shop.whatsapp, message)} onClick={() => onTold(said)}>Tell {page.shop.name}</a>
      <p className="pp-small-print">Nothing is kept aside until the shop says so.</p>
      <button type="button" className="pp-close" aria-label="Close" onClick={onClose}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg></button>
    </div>
  </dialog>;
}
