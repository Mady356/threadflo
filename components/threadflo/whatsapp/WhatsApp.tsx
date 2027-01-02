"use client";
/** The WhatsApp part. Figma page "90 · Proposed", sections A1 to D1. Four screens wait for the link test: typing the code, the first read, "your link has dropped", nothing read yet. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Pencil, Search, X } from "lucide-react";
import { backText, daysAgo, dueText, firstName, isRecord, PART_OF, totalOf, waitText, waLink, workOut, type Action, type Buyer, type Design, type Item, type Parts, type Person, type Role, type State } from "@/lib/whatsapp/model";
import { Chat, Facts, Initial, Main, Open, Page, Photo, Quiet, Section, Thumb, Voice } from "./parts";
import "./whatsapp.css";

export type Props = { state: State; act: (action: Action) => Promise<State>; /** Opens an approved record as a purchase, order or job to finish. */ finish: (id: string) => Promise<void>; path: string; go: (path: string, replace?: boolean) => void; back: () => void; now?: () => number; /** The rest of the app: settings, people, signing out. */ settings?: () => void };
const WORD: Record<string, string> = { purchase: "purchase", order: "order", job: "job" }, ROLES: [Role, string][] = [["buyer", "Buyers"], ["supplier", "Suppliers"], ["karigar", "Karigars"]], ROLE: Record<Role, string> = { buyer: "Buyer", supplier: "Supplier", karigar: "Karigar" };
const FINISH = { purchase: "Purchase", sales: "Sales", production: "Production" }, finishIn = (i: Item) => `Finish in ${FINISH[PART_OF[i.kind as keyof typeof PART_OF]]}`;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1), some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const made = (i: Item) => ({ chat: "made from your chat", message: `made from ${firstName(i.person)}’s message`, voice_note: "made from your voice note", bill: "made from the bill they sent", demand: "made from this week’s demand" })[i.source];
const whenSaid = (at: string, now: number) => { const d = daysAgo(at, now); if (d) return d === 1 ? "yesterday" : `${d} days ago`; const h = Number(new Date(at).toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })); return h < 12 ? "this morning" : h < 17 ? "this afternoon" : "this evening"; };
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }), short = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const heading = (i: Item) => { const total = i.kind === "purchase" ? totalOf(i) : null; return total ? `${i.title}, ${total}` : i.title; };
const pathOf = (i: Item) => `${isRecord(i.kind) ? "approve" : i.kind === "answer" ? "answer" : "promised"}/${i.id}`;
const openIn = (phone: string | null, text: string) => window.open(waLink(phone, text), "_blank", "noopener");

