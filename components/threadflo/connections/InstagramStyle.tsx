"use client";
import { useEffect, useRef, useState } from "react";
import type { InstagramView } from "@/lib/instagram/model";
import { dayInIndia, DAYS_WORDS_MOST, GROUNDS, LIKED_MOST, ruleShown, STARTS, understoodRows, untilWords, WORDS_MOST, type Days, type Example, type StyleChange } from "@/lib/instagram/style";
import { Button, Sheet } from "../ui";
import { asText, Long, Page, Pick, Preview, useSample, Wrong, type InstagramCalls } from "./instagram-parts";
import { ConnectField, Heading, Notice, RecordRow, Value } from "./parts";

/** "Your style": the owner says how the account should feel. Figma page 90, IG2: first time, "Is this you?", changing it, later. */
export function StyleScreens({ calls, view, onView, onBack }: { calls: InstagramCalls; view: InstagramView; onView: (v: InstagramView) => void; onBack: () => void }) {
  const { style } = view, [at, setAt] = useState<"say" | "example" | "kept">(style.words ? "kept" : "say"), [words, setWords] = useState(style.words), [liked, setLiked] = useState<{ blob: Blob; url: string }[]>([]), [shown, setShown] = useState<Example | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [change, setChange] = useState<string | null>(null), [days, setDays] = useState<Partial<Days> | null>(null), sample = useSample(calls), urls = useRef<string[]>([]);
  useEffect(() => { const all = urls.current; return () => all.forEach((u) => URL.revokeObjectURL(u)); }, []);
  const go = (to: typeof at) => { setError(""); setAt(to); window.scrollTo(0, 0); };
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(""); try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const show = (all: string) => run(async () => {
    const photo = sample ? await calls.file(sample.photo).then(asText).catch(() => undefined) : undefined;
    const example = await calls.example({ do: "example", words: all, ...(sample ? { item: sample.id } : {}), ...(photo ? { photo } : {}), ...(liked.length ? { liked: await Promise.all(liked.map((l) => asText(l.blob))) } : {}) });
    setWords(all); setShown(example); setChange(null); go("example");
  });
  const keep = (c: StyleChange, then?: () => void) => run(async () => { onView((await calls.change(c)).view); then?.(); });
  const like = (files: File[]) => setLiked((had) => [...had, ...files.slice(0, LIKED_MOST - had.length).map((blob) => { const url = URL.createObjectURL(blob); urls.current.push(url); return { blob, url }; })]);

  if (at === "example" && shown) return <Page title="Is this you?" onBack={() => go(style.words ? "kept" : "say")} footer={<><Button variant="primary" loading={busy && change === null} onClick={() => void keep({ do: "style", words, understood: shown.understood }, () => go("kept"))}>Yes, this is us</Button><Button disabled={busy} onClick={() => { setError(""); setChange(""); }}>Change something</Button></>}>
    {change === null && <Wrong>{error}</Wrong>}
    {/* eslint-disable-next-line @next/next/no-img-element -- the item's own private photo */}
    <Preview name="Your shop" words={shown.words}>{sample && <img src={sample.photo} alt={sample.name} style={{ background: GROUNDS[shown.understood.ground ?? "white"].colour }} />}</Preview>
    <section><Heading>What Threadflo understood</Heading>{understoodRows(shown.understood).map(([k, v]) => <Value key={k} label={k} value={v} />)}{!understoodRows(shown.understood).length && <p className="cx-status">Nothing clear yet. Press “Change something” and say a little more.</p>}</section>
    {change !== null && <Sheet title="What should change?" onClose={() => setChange(null)} paused={busy} compact className="cx-sheet"><div className="cx-sheet-body ig">
      <Wrong>{error}</Wrong><Long label="In your words" value={change} most={Math.max(0, WORDS_MOST - words.length - 1)} rows={3} disabled={busy} onChange={setChange} />
      <div className="ig-chips">{["Shorter", "Use English", shown.understood.price === "show" ? "Hide the price" : "Show the price"].map((s) => <button key={s} type="button" disabled={busy} onClick={() => setChange(change.trim() ? `${change.trim()} ${s}.` : `${s}.`)}>{s}</button>)}</div>
      <Button variant="primary" loading={busy} disabled={!change.trim()} onClick={() => void show(`${words}\n${change.trim()}`)}>Show me again</Button>
    </div></Sheet>}
  </Page>;

  if (at === "say") return <Page title="Your style" onBack={() => (style.words ? go("kept") : onBack())} footer={<Button variant="primary" loading={busy} disabled={!words.trim()} onClick={() => void show(words.trim())}>Show me an example</Button>}>
    <Wrong>{error}</Wrong>
    <div className="ig-ask"><h2>How should your Instagram feel?</h2><p>Say it the way you would tell a person at the shop. Any language.</p></div>
    <Long label="In your words" value={words} most={WORDS_MOST} rows={5} disabled={busy} onChange={setWords} />
    <p className="cx-status">Use the microphone on your keyboard to speak.</p>
    {!words.trim() && <section><Heading>Or start from one of these</Heading>{STARTS.map((s) => <RecordRow key={s.name} title={s.name} detail={s.detail} onClick={() => setWords(s.words)} />)}</section>}
    <section><Heading>Photos you like</Heading><div className="ig-liked">
      {/* eslint-disable-next-line @next/next/no-img-element -- a photo still on this phone */}
      {liked.map((l, i) => <button key={l.url} type="button" disabled={busy} aria-label={`Remove photo ${i + 1}`} onClick={() => setLiked(liked.filter((x) => x !== l))}><img src={l.url} alt={`Photo ${i + 1}`} /><span aria-hidden="true">×</span></button>)}
      {liked.length < LIKED_MOST && <Pick label="Add" accept="image/*" multiple disabled={busy} onPick={like} />}
    </div><p className="cx-status">Up to {LIKED_MOST}, for the feeling only. Threadflo looks at them once and does not keep them.</p></section>
  </Page>;

  const today = dayInIndia(Date.now());
  return <Page title="Your style" onBack={onBack} footer={<Button variant="primary" loading={busy && !days} onClick={() => void show(style.words)}>See an example</Button>}>
    {!days && <Wrong>{error}</Wrong>}
    <section className="ig-says"><div className="ig-top"><Heading>In your words</Heading><button type="button" onClick={() => { setWords(style.words); go("say"); }}>Edit</button></div><p className="ig-words">{style.words}</p></section>
    <section><div className="ig-top"><Heading>Only for some days</Heading><button type="button" onClick={() => { setError(""); setDays({ words: "", until: "" }); }}>Add</button></div>{style.days.map((d) => <RecordRow key={d.id} title={d.words} detail={untilWords(d.until)} value="Change" onClick={() => { setError(""); setDays(d); }} />)}{!style.days.length && <p className="cx-status">For example: show wedding pieces first, until 14 January.</p>}</section>
    {style.rules.length > 0 && <section><Heading>Learned from your changes</Heading>{style.rules.map((r) => { const [title, detail] = ruleShown(r); return <div className="ig-rule" key={r.id}><RecordRow title={title} detail={detail} chevron={false} /><button type="button" disabled={busy} aria-label={`Remove: ${title}`} onClick={() => void keep({ do: "forget", rule: r.id })}>Remove</button></div>; })}</section>}
    <Notice title="What it will not make up">It uses only what your item says and what you tell it. It never adds pure silk, handloom or a discount by itself.</Notice>
    {days && <Sheet title="Only for some days" onClose={() => setDays(null)} paused={busy} compact className="cx-sheet"><div className="cx-sheet-body ig">
      <Wrong>{error}</Wrong><Long label="What should be different" value={days.words ?? ""} most={DAYS_WORDS_MOST} rows={3} disabled={busy} onChange={(v) => setDays({ ...days, words: v })} />
      <ConnectField label="Last day"><input type="date" min={today} value={days.until ?? ""} disabled={busy} onChange={(e) => setDays({ ...days, until: e.target.value })} /></ConnectField>
      <Button variant="primary" loading={busy} disabled={!days.words?.trim() || !days.until} onClick={() => void keep({ do: "days", ...(days.id ? { id: days.id } : {}), words: days.words!.trim(), until: days.until! }, () => setDays(null))}>Save</Button>
      {days.id && <Button variant="danger" disabled={busy} onClick={() => void keep({ do: "undays", id: days.id! }, () => setDays(null))}>Remove</Button>}
    </div></Sheet>}
  </Page>;
}
