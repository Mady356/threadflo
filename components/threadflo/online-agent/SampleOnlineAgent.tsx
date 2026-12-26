"use client";
/**
 * The whole online agent on a made-up shop, in one page: the store with the chat, and what its owner sees. For looking and
 * trying. The tools, checks, size chart, dates and fees are the real code; the shop is invented and fixed rules stand in for
 * the AI. Nothing leaves the page.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { settle, SETTLES_AFTER, TERMS, type Bought } from "@/lib/online-agent/fees";
import { settingsOf, waLink, type Line, type Settings } from "@/lib/online-agent/rules";
import { SAMPLE_PIECES, SAMPLE_SETTINGS, SAMPLE_SHOP, sampleFloor, sampleProduct, sampleShop, standIn } from "@/lib/online-agent/sample";
import { reply } from "@/lib/online-agent/talk";
import { ownerView, type ChatRow, type Rows, type SaleRow } from "@/lib/online-agent/view";
import { startChat } from "./chat";
import { OnlineAgent, type TryIt } from "./OnlineAgent";

const DAY = 86_400_000, iso = (ms: number) => new Date(ms).toISOString();
const row = (b: Bought, now: number, chat: string): SaleRow => { const s = settle(b, now, TERMS); return { line_id: b.line, chat_id: chat, order_id: b.order, order_name: b.name, title: b.title, ordered_at: b.orderedAt, sent_at: b.sentAt, quantity: b.quantity, kept: b.kept, each_paise: b.each, paid: b.paid, coming_back: b.returning, cancelled: b.cancelled, state: s.state, why: s.why, settles_on: s.settlesOn, fee: s.feeEach * b.kept, settled_at: s.state === "waiting" ? null : iso(now - DAY) }; };
/** A month of made-up trade, so the owner's screens have something to show. */
function sampleRows(now: number): Rows {
  const buy = (n: number, piece: number, ago: number, o: Partial<Bought> = {}): Bought => ({ ref: "", line: `line${n}`, order: `order${n}`, name: `#10${40 + n}`, product: "", title: SAMPLE_PIECES[piece].title, orderedAt: iso(now - ago * DAY), sentAt: iso(now - (ago - 2) * DAY), quantity: 1, kept: 1, each: SAMPLE_PIECES[piece].price, paid: true, returning: false, cancelled: false, ...o });
  const chat = (n: number, ago: number, o: Partial<ChatRow>, ...talk: [Line["who"], string, Line["pieces"]?][]): ChatRow => ({ id: `chat${n}`, opened_at: iso(now - ago * 3_600_000), asks: talk.length / 2, adds: 0, person: false, wanted: null, ...o, talk: talk.map(([who, text, pieces]) => ({ who, text, at: iso(now), ...(pieces ? { pieces } : {}) })) });
  const want = (n: number, what: string, colour: string, ...details: string[]) => Array.from({ length: n }, (_, i) => ({ wanted: { what, colour, detail: details[i % Math.max(1, details.length)] ?? "" }, opened_at: iso(now - i * DAY) }));
  return {
    connection: { account_id: "kesar-lane.myshopify.com", account_name: SAMPLE_SHOP, granted_scope: ["read_products", "read_orders"] },
    agent: { shop: "kesar-lane.myshopify.com", domains: ["kesarlane.example"], live: true, settings: SAMPLE_SETTINGS, fee_share: TERMS.share, fee_most: TERMS.most, month_most: TERMS.month, orders_to: null, orders_cursor: null, orders_at: iso(now - 1_200_000) },
    counts: [{ chats: 212, added: 31 }, { chats: 164, added: 22 }], ever: true, wanted: [...want(9, "lehenga", "maroon", "under ₹8,000", "size XXL"), ...want(6, "saree", "green", "under ₹5,000"), ...want(4, "sherwani", "", "size 42"), ...want(2, "blouse", "gold")],
    sales: [buy(1, 0, SETTLES_AFTER + 6), buy(2, 1, SETTLES_AFTER + 8, { quantity: 2, kept: 1 }), buy(3, 2, SETTLES_AFTER + 5), buy(4, 0, SETTLES_AFTER + 9, { kept: 0 }), buy(5, 3, SETTLES_AFTER + 4), buy(6, 1, 9), buy(7, 2, 6, { returning: true }), buy(8, 4, 1, { sentAt: null })].map((b, i) => row(b, now, `chat${i}`)),
    chats: [
      chat(1, 2, { adds: 1 }, ["shopper", "bandhani set mein M milega?"], ["agent", "Haan, M shop mein hai aur do din mein nikal jayega.", [{ id: "x", title: "Bandhani Kurta Set", price: "₹3,950" }]]),
      chat(2, 5, { wanted: { what: "saree", colour: "green", detail: "under ₹5,000" } }, ["shopper", "green saree under 5000 for haldi"], ["agent", "The shop does not have that right now. I've noted it for them."]),
      chat(3, 20, { person: true }, ["shopper", "thoda kam karo na, main 2 le rahi hoon"], ["agent", "Discount main nahi de sakta. Shop se pooch sakte hain."]),
    ],
  };
}