export function WhatsApp({ state: S, act, finish, path, go, back, now = Date.now, settings }: Props) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), root = useRef<HTMLDivElement>(null), first = useRef(true), staffTold = useRef(0);
  // Each screen starts at its heading, for the eye and for a screen reader.
  useEffect(() => { setError(""); if (first.current) { first.current = false; return; } window.scrollTo(0, 0); root.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true }); }, [path]);
  const run = async (action: Action, then?: (next: State) => void) => { if (busy) return; setBusy(true); setError(""); try { const next = await act(action); then?.(next); } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Try again."); } finally { setBusy(false); } };
  const openRecord = async (i: Item) => { if (busy) return; setBusy(true); setError(""); try { await finish(i.id); } catch (e) { setError(e instanceof Error ? e.message : "This could not be opened. Try again."); } finally { setBusy(false); } };
  const note = error && <p className="wa-error" role="alert">{error}</p>, [screen, ...rest] = path.split("/"), id = decodeURIComponent(rest.join("/"));
  /** After one is dealt with, the next in the same list, or Home. */
  const next = (list: "approve" | "answer" | "promised", at: number) => (s: State) => { const l = s[list]; go(l.length ? `${list}/${(l[at] ?? l[0]).id}` : "", true); };
  const gone = <Page back={() => go("")} title="This was already dealt with" actions={<Main onClick={() => go("", true)}>Go to Home</Main>} />;
  const view = (): ReactNode => {
    if (screen === "approve" || screen === "fix" || screen === "answer" || screen === "promised") {
      const list = screen === "fix" ? "approve" : screen, at = S[list].findIndex((i) => i.id === id), item = S[list][at] ?? S.people.flatMap((p) => p.promised).find((i) => i.id === id); if (!item) return gone;
      const common = { item, busy, note, now: now(), back, count: at >= 0 ? `${at + 1} of ${S[list].length}` : undefined, act: (a: Action) => run(a, next(list, Math.max(0, at))) };
      return screen === "approve" ? <Approve key={item.id} {...common} fix={() => go(`fix/${item.id}`)} /> : screen === "fix" ? <Fix key={item.id} {...common} /> : screen === "answer" ? <Answer key={item.id} {...common} /> : <Promise_ key={item.id} {...common} today={S.today} />;
    }
    if (["design", "waiting", "back", "quiet"].includes(screen)) {
      const d = S.designs.find((x) => x.id === id); if (!d) return <Page back={() => go("demand")} title="This design is no longer here" />;
      if (screen === "waiting") return <Page back={back} kicker={d.name} title={d.waiting ? `${some(d.waiting, "buyer")} ${d.waiting === 1 ? "is" : "are"} waiting` : "Nobody is waiting now"} actions={d.waiting ? <>{note}<Main busy={busy} onClick={() => { staffTold.current = d.staff; void run({ do: "back", design: d.id }, () => go(`back/${d.id}`, true)); }}>It’s back in stock</Main></> : null}>
        <Buyers list={d.mine} say={(b) => (b.wants ? `${b.wants} · ${b.asked}` : `Asked ${b.asked}`)} open={(b) => openIn(b.phone, "")} />{d.staff > 0 && <Staff n={d.staff}>Their chats stay with them. They are told when it is back.</Staff>}</Page>;
      if (screen === "back") return <Back d={d} staff={staffTold.current} busy={busy} note={note} act={run} leave={() => go("", true)} back={back} />;
      if (screen === "quiet") return <Page back={back} count={place(S.quiet, d)} kicker={`Posted ${d.days === 1 ? "yesterday" : `${d.days} days ago`}`} title={`Nobody has asked about the ${d.name.toLowerCase()}`} actions={<>{note}<Main busy={busy} onClick={() => { openIn(null, d.name); void run({ do: "repost", design: d.id }, () => go("demand", true)); }}>Post it again in WhatsApp</Main><Quiet busy={busy} onClick={() => run({ do: "hide", design: d.id }, () => go("demand", true))}>Stop tracking this</Quiet></>}>
        <Photo src={d.photo} name={d.name} className="wa-small" /><Facts rows={[["Posted in", some(d.groups, "group")], ["Questions", "None"], ["Posted again", d.reposted ? short(d.reposted) : "Never"]]} /></Page>;
      return <Page back={back} count={place(S.more, d)} kicker={S.more[0]?.id === d.id ? "Most wanted this week" : "This week in your chats"} title={`${some(d.asked, "buyer")} asked for the ${d.name.toLowerCase()}`} actions={d.waiting ? <>{note}<Main busy={busy} onClick={() => run({ do: "make", design: d.id }, (s) => { const j = s.approve.find((i) => i.kind === "job" && i.design_id === d.id); if (j) go(`approve/${j.id}`); })}>Make more</Main><Quiet onClick={() => go(`waiting/${d.id}`)}>See who is waiting</Quiet></> : null}>
        <Photo src={d.photo} name={d.name} className="wa-hero" /><Facts rows={[["Asked", some(d.asked, "buyer")], ["Booked in chat", d.booked], ["Still waiting", d.waiting]]} /><p className="wa-note">Counted from replies to the photo you posted. Asked is not sold.</p></Page>;
    }
    if (screen === "demand") return <Demand S={S} go={go} />;
    if (screen === "wanted" || screen === "unasked") { const quiet = screen === "unasked", list = quiet ? S.quiet : S.more; return <Page back={back} title={quiet ? "Nobody asked" : "Worth making more"}><Designs list={list} go={go} quiet={quiet} all /></Page>; }
    if (screen === "asked") return <Page back={back} kicker="Asked in words, so counted roughly" title={S.topics.length ? `${some(S.topics.length, "thing")} buyers asked for that you don’t have` : "Nothing else was asked for this week"}>
      <div className="wa-list">{S.topics.map((t) => <Open key={t.name} title={t.name} note={[some(t.buyers, "buyer"), t.planned ? "you plan to stock this" : `latest ${t.latest}`].join(" · ")} onClick={() => go(`topic/${encodeURIComponent(t.name)}`)} />)}</div></Page>;
    if (screen === "finish") return S.finish.length ? <Page back={back} kicker="Approved from your chats" title={`${S.finish.length} to finish`}>{note}<div className="wa-list wa-people"><Finishing list={S.finish} finish={openRecord} /></div></Page> : <Page back={() => go("")} title="Nothing is left to finish" />;
    if (screen === "topic") {
      const at = S.topics.findIndex((t) => t.name === id), t = S.topics[at]; if (!t) return <Page back={() => go("asked")} title="This is no longer on the list" />;
      const decide = (decision: "stock" | "no") => run({ do: "topic", topic: t.name, decision }, () => go("asked", true));
      return <Page back={back} count={`${at + 1} of ${S.topics.length}`} kicker="Asked in words, so counted roughly" title={`${some(t.buyers, "buyer")} asked for “${t.name}”`} actions={<>{note}{!t.planned && <Main busy={busy} onClick={() => decide("stock")}>Plan to stock this</Main>}<Quiet busy={busy} onClick={() => decide("no")}>Not for us</Quiet></>}>
        <Chat lines={t.mine.map((b) => ({ who: b.name, text: b.words || "Asked for this" }))} />{t.staff > 0 && <Staff n={t.staff}>Their chats stay with them.</Staff>}</Page>;
    }
    if (screen === "people") return <People S={S} role={(id || "buyer") as Role} go={go} />;
    if (screen === "person") { const p = S.people.find((x) => x.key === id); return p ? <One p={p} S={S} go={go} back={back} now={now()} note={note} finish={openRecord} /> : <Page back={() => go("people")} title="Nothing is open with this person" />; }
    if (screen === "more") return <Page tab title="More"><div className="wa-list wa-loose">
      <Open title="Your WhatsApp" note={S.linked ? `Linked · reading ${some(S.reading, "chat")}` : "Not linked"} onClick={() => go(S.linked ? "chats" : "link")} /><Open title="What the shop sees from you" note="What came of your chats, never the chats" onClick={() => go("sees")} />
      <Open title="Parts" note={partsNote(S.parts)} onClick={() => go("parts")} /><Open title="People in the shop" note={S.inShop === 1 ? "1 has linked their number" : `${S.inShop} have linked their number`} />{S.linked && <Open title="Stop reading my WhatsApp" onClick={() => go("stop")} />}{settings && <Open title="Settings and account" note="Your business, staff and signing out" onClick={settings} />}</div></Page>;
    if (screen === "sees") return <Page back={back} kicker="Your chats stay yours" title="The shop sees what came of your chats, never the chats" actions={S.linked ? <><Main onClick={() => go("chats")}>Change my chats</Main><Quiet onClick={() => go("stop")}>Stop reading my WhatsApp</Quiet></> : null}>
      <h2 className="wa-sub">From your chats this week</h2><Facts rows={[["Orders", S.sees.orders], ["Promises", S.sees.promises], ["Designs asked for", S.sees.designs]]} />
      <h2 className="wa-sub wa-ruled">Never shown to anyone in the shop</h2><ul className="wa-never">{["Your messages, photos and voice notes", "The names of people you talk to", "How many chats or orders are yours"].map((t) => <li key={t}><X size={16} aria-hidden />{t}</li>)}</ul></Page>;
    if (screen === "parts") return <PartsPage S={S} busy={busy} note={note} act={run} back={back} />;
    if (screen === "stop") return <Page back={back} kicker="Your WhatsApp" title="Stop Threadflo reading this number?" actions={<>{note}<Main caution busy={busy} onClick={() => run({ do: "stop" }, () => go("more", true))}>Stop reading</Main><Quiet onClick={back}>Keep it on</Quiet></>}>
      <Facts rows={[["Reading", "Stops now"], ["Orders and purchases already made", "Stay in the shop"], ["Your chats kept by Threadflo", "Deleted"], ["On your phone", "Threadflo leaves Linked devices"]]} /></Page>;
    if (screen === "chats") return <Chats S={S} busy={busy} note={note} act={run} go={go} back={back} />;
    if (!S.linked) return <LinkNumber S={S} busy={busy} note={note} act={run} back={screen === "link" ? back : undefined} leave={() => go("more")} />;
    if (!S.reading) return <Chats S={S} busy={busy} note={note} act={run} go={go} />;
    return <Home S={S} go={go} now={now()} note={note} finish={openRecord} />;
  };
  return <div className="wa" ref={root}>{view()}</div>;
}

