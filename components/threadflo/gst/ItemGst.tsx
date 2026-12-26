"use client";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useOSAccess } from "@/components/os/useOSAccess";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { hsnWords } from "@/lib/tax/hsn-words";
import {
  alreadyConfirmed, BASES, betweenRates, chooseFirst, cleanHsn, firstAnswers, FORMS, formsFor, goodHsn, groupName, missingAnswer, pieceRule, RATES_SINCE, sameAnswer,
  type GstAnswers, type GstGroup, type GstItem, type GstOverview, type GstSaved,
} from "@/lib/tax/item-gst";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button, DirectoryRecord, SearchInput } from "../ui";
import { Heading, Notice } from "../connections/parts";
import "./item-gst.css";

export type GstKey = { category: string; codes: string[]; from: GstGroup["from"]; confirmed: boolean; rule: string | null; rate: string | null };
export type GstCalls = {
  overview: () => Promise<GstOverview>;
  items: (group: GstKey) => Promise<{ items: GstItem[]; more: boolean }>;
  save: (step: { operation: string; group: GstKey; answers: GstAnswers; only: string[] | null; except: string[] | null }) => Promise<GstSaved>;
};
const number = (n: number) => n.toLocaleString("en-IN"), items = (n: number) => `${number(n)} ${n === 1 ? "item" : "items"}`, rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const FROM = { list: ", from your own list", shop: ", as on the rest of the design", bill: ", from suppliers' bills", "": "" } as const;
const keyOf = (g: GstGroup): GstKey => ({ category: g.category, codes: g.codes, from: g.from, confirmed: Boolean(g.confirmed), rule: g.confirmed?.rule ?? null, rate: g.confirmed?.rate == null ? null : String(g.confirmed.rate) });
const idOf = (g: GstGroup) => [g.confirmed ? "confirmed" : "waiting", g.category.toLowerCase(), g.hsn, g.confirmed?.rule ?? "", g.confirmed?.rate ?? ""].join("|");
const rateWords = (hsn: string, rate: number | undefined, date: string) => { const rule = pieceRule(hsn, date); return rule ? `${rule.low}%, or ${rule.high}% above ${rupees(rule.limit)}` : rate == null ? "" : `${rate}%`; };

/** More, Items, GST on your items. Off unless NEXT_PUBLIC_THREADFLO_GST_SETUP is 1. */
export function ItemGst() {
  const { role } = useOSAccess(), entity = useWorkspaceBootstrap().data?.activeEntityId;
  const ask = useCallback(async <T,>(url: string, body?: object): Promise<T> => {
    const response = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" }).catch(() => null);
    const answer = await response?.json().catch(() => null);
    if (!response?.ok || !answer) throw Error(answer?.error || "No answer from threadflo. Check your connection and try again.");
    return answer;
  }, []);
  const calls = useCallback((): GstCalls => ({
    overview: () => ask(`/api/item-gst?${new URLSearchParams({ entity: entity! })}`),
    items: (group) => ask(`/api/item-gst?${new URLSearchParams({ entity: entity!, group: JSON.stringify(group) })}`),
    save: (step) => ask("/api/item-gst", { entity, ...step }),
  }), [ask, entity]);
  if (!["owner", "admin", "manager"].includes(role)) return <Page title="GST on your items"><p className="ig-say">Ask an owner or manager to confirm GST.</p></Page>;
  return entity ? <GstScreens key={entity} calls={calls()} owner={role !== "manager"} /> : <Page title="GST on your items"><p className="ig-say" role="status">Opening…</p></Page>;
}
const Page = ({ title, context, back = "/more/products", onBack, footer, children }: { title: string; context?: string; back?: string; onBack?: () => void; footer?: ReactNode; children: ReactNode }) =>
  <MoreSurface title={title} context={context} back={back} onBack={onBack} operationalHeader className="cx-screen ig" footer={footer}>{children}</MoreSurface>;

