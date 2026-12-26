"use client";
/** The online agent, for a shop's owner. Proposed screens, not yet approved. Reached from Shopify under Connections: it has no menu of its own. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { rupees, type Chart, type Girth, type Settings } from "@/lib/online-agent/rules";
import type { State } from "@/lib/online-agent/view";
import { MoreSurface } from "../MoreSurface";
import { ConnectField, Heading, NavRow, Notice, RecordRow, Value, day, when } from "../connections/parts";
import { Button } from "../ui";
import "./online-agent.css";

export type Act = (body: Record<string, unknown>) => Promise<State>;
/** Starts the same chat shoppers see, inside `into`. */
export type TryIt = (into: HTMLElement) => () => void;
type Props = { state: State; view: string; go: (view: string, replace?: boolean) => void; back: () => void; act: Act; tryIt: TryIt; /** The same chat on a made-up shop. */ tryExample: TryIt };
const some = (n: number, one: string) => `${n.toLocaleString("en-IN")} ${one}${n === 1 ? "" : "s"}`;
const percent = (share: number) => `${share / 100}%`;

export function OnlineAgent(props: Props) {
  const { state, view, go } = props, [name, at = ""] = view.split(":"), chart = Number(at);
  if (name === "example") return <Try {...props} title="Example shop" context="Made-up pieces and prices" tryIt={props.tryExample} />;
  if (!state.set && name !== "settings") return <Start {...props} />;
  if (name === "settings") return <SettingsForm {...props} />;
  if (name === "sizes" && at) return <ChartForm key={at} {...props} at={Number.isInteger(chart) ? chart : null} />;
  if (name === "sizes") return <Frame {...props} title="Size charts" footer={<Button variant="primary" onClick={() => go("sizes:new")}>Add a size chart</Button>}>
    <Notice title="Fewer returns for size">The agent asks a shopper for bust, waist and hip, and reads your chart. Without a chart it never suggests a size.</Notice>
    {state.settings.charts.map((c, i) => <RecordRow key={i} title={c.name} detail={`For ${c.words}`} value={some(c.rows.length, "size")} onClick={() => go(`sizes:${i}`)} />)}
  </Frame>;
  if (name === "store") return <OnStore {...props} />;
  if (name === "try") return <Try {...props} title="Try it" context="Only you can see this" />;
  if (name === "asked") return <Frame {...props} title="Asked for, not found"><p className="cx-status">What shoppers wanted in the last 30 days that your store did not have.</p>{state.asked.map((a) => <Asked key={a.name} {...a} />)}</Frame>;
  if (name === "chats" && at) { const talk = state.talks.find((t) => t.id === at); return <Frame {...props} title="Chat" context={talk && when(talk.when)}>{talk ? <><p className="cx-status">{talk.outcome}</p><div className="oa-talk">{talk.lines.map((l, i) => <div key={i} className={l.who === "shopper" ? "oa-them" : ""}><small>{l.who === "shopper" ? "Shopper" : "Agent"}</small><p>{l.text}</p>{l.pieces?.map((p) => <span key={p.id}>{p.title} · {p.price}</span>)}</div>)}</div></> : <p className="cx-status">This chat has been deleted.</p>}</Frame>; }
  if (name === "chats") return <Frame {...props} title="What it said"><p className="cx-status">The latest 60 chats. Each is deleted 30 days after its last message. Phone numbers and emails are removed before they are stored.</p>{state.talks.length ? state.talks.map((t) => <RecordRow key={t.id} title={t.first} detail={`${day(t.when)} · ${t.outcome}`} onClick={() => go(`chats:${t.id}`)} />) : <p className="cx-status">No shopper has asked anything yet.</p>}</Frame>;
  if (name === "orders") return <Orders {...props} />;
  return <Home {...props} />;
}

/** Runs one step at a time, and says what went wrong. */
function useAct(act: Act) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), held = useRef(false);
  const run = async (body: Record<string, unknown>, then?: () => void) => {
    if (held.current) return; held.current = true; setBusy(true); setError("");
    try { await act(body); then?.(); } catch (e) { setError((e as Error).message); } finally { held.current = false; setBusy(false); }
  };
  return { busy, error, run, setError };
}
function Frame({ title, context, back, footer, error, children }: Pick<Props, "back"> & { title: string; context?: string; footer?: ReactNode; error?: string; children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) top.current?.scrollIntoView({ block: "center" }); }, [error]);
  return <MoreSurface title={title} context={context} onBack={back} operationalHeader className="cx-screen oa" footer={footer}>{error ? <div ref={top}><Notice tone="error" title="Not done">{error}</Notice></div> : null}{children}</MoreSurface>;
}
const Asked = ({ name, chats, detail }: State["asked"][number]) => <RecordRow title={name} detail={detail || "No size or budget given"} value={some(chats, "chat")} chevron={false} />;
const Fee = ({ state }: { state: State }) => <Notice title="Free while we test it">Later, {percent(state.terms.share)} of a piece a shopper puts in the bag from the chat and keeps, at most {rupees(state.terms.most)} a piece. Nothing for a piece that comes back within three weeks of being sent. We ask you again before anything is charged.</Notice>;