const place = (list: Design[], d: Design) => { const i = list.findIndex((x) => x.id === d.id); return i < 0 ? undefined : `${i + 1} of ${list.length}`; };
const partsNote = (p: Parts) => { const on = Object.values(p).filter(Boolean).length; return on === 3 ? "All parts are on" : on ? `WhatsApp and ${on} more are on` : "WhatsApp is on · 3 more you can add"; };
const Staff = ({ n, children }: { n: number; children: ReactNode }) => <div className="wa-staff"><strong>{n} more asked through your staff</strong><p>{children}</p></div>;
const Buyers = ({ list, say, open }: { list: Buyer[]; say: (b: Buyer) => string; open?: (b: Buyer) => void }) => <div className="wa-list wa-people">{list.map((b) => <Open key={b.id} lead={<Initial name={b.name} />} title={b.name} note={say(b)} onClick={open && (() => open(b))} />)}</div>;

const Finishing = ({ list, finish }: { list: Item[]; finish: (i: Item) => void }) => list.map((i) => <Open key={i.id} lead={<Thumb item={i} />} title={i.title} note={finishIn(i)} onClick={() => finish(i)} />);
function Home({ S, go, now, note, finish }: { S: State; go: Props["go"]; now: number; note: ReactNode; finish: (i: Item) => void }) {
  const parts = [S.approve.length && `${S.approve.length} to approve`, S.answer.length && `${S.answer.length} to answer`, S.promised.length && some(S.promised.length, "promise"), S.finish.length && `${S.finish.length} to finish`].filter(Boolean).join(", "), best = S.more[0];
  const row = (i: Item, note: string) => <Open lead={<Thumb item={i} />} title={i.title} note={note} onClick={() => go(pathOf(i))} />;
  if (!parts) return <Page tab kicker={day(S.today)} title="You’re all caught up">{best && <button type="button" className="wa-best" onClick={() => go(`design/${best.id}`)}><Photo src={best.photo} name={best.name} className="wa-hero" /><strong>{some(best.asked, "buyer")} asked for this one</strong><small>Your most wanted design this week</small></button>}</Page>;
  const [a, b, c] = [S.approve[0], S.answer[0], S.promised[0]];
  return <Page tab kicker={day(S.today)} title={parts}>
    {a && <Section title="Ready to approve" count={S.approve.length}>{row(a, [a.kind === "purchase" ? totalOf(a) : null, made(a)].filter(Boolean).join(", ").replace(/^m/, "M"))}</Section>}
    {b && <Section title="To answer" count={S.answer.length}>{row(b, waitText(b.said_at, now))}</Section>}
    {c && <Section title="Promised" count={S.promised.length}>{row(c, c.due_on ? dueText(c.due_on, S.today) : `Said ${whenSaid(c.said_at, now)}`)}</Section>}
    {S.finish.length > 0 && <Section title="To finish" count={S.finish.length} open={S.finish.length > 1 ? () => go("finish") : undefined}><Finishing list={S.finish.slice(0, 1)} finish={finish} /></Section>}{note}</Page>;
}