export function GstScreens({ calls, owner }: { calls: GstCalls; owner: boolean }) {
  const params = useSearchParams(), here = params?.get("group") || "", choosing = params?.get("choose") === "1", sale = /^[0-9a-f-]{36}$/i.test(params?.get("sale") || "") ? params!.get("sale")! : "";
  const call = useRef(calls), depth = useRef(0), [view, setView] = useState<GstOverview | null>(null), [error, setError] = useState(""), [done, setDone] = useState("");
  const load = useCallback(async () => { setError(""); try { setView(await call.current.overview()); } catch (reason) { setError((reason as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  // Each page has its own address, so the phone's own back button goes one page back and not out of the task.
  const open = useCallback((group: string, choose = false) => { const next = new URLSearchParams(window.location.search); next.delete("choose"); next.delete("group"); if (group) next.set("group", group); if (choose) next.set("choose", "1"); depth.current++; window.history.pushState(null, "", `?${next}`); window.scrollTo(0, 0); }, []);
  const back = useCallback(() => { if (depth.current > 0) { depth.current--; window.history.back(); } else { const next = new URLSearchParams(window.location.search); if (next.has("choose")) next.delete("choose"); else next.delete("group"); window.history.replaceState(null, "", `?${next}`); } window.scrollTo(0, 0); }, []);
  if (!view) return <Page title="GST on your items">{error ? <><Notice tone="error" title="That did not work">{error}</Notice><Button onClick={() => void load()}>Try again</Button></> : <p className="ig-say" role="status">Looking at your items…</p>}</Page>;
  const group = view.groups.find((g) => idOf(g) === here);
  if (group) return <Group key={here} group={group} view={view} calls={call.current} choosing={choosing} onChoose={() => open(here, true)} onBack={back}
    onSaved={async (words) => { setDone(words); await load(); depth.current = 0; const next = new URLSearchParams(window.location.search); next.delete("group"); next.delete("choose"); window.history.replaceState(null, "", `?${next}`); window.scrollTo(0, 0); }} />;

  const waiting = view.groups.filter((g) => !g.confirmed), confirmed = view.groups.filter((g) => g.confirmed);
  return <Page title="GST on your items" back={sale ? `/sales?visit=${sale}` : undefined} footer={sale ? <ActionLink variant={done ? "primary" : "secondary"} href={`/sales?visit=${sale}`}>Back to the sale</ActionLink> : undefined}>
    {done && <Notice tone="success" title={done}>{waiting.length ? "The next group is ready below." : "Every item has its GST."}</Notice>}
    {error && <Notice tone="error" title="The list may be old">{error}</Notice>}
    {view.items > 0 && <section className="ig-sum"><strong>{view.waiting ? `${items(view.waiting)} to confirm` : `All ${items(view.items)} confirmed`}</strong>
      <p>{view.waiting ? "They cannot go on a GST bill yet. One answer covers a whole group." : "New items show up here when they come in."}</p></section>}
    {view.details !== "done" && <section className="ig-first"><Notice tone="attention" title={view.details === "registration" ? "Your GST number comes first" : "One question is still open"}>{view.details === "registration"
      ? "A GST bill also needs your GST number and address, checked in Business details."
      : "Bills to buyers with a GST number wait until Business details says whether turnover was ever above ₹5 crore."}</Notice>
      {owner ? <ActionLink href="/more/settings/business?from=gst">Open Business details</ActionLink> : <p className="ig-say">An owner can add this in Business details.</p>}</section>}
    {!view.items && <Notice tone="information" title="No items yet">Add items or bring in your list first. Their GST is confirmed here.</Notice>}
    {waiting.length > 0 && <section><Heading>To confirm</Heading>{waiting.map((g) => { const known = alreadyConfirmed(g, view.groups);
      return <DirectoryRecord key={idOf(g)} name={groupName(g.category)} value={number(g.items)} onClick={() => { setDone(""); open(idOf(g)); }}
        detail={known ? `HSN ${known.hsn}, like your other ${number(known.items)}` : g.hsn ? `HSN ${g.hsn}${g.from === "bill" ? ", from suppliers' bills" : ""}` : "No HSN code yet"} />; })}</section>}
    {confirmed.length > 0 && <section><Heading>Confirmed</Heading>{confirmed.map((g) => <DirectoryRecord key={idOf(g)} name={groupName(g.category)} value={number(g.items)} onClick={() => { setDone(""); open(idOf(g)); }}
      detail={`HSN ${g.hsn} · ${rateWords(g.hsn, g.confirmed!.rate, view.today)}`} />)}</section>}
  </Page>;
}

type Choice = { all: boolean; ids: Set<string> };
function Group({ group, view, calls, choosing, onChoose, onBack, onSaved }: { group: GstGroup; view: GstOverview; calls: GstCalls; choosing: boolean; onChoose: () => void; onBack: () => void; onSaved: (words: string) => Promise<void> }) {
  const [answers, setAnswers] = useState(() => firstAnswers(group, view.groups, view.today)), [choice, setChoice] = useState<Choice>(() => ({ all: !chooseFirst(group), ids: new Set() }));
  const [list, setList] = useState<{ items: GstItem[]; more: boolean } | null>(null), [listError, setListError] = useState(""), [changing, setChanging] = useState(!group.confirmed);
  const [wrong, setWrong] = useState<{ field: string; text: string } | null>(null), [busy, setBusy] = useState(false), [left, setLeft] = useState(0), [noting, setNoting] = useState(false), [dating, setDating] = useState(false);
  const operation = useRef(""), form = useRef<HTMLFormElement>(null), key = useRef(keyOf(group));
  const load = useCallback(async () => { setListError(""); try { setList(await calls.items(key.current)); } catch (reason) { setListError((reason as Error).message); } }, [calls]);
  useEffect(() => { void load(); }, [load]);
  const known = group.confirmed ? null : alreadyConfirmed(group, view.groups);
  const set = (change: Partial<GstAnswers>) => { operation.current = ""; setWrong(null); setAnswers((old) => { const next = { ...old, ...change }; return next.basis === "alike" && !sameAnswer(next, known) ? { ...next, basis: "" } : next; }); };
  const choose = (next: Choice) => { operation.current = ""; setWrong(null); setChoice(next); };
  const isIn = (id: string) => choice.all !== choice.ids.has(id), count = choice.all ? group.items - choice.ids.size : choice.ids.size;
  const hsn = cleanHsn(answers.hsn), good = goodHsn(hsn), rule = good ? pieceRule(hsn, answers.from) : null, forms = good ? formsFor(hsn) : [], name = groupName(group.category);
  const stuck = (list?.items || []).filter((i) => isIn(i.id) && good && betweenRates(hsn, answers.from, i.price)), short = good && hsn.length < view.digits;

  async function save() {
    const problem = !count ? { field: "items", text: "Choose the items first." } : missingAnswer(answers, view.today, known) || (short && view.details === "done" ? { field: "hsn", text: "With turnover above ₹5 crore, bills need at least 6 digits." } : null);
    setWrong(problem);
    if (problem) { form.current?.querySelector<HTMLElement>(`[data-field="${problem.field}"] :is(input, button)`)?.focus(); return; }
    setBusy(true); operation.current ||= crypto.randomUUID();
    try {
      const step = { operation: operation.current, group: key.current, answers, only: choice.all ? null : [...choice.ids], except: choice.all && choice.ids.size ? [...choice.ids] : null };
      for (let rest = Infinity, still = 0; rest > 0;) { const { saved, left: now } = await calls.save(step); still = saved ? 0 : still + 1; if (still > 2) throw Error("Someone else is changing these items. Open the group again."); rest = now; setLeft(now); }
      await onSaved(`${name}: ${items(count)} confirmed`);
    } catch (reason) { setWrong({ field: "save", text: (reason as Error).message }); setBusy(false); }
  }

  if (choosing) return <Choose name={name} group={group} list={list} error={listError} retry={load} choice={choice} onChange={choose} count={count} onBack={onBack} />;
  const record = group.confirmed, help = (field: string) => wrong?.field === field ? <small className="ig-wrong" role="alert">{wrong.text}</small> : null;
  if (record && !changing) return <Page title={name} context={items(group.items)} onBack={onBack} footer={<Button onClick={() => setChanging(true)}>Change</Button>}>
    <dl className="ig-facts">
      <div><dt>HSN code</dt><dd>{group.hsn}<small>{hsnWords(group.hsn)}</small></dd></div>
      <div><dt>GST</dt><dd>{rateWords(group.hsn, record.rate, view.today)}{pieceRule(group.hsn, view.today) && <small>By the price of each {pieceRule(group.hsn, view.today)!.unit}, before GST</small>}</dd></div>
      <div><dt>For bills from</dt><dd>{day(record.effectiveFrom)}</dd></div>
      <div><dt>Confirmed</dt><dd>{[record.reviewedAt && day(record.reviewedAt.slice(0, 10)), group.by].filter(Boolean).join(", by ")}<small>{record.evidence}</small></dd></div>
    </dl>
  </Page>;

  const pill = (field: "form" | "rate" | "basis", value: string, label: string) => <label className="ig-pill" key={value}><input type="radio" name={field} value={value} checked={answers[field] === value} onChange={() => set({ [field]: value })} /><span>{label}</span></label>;
  return <Page title={name} context={items(group.items)} onBack={onBack} footer={<><p className="ig-save" role="status">{wrong?.field === "save" ? <span className="ig-wrong">{wrong.text}</span> : busy && left ? `Saving, ${number(left)} to go` : ""}</p>
    <Button variant="primary" loading={busy} onClick={() => void save()}>{busy ? "Saving…" : wrong?.field === "save" ? "Try again" : !count ? "Confirm" : record ? `Save for ${items(count)}` : `Confirm for ${items(count)}`}</Button></>}>
    <form ref={form} className="ig-form" onSubmit={(event) => { event.preventDefault(); void save(); }}><fieldset disabled={busy}>
      <div data-field="items"><DirectoryRecord name={count === group.items ? "All of them" : count ? items(count) : "Which items?"} value={count ? "Change" : "Choose"} onClick={onChoose}
        detail={count === group.items ? "Leave out any that are different" : count ? `${number(group.items - count)} left out` : "These have no category, so choose the ones that belong together"} />{help("items")}</div>
      <div className="ig-part" data-field="hsn"><label className={`cx-field${wrong?.field === "hsn" ? " cx-field-error" : ""}`}><span>HSN code{known && hsn === known.hsn ? `, as on your other ${name}` : group.codes.includes(hsn) ? FROM[group.from] : ""}</span><input value={answers.hsn} inputMode="numeric" maxLength={12} autoComplete="off" placeholder="On your bills, or ask your CA" onChange={(event) => set({ hsn: event.target.value })} /></label>
        {help("hsn")}{good && hsnWords(hsn) && <p className="ig-say">{hsnWords(hsn)}</p>}
        {short && view.details === "turnover" && <p className="ig-say ig-amber">Your bills need 6 digits, unless Business details says turnover never went above ₹5 crore.</p>}</div>
      {forms.length > 0 && <fieldset className="ig-part" data-field="form"><legend>What are they?</legend><div className="ig-pills">{forms.map((value) => pill("form", value, FORMS[value]))}</div>{help("form")}</fieldset>}
      {rule ? <section className="ig-part"><h2>GST</h2><dl className="ig-rule"><div><dt>{rule.low}%</dt><dd>up to {rupees(rule.limit)} a {rule.unit}</dd></div><div><dt>{rule.high}%</dt><dd>above {rupees(rule.limit)}</dd></div></dl><p className="ig-say">Before GST. threadflo picks the rate from the price of each {rule.unit} on the bill.</p></section>
        : good ? <fieldset className="ig-part" data-field="rate"><legend>GST rate</legend><div className="ig-pills">{["3", "5", "18"].map((value) => pill("rate", value, `${value}%`))}<label className="ig-other"><input value={["3", "5", "18"].includes(answers.rate) ? "" : answers.rate} inputMode="decimal" maxLength={5} aria-label="Another rate, in percent" placeholder="Other" onChange={(event) => set({ rate: event.target.value.replace("%", "") })} /><span aria-hidden>%</span></label></div>{help("rate")}
          {group.billRates.length > 0 && <p className="ig-say">Suppliers charged you {group.billRates.map((rate) => `${rate}%`).join(" and ")}.</p>}</fieldset> : null}
      {stuck.length > 0 && rule && <Notice tone="attention" title={`${items(stuck.length)} ${stuck.length === 1 ? "has" : "have"} a price no rate fits`}>{`With GST, ${rupees(rule.lowTop + 1)} to ${rupees(rule.highFrom)} is too much for ${rule.low}% and too little for ${rule.high}%, so the bill will stop. Change these prices before selling: ${stuck.slice(0, 3).map((i) => i.title).join(", ")}${stuck.length > 3 ? ` and ${number(stuck.length - 3)} more` : ""}.`}</Notice>}
      {good && <fieldset className="ig-part" data-field="basis"><legend>Where is this from?</legend><div className="ig-pills">{known && sameAnswer(answers, known) && pill("basis", "alike", `Same as your other ${name}`)}{Object.entries(BASES).map(([value, { label }]) => pill("basis", value, label))}</div>{help("basis")}
        {noting || answers.note ? <label className="cx-field"><span>Note</span><input value={answers.note} maxLength={200} autoFocus={noting && !answers.note} placeholder="A name, a date or a bill number" onChange={(event) => set({ note: event.target.value })} /></label> : <button type="button" className="ig-link" onClick={() => setNoting(true)}>Add a note</button>}</fieldset>}
      {good && <div className="ig-part ig-from" data-field="from">{dating ? <label className="cx-field"><span>For bills dated from</span><input type="date" value={answers.from} min={RATES_SINCE} max={view.today} onChange={(event) => set({ from: event.target.value })} /></label> : <p className="ig-say">For bills dated from {answers.from === view.today ? "today" : day(answers.from)}. <button type="button" className="ig-link" onClick={() => setDating(true)}>Change</button></p>}{help("from")}</div>}
    </fieldset></form>
  </Page>;
}

function Choose({ name, group, list, error, retry, choice, onChange, count, onBack }: { name: string; group: GstGroup; list: { items: GstItem[]; more: boolean } | null; error: string; retry: () => void; choice: Choice; onChange: (next: Choice) => void; count: number; onBack: () => void }) {
  const [query, setQuery] = useState(""), [shown, setShown] = useState(60), words = query.trim().toLowerCase(), found = (list?.items || []).filter((i) => !words || `${i.title} ${i.code}`.toLowerCase().includes(words));
  const isIn = (id: string) => choice.all !== choice.ids.has(id), every = found.length > 0 && found.every((i) => isIn(i.id));
  const put = (ids: string[], on: boolean) => { const next = new Set(choice.ids); for (const id of ids) if (on === choice.all) next.delete(id); else next.add(id); onChange({ all: choice.all, ids: next }); };
  return <Page title={name} context={`${number(count)} of ${items(group.items)}`} onBack={onBack} footer={<Button variant="primary" onClick={onBack}>{count ? `Use ${items(count)}` : "Done"}</Button>}>
    {error ? <><Notice tone="error" title="That did not work">{error}</Notice><Button onClick={retry}>Try again</Button></> : !list ? <p className="ig-say" role="status">Opening the items…</p> : <>
      {list.items.length > 12 && <SearchInput value={query} onChange={(value) => { setQuery(value); setShown(60); }} placeholder="Search name or code" />}
      <div className="ig-head"><span className="ig-say">{words ? `${items(found.length)} found` : items(group.items)}</span>
        {found.length > 1 && <button type="button" className="ig-link" onClick={() => words ? put(found.map((i) => i.id), !every) : onChange({ all: !every, ids: new Set() })}>{every ? "Choose none" : words ? `Choose these ${number(found.length)}` : `Choose all ${number(group.items)}`}</button>}</div>
      <div>{found.slice(0, shown).map((i) => <label className="ig-item" key={i.id}><input type="checkbox" checked={isIn(i.id)} onChange={(event) => put([i.id], event.target.checked)} /><span><strong>{i.title || "No name"}</strong><small>{[i.code, i.price !== null && rupees(i.price)].filter(Boolean).join(" · ")}</small></span></label>)}</div>
      {found.length > shown && <Button onClick={() => setShown(shown + 120)}>Show more</Button>}
      {list.more && <p className="ig-say">The first 2,000 are listed. {choice.all ? "The rest are included." : "Confirm these first, and the rest come next."}</p>}
    </>}
  </Page>;
}