export function SampleOnlineAgent({ now: at, photos = (path: string) => path, side }: { now?: number; photos?: (path: string) => string; /** One half only, for pictures. */ side?: "store" | "owner" }) {
  const [now] = useState(() => at ?? Date.now()), [rows, setRows] = useState<Rows>(() => sampleRows(now)), [trail, setTrail] = useState([""]), [phone, setPhone] = useState<"store" | "owner">(side ?? "store"), held = useRef(rows), store = useRef<HTMLDivElement>(null);
  useEffect(() => { held.current = rows; }, [rows]);
  const state = useMemo(() => ownerView(rows, now, "sample"), [rows, now]), settings = rows.agent!.settings, name = settings.name;
  /** The server's part, in memory. */
  const talker = useCallback((counted: boolean) => {
    const id = `live${Math.random()}`; let talk: Line[] = [];
    const chats = (change: (c: ChatRow) => ChatRow) => { if (counted) setRows((r) => { const old = r.chats.find((c) => c.id === id) ?? { id, opened_at: iso(now), asks: 0, adds: 0, person: false, talk: [], wanted: null }, next = change(old), first = !r.chats.includes(old); return { ...r, chats: [next, ...r.chats.filter((c) => c !== old)], counts: [{ chats: r.counts[0].chats + (first ? 1 : 0), added: r.counts[0].added + (next.adds && !old.adds ? 1 : 0) }, r.counts[1]], wanted: next.wanted && next.wanted !== old.wanted ? [{ wanted: next.wanted, opened_at: iso(now) }, ...r.wanted] : r.wanted }; }); };
    return async (body: { say?: string; added?: boolean }) => {
      if (body.added) { chats((c) => ({ ...c, adds: c.adds + 1 })); return { ok: true }; }
      const s: Settings = held.current.agent!.settings, say = String(body.say), [r] = await Promise.all([reply({ say, talk, shopName: SAMPLE_SHOP, settings: s, now }, { model: standIn, shop: sampleShop(photos), floor: sampleFloor }), new Promise((done) => setTimeout(done, 650))]);
      talk = [...talk, { who: "shopper", text: say, at: iso(now) }, { who: "agent", text: r.text, at: iso(now), pieces: r.pieces.map((p) => ({ id: p.id, title: p.title, price: p.price })) }];
      chats((c) => ({ ...c, talk, asks: c.asks + 1, person: c.person || r.person, wanted: r.wanted ?? c.wanted }));
      return { chat: "sample", ref: "sample", say: r.text, pieces: r.pieces, choices: r.choices, whatsapp: r.person ? waLink(s.whatsapp, "Hi") : null };
    };
  }, [now, photos]);
  const chat = useCallback((into: HTMLElement, counted: boolean) => startChat({ into, name, whatsapp: waLink(settings.whatsapp, "Hi"), send: talker(counted), item: async (handle) => sampleProduct(handle), add: () => new Promise((done) => setTimeout(done, 400)) }), [name, settings.whatsapp, talker]);
  const tryIt = useCallback<TryIt>((into) => chat(into, false), [chat]), live = rows.agent!.live;
  useEffect(() => (live && store.current ? chat(store.current, true) : undefined), [chat, live]);
  const act = async (body: Record<string, unknown>) => {
    await new Promise((done) => setTimeout(done, 250)); const agent = held.current.agent!;
    const next: Rows = { ...held.current, agent: body.do === "save" ? { ...agent, settings: settingsOf(body.settings), month_most: Number(body.limit) * 100 } : body.do === "live" ? { ...agent, live: body.on === true } : { ...agent, orders_at: iso(now) } };
    held.current = next; setRows(next); return ownerView(next, now, "sample");
  };
  const view = trail[trail.length - 1];
  return <div className="oas" data-show={phone}>
    {side ? null : <nav aria-label="Which side to see"><button type="button" aria-pressed={phone === "store"} onClick={() => setPhone("store")}>What shoppers see</button><button type="button" aria-pressed={phone === "owner"} onClick={() => setPhone("owner")}>What the owner sees</button></nav>}
    {side === "owner" ? null : <section className="oas-store" aria-label="The store"><header><strong>{SAMPLE_SHOP}</strong><span>A made-up store</span></header>
      <div className="oas-shelf">{SAMPLE_PIECES.map((p) => <article key={p.n}>
        {/* eslint-disable-next-line @next/next/no-img-element -- pictures built into this one file */}
        <img src={photos(p.image)} alt="" /><h3>{p.title}</h3><p>₹{(p.price / 100).toLocaleString("en-IN")}</p></article>)}</div>
      <div className="oas-chat">{live ? <div ref={store} /> : <p>The owner has turned the agent off, so shoppers see no button.</p>}</div></section>}
    {side === "store" ? null : <section className="oas-owner tf-app tf-approved" aria-label="The owner's phone"><OnlineAgent state={state} view={view} act={act} tryIt={tryIt} tryExample={tryIt} back={() => setTrail((t) => (t.length > 1 ? t.slice(0, -1) : t))} go={(v, replace) => setTrail((t) => (v ? [...(replace ? t.slice(0, -1) : t), v] : [""]))} /></section>}
  </div>;
}