type One_ = { item: Item; busy: boolean; note: ReactNode; now: number; back: () => void; count?: string; act: (a: Action) => void };
const Proof = ({ item }: { item: Item }) => <>{item.voice && <Voice {...item.voice} />}{item.heard && <p className="wa-heard">{item.heard}</p>}{item.photo && <Photo src={item.photo} name={item.source === "bill" ? "The bill" : "The photo in the chat"} className={item.source === "bill" ? "wa-bill" : "wa-hero"} />}{item.lines?.length ? <Chat lines={item.lines} /> : null}</>;
/** What the rest of the shop knows, for the person to use. It is never sent to anybody. */
const Knows = ({ item }: { item: Item }) => item.known?.length ? <div className="wa-knows"><Facts rows={item.known.map((k) => [`From ${FINISH[k.part]}`, k.text])} /></div> : null;
const Approve = ({ item: i, busy, note, now, back, count, act, fix }: One_ & { fix: () => void }) => <Page back={back} count={count} kicker={`${cap(made(i))}${i.source === "chat" || i.source === "bill" ? ` ${whenSaid(i.said_at, now)}` : ""}`} title={heading(i)} actions={<>{note}<Main busy={busy} onClick={() => act({ do: "approve", id: i.id })}>Approve {WORD[i.kind]}</Main><Quiet busy={busy} onClick={fix}>Not right</Quiet></>}>
  <Proof item={i} />{i.check && <p className="wa-check">{i.check}</p>}<Facts rows={(i.fields ?? []).map((f) => [f.label, f.value ?? "Not said yet"])} /><Knows item={i} /></Page>;