function Start({ state, go, back }: Props) {
  return <Frame title="Online agent" back={back} footer={<Button variant="primary" disabled={!state.connected} onClick={() => go("settings")}>Set it up</Button>}>
    {state.connected ? null : <Notice tone="attention" title="Connect Shopify first">The agent answers from your own store, so Threadflo needs to be able to read it.</Notice>}
    <Heading>An assistant on your online store</Heading>
    <p className="cx-status">Shoppers ask about a piece, their size or when it leaves. It answers from your Shopify store and your stock in Threadflo, in English, Hindi or Hinglish, and shows pieces they can put in the bag. It stays off until you turn it on.</p>
    <Demo go={go} />
    <Notice title="It never does these">It does not change your store, give a discount, take payment or message anyone first. When it is not sure, it sends the shopper to you.</Notice>
    <Notice title="What is read and kept">Threadflo reads your orders to find pieces sold from the chat, without any customer’s details. What shoppers write is answered by OpenAI, which is asked not to keep it. You can read the chats for 30 days, then they are deleted.</Notice>
    <Fee state={state} />
  </Frame>;
}
/** Shown until the owner turns the agent on. Written by hand, so it promises nothing the real one may not say. */
function Demo({ go }: Pick<Props, "go">) {
  const lines: [who: "Shopper" | "Agent", text: string, under?: string][] = [
    ["Shopper", "Shaadi ke liye lal lehenga chahiye"], ["Agent", "Yeh aapke liye sahi rahega.", "Maroon Silk Lehenga Set · ₹12,500 · sizes and Add to bag"],
    ["Shopper", "Which size for me? Bust 37, waist 31"], ["Agent", "L is the closest size on the shop’s chart for your measurements."],
    ["Shopper", "Thoda discount milega?"], ["Agent", "Discount main nahi de sakta. Shop se pooch sakte hain.", "Message the shop on WhatsApp"],
  ];
  return <section aria-label="An example"><Heading>How it will work</Heading><p className="cx-status">An example from a made-up shop. Yours answers from your own store.</p>
    <div className="oa-talk">{lines.map(([who, text, under], i) => <div key={i} className={who === "Shopper" ? "oa-them" : ""}><small>{who}</small><p>{text}</p>{under ? <span>{under}</span> : null}</div>)}</div><Button onClick={() => go("example")}>Ask the example shop yourself</Button></section>;
}

function Home({ state, go, back, act }: Props) {
  const { busy, error, run } = useAct(act), { month } = state, quiet = !month.chats && !month.kept;
  return <Frame title="Online agent" context={state.address} back={back} error={error} footer={state.live
    ? <Button loading={busy} onClick={() => run({ do: "live", on: false })}>Turn it off</Button>
    : <Button variant="primary" loading={busy} disabled={!state.connected} onClick={() => run({ do: "live", on: true }, () => { if (!state.seen) go("store"); })}>Turn it on</Button>}>
    {!state.connected ? <Notice tone="attention" title="Shopify is not connected">The agent has stopped. Connect the store again to carry on.</Notice>
      : !state.live ? <Notice title="Off">Shoppers cannot see it. Try it yourself first, then turn it on.</Notice>
      : state.seen ? <Notice tone="success" title="On">Shoppers can ask it on {state.address}.</Notice>
      : <Notice tone="attention" title="On, but no shopper has used it yet">Put it on your store once, in Shopify.</Notice>}
    {state.live && !state.seen ? <NavRow title="Put it on my store" onClick={() => go("store")} /> : null}
    <NavRow title="Try it" onClick={() => go("try")} />
    {quiet ? null : <section aria-label={month.name}><Heading>{month.name}</Heading>
      <Value label="Shoppers helped" value={month.chats.toLocaleString("en-IN")} /><Value label="Put something in the bag" value={month.added.toLocaleString("en-IN")} /><Value label="Kept" value={month.kept ? `${some(month.kept, "piece")} · ${rupees(month.value)}` : "None yet"} />
      <NavRow title="Orders and fee" status={`${rupees(month.fee)}, not charged`} onClick={() => go("orders")} /></section>}
    {state.asked.length ? <section aria-label="Asked for, not found"><Heading>Asked for, not found</Heading>{state.asked.slice(0, 3).map((a) => <Asked key={a.name} {...a} />)}{state.asked.length > 3 ? <NavRow title="See all" status={String(state.asked.length)} onClick={() => go("asked")} /> : null}</section> : null}
    <section aria-label="Manage"><Heading>Manage</Heading>
      <NavRow title="What it said" status={state.talks.length ? some(state.talks.length, "chat") : "None yet"} onClick={() => go("chats")} /><NavRow title="Size charts" status={state.settings.charts.length ? String(state.settings.charts.length) : "None yet"} onClick={() => go("sizes")} /><NavRow title="Settings" onClick={() => go("settings")} />
      {state.live && !state.seen ? null : <NavRow title="Put it on my store" onClick={() => go("store")} />}</section>
    {state.live ? null : <Demo go={go} />}
  </Frame>;
}