function Fix({ item: i, busy, note, back, act }: One_) {
  const [fields, setFields] = useState(i.fields ?? []), shown = workOut(fields), auto = shown !== fields, was = i.fields ?? [], changed = fields.findIndex((f, n) => (f.value ?? "") !== (was[n]?.value ?? ""));
  return <Page back={back} kicker={i.title} title="What should change?" actions={<>{note}<Main busy={busy} onClick={() => act({ do: "approve", id: i.id, fields: shown })}>Save and approve</Main><Quiet busy={busy} onClick={() => act({ do: "wrong", id: i.id })}>This is not {i.kind === "order" ? "an order" : `a ${WORD[i.kind]}`}</Quiet></>}>
    <div className="wa-facts">{shown.map((f, n) => f.key === "total" && auto ? <div key={n}><span>{f.label}, worked out again</span><strong aria-live="polite">{f.value}</strong></div> : <label key={n}><span>{f.label}</span><input value={fields[n].value ?? ""} placeholder="Not said yet" maxLength={200} onChange={(e) => setFields(fields.map((x, k) => (k === n ? { ...x, value: e.target.value } : x)))} /><Pencil size={14} aria-hidden /></label>)}</div>
    {changed >= 0 && <p className="wa-note">{was[changed].value ? `Threadflo read ${was[changed].value}. ` : ""}Your correction is kept, so we can see what it gets wrong.</p>}</Page>;
}

/** WhatsApp cannot tell us a message was sent, so the person says so. */
function useSent() { const [sent, setSent] = useState(false); return { sent, open: (phone: string | null, text: string) => { openIn(phone, text); setSent(true); } }; }
function Answer({ item: i, busy, note, now, back, count, act }: One_) {
  const [reply, setReply] = useState(i.reply ?? ""), { sent, open } = useSent();
  return <Page back={back} count={count} kicker={i.source === "demand" ? "Back in stock" : waitText(i.said_at, now)} title={i.title} actions={<>{note}{sent ? <><Main busy={busy} onClick={() => act({ do: "done", id: i.id })}>I sent it</Main><Quiet onClick={() => open(i.phone, reply)}>Open WhatsApp again</Quiet></> : <><Main onClick={() => open(i.phone, reply)}>Open in WhatsApp</Main><Quiet busy={busy} onClick={() => act({ do: "dismiss", id: i.id })}>No reply needed</Quiet></>}</>}>
    <Proof item={i} /><Knows item={i} /><label className="wa-reply"><span>Your reply</span><textarea value={reply} rows={3} maxLength={1000} placeholder="Write a reply, or write it in WhatsApp" onChange={(e) => setReply(e.target.value)} /></label></Page>;
}
function Promise_({ item: i, busy, note, now, back, count, act, today }: One_ & { today: string }) {
  const { sent, open } = useSent(), who = firstName(i.person), ours = i.kind === "promise_by_us", early = Boolean(i.due_on && i.due_on > today);
  return <Page back={back} count={count} kicker={i.due_on ? cap(dueText(i.due_on, today)) : "No date was given"} title={i.title} actions={<>{note}{ours ? (sent ? <><Main busy={busy} onClick={() => act({ do: "done", id: i.id })}>I sent it</Main><Quiet onClick={() => open(i.phone, "")}>Open WhatsApp again</Quiet></> : <><Main onClick={() => open(i.phone, "")}>Open in WhatsApp</Main><Quiet busy={busy} onClick={() => act({ do: "done", id: i.id })}>Already done</Quiet></>)
    : <><Main busy={busy} onClick={() => act({ do: "done", id: i.id })}>Yes, it’s done</Main>{!early && <Quiet busy={busy} onClick={() => { openIn(i.phone, ""); act({ do: "later", id: i.id }); }}>Not yet, ask {who}</Quiet>}</>}</>}>
    <Proof item={i} /><Knows item={i} /><p className="wa-heard">Said {whenSaid(i.said_at, now)}.</p>{!early && <h2 className="wa-ask">{i.question ?? (ours ? "Have you done it?" : "Did it happen?")}</h2>}</Page>;
}

const Designs = ({ list, go, quiet, all }: { list: Design[]; go: Props["go"]; quiet?: boolean; all?: boolean }) => <div className={`wa-designs${quiet ? " wa-faded" : ""}`}>{(all ? list : list.slice(0, 3)).map((d) => <button type="button" key={d.id} onClick={() => go(`${quiet ? "quiet" : "design"}/${d.id}`)}><Photo src={d.photo} name="" /><strong>{d.name}</strong><small>{quiet ? some(d.days, "day") : `${d.asked} asked`}</small></button>)}</div>;
function Demand({ S, go }: { S: State; go: Props["go"] }) {
  const top = S.more.find((d) => d.waiting > 0), nothing = !S.more.length && !S.topics.length && !S.quiet.length;
  return <Page tab kicker="This week in your chats" title={top ? `${some(top.waiting, "buyer")} ${top.waiting === 1 ? "is" : "are"} waiting for the ${top.name.toLowerCase()}` : nothing ? "Nothing asked for yet this week" : "Nobody is waiting for a design"}>
    {nothing && <p className="wa-note">Post a photo in a group you chose. Replies to it are counted here.</p>}
    {S.more.length > 0 && <Section title="Worth making more" count={S.more.length} open={() => go("wanted")}><Designs list={S.more} go={go} /></Section>}
    {S.topics.length > 0 && <Section title="Asked for, not in your shop" count={S.topics.length} open={() => go("asked")}>{S.topics.slice(0, 2).map((t) => <button type="button" key={t.name} className="wa-topic" onClick={() => go(`topic/${encodeURIComponent(t.name)}`)}><span>{t.name}</span><small>{some(t.buyers, "buyer")}</small></button>)}</Section>}
    {S.quiet.length > 0 && <Section title="Nobody asked" count={S.quiet.length} open={() => go("unasked")}><Designs list={S.quiet} go={go} quiet /></Section>}</Page>;
}
function Back({ d, staff, busy, note, act, leave, back }: { d: Design; staff: number; busy: boolean; note: ReactNode; act: (a: Action, then?: (s: State) => void) => void; leave: () => void; back: () => void }) {
  const [first] = d.mine;
  return <Page back={back} kicker={d.name} title={first ? `Back in stock. ${some(d.mine.length, "buyer")} to tell.` : "Back in stock. Everyone is told."} actions={first ? <>{note}<Main busy={busy} onClick={() => { openIn(first.phone, backText(d.name)); act({ do: "told", ask: first.id }); }}>{`Tell ${firstName(first.name)} in WhatsApp`}</Main><Quiet busy={busy} onClick={() => act({ do: "keep", design: d.id }, leave)}>Later, keep them on Home</Quiet></> : <Main onClick={leave}>Go to Home</Main>}>
    <Buyers list={d.mine} say={(b) => b.wants ?? `Asked ${b.asked}`} />{staff > 0 && <p className="wa-note">Your staff have been asked to tell their buyers.</p>}</Page>;
}