function SettingsForm({ state, back, act, go }: Props) {
  const s = state.settings, { busy, error, run } = useAct(act), [f, setF] = useState({ name: s.name, whatsapp: s.whatsapp ? `+${s.whatsapp}` : "", readyDays: s.readyDays === null ? "" : String(s.readyDays), madeFor: s.madeFor, madeDays: s.madeDays === null ? "" : String(s.madeDays), limit: String(state.terms.month / 100) }), [sayWhen, setSayWhen] = useState(s.sayWhen === true);
  const field = (key: keyof typeof f, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} {...props} />;
  const save = () => run({ do: "save", settings: { ...f, sayWhen, charts: s.charts }, limit: Number(f.limit.replace(/[^\d.]/g, "")) }, () => (state.set ? back() : go("", true)));
  return <Frame title="Settings" back={back} error={error} footer={<Button variant="primary" loading={busy} onClick={save}>Save</Button>}>
    <ConnectField label="Name shoppers see">{field("name", { maxLength: 40 })}</ConnectField>
    <ConnectField label="Your WhatsApp number">{field("whatsapp", { inputMode: "tel", placeholder: "+91 98000 00000", autoComplete: "off" })}</ConnectField>
    <p className="cx-status">When the agent is not sure, the shopper can message you there. Leave it blank to offer no number.</p>
    <Heading>When a piece leaves the shop</Heading>
    <label className="oa-check"><input type="checkbox" checked={sayWhen} onChange={(e) => setSayWhen(e.target.checked)} /><span>Let it tell shoppers when a piece leaves</span></label>
    {sayWhen ? <>
      <ConnectField label="In the shop: leaves within how many days">{field("readyDays", { inputMode: "numeric", placeholder: "Blank: it promises nothing" })}</ConnectField>
      <ConnectField label="Pieces you make after an order, by words in the name">{field("madeFor", { maxLength: 120, placeholder: "lehenga, sherwani" })}</ConnectField>
      <ConnectField label="Those leave within how many days">{field("madeDays", { inputMode: "numeric", placeholder: "Blank: it promises nothing" })}</ConnectField>
      <p className="cx-status">It says this only for pieces you have matched to Threadflo, because only those have a real stock count. It never says when a piece will arrive.</p>
    </> : <p className="cx-status">Off: it gives no date, and sends the shopper to you when asked.</p>}
    <Heading>Fee</Heading>
    <ConnectField label="Most you would pay in a month, in rupees">{field("limit", { inputMode: "numeric" })}</ConnectField>
    <Fee state={state} />
  </Frame>;
}