function People({ S, role, go }: { S: State; role: Role; go: Props["go"] }) {
  const list = S.people.filter((p) => p.role === role);
  return <Page tab title="People"><div className="wa-tabs" role="group" aria-label="Who">{ROLES.map(([r, label]) => <button type="button" key={r} aria-pressed={r === role} onClick={() => go(`people/${r}`, true)}>{label}</button>)}</div>
    {list.length ? <div className="wa-list wa-people">{list.map((p) => <Open key={p.key} lead={<Initial name={p.name} />} title={p.name} note={p.line} onClick={() => go(`person/${encodeURIComponent(p.key)}`)} />)}</div> : <p className="wa-note">No {ROLES.find(([r]) => r === role)?.[1].toLowerCase()} in the chats you chose yet.</p>}</Page>;
}
const One = ({ p, S, go, back, now, note, finish }: { p: Person; S: State; go: Props["go"]; back: () => void; now: number; note: ReactNode; finish: (i: Item) => void }) => {
  const records = p.open.filter((i) => isRecord(i.kind)), answers = p.open.filter((i) => i.kind === "answer"), left = new Set(S.finish.map((i) => i.id)), toFinish = p.before.filter((i) => left.has(i.id)), row = (i: Item, note: string) => <Open key={i.id} lead={<Thumb item={i} />} title={i.title} note={note} onClick={() => go(pathOf(i))} />;
  return <Page back={back} actions={<Main onClick={() => openIn(p.phone, "")}>Open in WhatsApp</Main>}><div className="wa-who"><Initial name={p.name} big /><div><h1 tabIndex={-1}>{p.name}</h1><p>{ROLE[p.role]} · in your chats</p></div></div>
    {records.length > 0 && <Section title="Ready to approve">{records.map((i) => row(i, [totalOf(i), made(i)].filter(Boolean).join(", ").replace(/^m/, "M")))}</Section>}{answers.length > 0 && <Section title="To answer">{answers.map((i) => row(i, waitText(i.said_at, now)))}</Section>}
    {p.promised.length > 0 && <Section title="Promised">{p.promised.map((i) => <Open key={i.id} title={i.title} note={i.due_on ? cap(dueText(i.due_on, S.today)) : `Said ${whenSaid(i.said_at, now)}`} onClick={() => go(pathOf(i))} />)}</Section>}
    {toFinish.length > 0 && <Section title="To finish"><Finishing list={toFinish} finish={finish} /></Section>}{note}
    {p.before.length > 0 && <Section title="Before this">{p.before.slice(0, 20).map((i) => <div className="wa-before" key={i.id}><div><strong>{i.title}</strong><small>{short(i.said_at)}</small></div><b>{totalOf(i)}</b></div>)}</Section>}
    {!p.open.length && !p.promised.length && !p.before.length && <p className="wa-note">Nothing is open with {p.name}.</p>}</Page>;
};

const PART: [keyof Parts, string, string][] = [["purchase", "Purchase", "Bills, and what you owe suppliers"], ["production", "Production", "Jobs with karigars"], ["sales", "Sales", "Orders, stock, and what buyers owe you"]];
const PartsPage = ({ S, busy, note, act, back }: { S: State; busy: boolean; note: ReactNode; act: (a: Action) => void; back: () => void }) => <Page back={back} kicker="Parts" title="Use only what your business needs" actions={<>{note}<p className="wa-note">{S.admin ? "A part that is off is hidden from the tabs for everyone in the shop. Turn one on later and nothing is lost." : "Only the owner or an admin can change parts."}</p></>}>
  <div className="wa-list wa-loose">{([[null, "WhatsApp", "Reads the chats you choose"], ...PART] as const).map(([part, name, what]) => <div className="wa-open" key={name}><span className="wa-words"><strong id={`wa-part-${name}`}>{name}</strong><small>{what}</small></span><button type="button" role="switch" className="wa-switch" aria-labelledby={`wa-part-${name}`} aria-checked={part ? S.parts[part] : true} disabled={busy || !part || !S.admin} onClick={() => part && act({ do: "part", part, on: !S.parts[part] })} /></div>)}</div></Page>;

const RISKS = [["WhatsApp could ban this number.", "It doesn’t allow apps like Threadflo, even ones that only read. That risk is yours to take."], ["Only the chats you choose are kept.", "WhatsApp passes on every chat. From the rest, only the name and number are kept, so you can choose them later."], ["Nobody in the shop can open your chats.", "They see facts, such as a design that someone asked for. Never your words."]];
/** The warning first, then the number, then the code to type on the phone. */
function LinkNumber({ S, busy, note, act, back, leave }: { S: State; busy: boolean; note: ReactNode; act: (a: Action) => void; back?: () => void; leave: () => void }) {
  const [agreed, setAgreed] = useState(false), [phone, setPhone] = useState(S.link.phone ?? ""), { step, code, trouble } = S.link;
  if (step === "code") return <Page low={!back} back={back} kicker={`For +${S.link.phone}`} title="Type this code on your phone" actions={<Quiet busy={busy} onClick={() => act({ do: "stop" })}>Cancel</Quiet>}>
    <p className="wa-code" aria-label={`Code ${code!.split("").join(" ")}`}>{code!.slice(0, 4)}-{code!.slice(4)}</p>
    <ol className="wa-steps"><li>Open WhatsApp on this number’s phone.</li><li>Go to Settings, then Linked devices, then Link a device.</li><li>Tap “Link with phone number instead” and type the code.</li></ol><p className="wa-note" role="status">This page moves on by itself once it is linked.</p></Page>;
  if (step === "waiting") return <Page low={!back} back={back} title="Getting your code" actions={<Quiet busy={busy} onClick={() => act({ do: "stop" })}>Cancel</Quiet>}><p className="wa-note" role="status">This takes a few seconds. If no code comes within a minute, cancel and try again later.</p></Page>;
  if (agreed) return <Page low={!back} back={() => setAgreed(false)} title="Which number do you want to link?" actions={<>{note}<Main busy={busy || !phone.trim()} onClick={() => act({ do: "link", phone })}>Get my code</Main></>}>
    {trouble && <p className="wa-check" role="status">{trouble}</p>}<label className="wa-phone"><span>Your WhatsApp number</span><input type="tel" inputMode="tel" autoComplete="tel" value={phone} maxLength={20} placeholder="98000 00001" onChange={(e) => setPhone(e.target.value)} /></label></Page>;
  return <Page low={!back} back={back} title="Before you link your number" actions={<>{note}<Main onClick={() => setAgreed(true)}>Link my number</Main><Quiet onClick={leave}>Not now</Quiet></>}>
    {trouble && <p className="wa-check" role="status">{trouble}</p>}<div className="wa-risks">{RISKS.map(([t, w]) => <div key={t}><strong>{t}</strong><p>{w}</p></div>)}</div></Page>;
}
function Chats({ S, busy, note, act, go, back }: { S: State; busy: boolean; note: ReactNode; act: (a: Action, then?: () => void) => void; go: Props["go"]; back?: () => void }) {
  const [chosen, setChosen] = useState(() => new Set(S.chats.filter((c) => c.chosen).map((c) => c.id))), [find, setFind] = useState(""), list = S.chats.filter((c) => c.name.toLowerCase().includes(find.trim().toLowerCase()));
  const flip = (id: string) => setChosen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  return <Page low={!back} back={back} title="Which chats are for work?" actions={<>{note}<Main busy={busy || !chosen.size} onClick={() => act({ do: "chats", ids: [...chosen] }, () => go("", true))}>{chosen.size ? `Read ${chosen.size === 1 ? "this chat" : `these ${chosen.size} chats`}` : "Choose at least one chat"}</Main></>}>
    <label className="wa-search"><Search size={18} aria-hidden /><input type="search" value={find} placeholder="Search groups and people" aria-label="Search groups and people" onChange={(e) => setFind(e.target.value)} /></label>
    <div className="wa-chats">{list.map((c) => <button type="button" role="checkbox" key={c.id} aria-checked={chosen.has(c.id)} onClick={() => flip(c.id)}><Initial name={c.name} /><span className="wa-words"><strong>{c.name}</strong>{(c.people || c.role) && <small>{c.people ? some(c.people, "person").replace("persons", "people") : ROLE[c.role!]}</small>}</span><i className="wa-tick" aria-hidden>{chosen.has(c.id) && <Check size={14} strokeWidth={3} />}</i></button>)}</div>{!list.length && <p className="wa-note">{find ? "No chat has that name." : "Your chats are on their way from WhatsApp. This can take a few minutes."}</p>}</Page>;
}