const GIRTHS: [Girth, string][] = [["bust", "Bust"], ["waist", "Waist"], ["hip", "Hip"]];
type Typed = { size: string } & Record<Girth, string>;
const blank = (size = ""): Typed => ({ size, bust: "", waist: "", hip: "" });
function ChartForm({ state, back, act, at }: Props & { at: number | null }) {
  const s = state.settings, old: Chart | undefined = at === null ? undefined : s.charts[at], { busy, error, run } = useAct(act), [name, setName] = useState(old?.name ?? ""), [words, setWords] = useState(old?.words ?? "");
  const [rows, setRows] = useState<Typed[]>(old ? old.rows.map((r) => ({ size: r.size, bust: String(r.bust ?? ""), waist: String(r.waist ?? ""), hip: String(r.hip ?? "") })) : ["S", "M", "L", "XL"].map(blank));
  const save = (charts: unknown[]) => run({ do: "save", settings: { ...s, charts } satisfies Omit<Settings, "charts"> & { charts: unknown[] }, limit: state.terms.month / 100 }, back), mine = { name, words, rows: rows.filter((r) => r.size.trim() || r.bust || r.waist || r.hip) };
  const set = (i: number, key: keyof Typed, value: string) => setRows(rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));
  return <Frame title={old ? "Size chart" : "New size chart"} back={back} error={error} footer={<><Button variant="primary" loading={busy} onClick={() => save(at === null ? [...s.charts, mine] : s.charts.map((c, i) => (i === at ? mine : c)))}>Save</Button>{old ? <Button variant="danger" disabled={busy} onClick={() => save(s.charts.filter((_, i) => i !== at))}>Delete this chart</Button> : null}</>}>
    <ConnectField label="Name"><input value={name} maxLength={40} placeholder="Women’s kurtas" onChange={(e) => setName(e.target.value)} /></ConnectField>
    <ConnectField label="For pieces with these words in the name"><input value={words} maxLength={120} placeholder="kurta, kurti, suit" onChange={(e) => setWords(e.target.value)} /></ConnectField>
    <Heading>Body measurements, in inches</Heading><p className="cx-status">Smallest size first. Leave out what you do not measure.</p>
    <table className="oa-chart"><thead><tr><th scope="col">Size</th>{GIRTHS.map(([g, label]) => <th key={g} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}><td><input aria-label={`Size, row ${i + 1}`} value={r.size} maxLength={12} onChange={(e) => set(i, "size", e.target.value)} /></td>{GIRTHS.map(([g, label]) => <td key={g}><input aria-label={`${label} for ${r.size || `row ${i + 1}`}`} inputMode="decimal" value={r[g]} maxLength={5} onChange={(e) => set(i, g, e.target.value)} /></td>)}</tr>)}</tbody></table>
    {rows.length < 15 ? <Button onClick={() => setRows([...rows, blank()])}>Add a size</Button> : null}
  </Frame>;
}

function OnStore({ state, back }: Props) {
  return <Frame title="Put it on my store" back={back} footer={state.editor ? <a className="tf-button tf-action-primary tf-primary" href={state.editor} target="_blank" rel="noreferrer">Open Shopify’s theme editor</a> : undefined}>
    {state.editor ? null : <Notice tone="attention" title="Not available yet">Threadflo’s Shopify app is not set up on this server.</Notice>}
    <ol className="oa-steps"><li>Open Shopify’s theme editor with the button below. It opens on App embeds.</li><li>Switch on <b>Online agent</b>. You can choose its colour and side there.</li><li>Press <b>Save</b> in Shopify.</li></ol>
    <Notice title="Your theme stays yours">Threadflo never edits your theme. Switch the agent off there, or here, at any time, and nothing is left behind.</Notice>
    {state.live ? null : <Notice tone="attention" title="The agent is off">Shoppers see nothing until you also turn it on here.</Notice>}
  </Frame>;
}
function Try({ back, tryIt, title, context }: Props & { title: string; context: string }) {
  const into = useRef<HTMLDivElement>(null);
  useEffect(() => (into.current ? tryIt(into.current) : undefined), [tryIt]);
  return <Frame title={title} context={context} back={back}><div className="oa-try" ref={into} /></Frame>;
}
function Orders({ state, back, act }: Props) {
  const { busy, error, run } = useAct(act), { month, before, waiting, terms } = state;
  return <Frame title="Orders and fee" context={month.name} back={back} error={error} footer={state.ordersAllowed ? <Button loading={busy} onClick={() => run({ do: "orders" })}>Read new orders</Button> : undefined}>
    <Notice title="Nothing is charged while we test">This is what {month.name} would have cost.</Notice>
    {state.ordersAllowed ? null : <Notice tone="attention" title="Orders are not allowed">Connect Shopify again and allow orders. Without them nothing can be counted.</Notice>}
    <Value label="Kept this month" value={`${some(month.kept, "piece")} · ${rupees(month.value)}`} /><Value label={`Fee, ${percent(terms.share)}, at most ${rupees(terms.most)} a piece`} value={rupees(month.fee)} /><Value label="Your limit for a month" value={rupees(terms.month)} />
    {waiting.pieces ? <Value label={`${some(waiting.pieces, "piece")} still waiting`} value={`Up to ${rupees(waiting.atMost)} more`} /> : null}{before.kept ? <Value label={`${before.name}, ${some(before.kept, "piece")}`} value={rupees(before.fee)} /> : null}
    <Heading>Pieces from the chat</Heading>
    {state.sales.length ? state.sales.map((s) => <RecordRow key={s.id} title={s.title} detail={`${s.order} · ${rupees(s.amount)} · ${s.note}`} value={s.state === "waiting" ? "Waiting" : s.fee ? rupees(s.fee) : "No fee"} chevron={false} />) : <p className="cx-status">None yet. A piece shows here once a shopper orders it from the chat.</p>}
    <p className="cx-status">A piece counts as kept three weeks after you sent it, if it is paid and has not come back. {state.ordersAt ? `Orders last read ${when(state.ordersAt)}.` : ""}</p>
  </Frame>;
}
