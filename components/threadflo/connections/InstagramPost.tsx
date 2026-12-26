"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CAPTION_MOST, captionProblem, KIND_NAME, kindsFor, PHOTOS_MOST, VIDEO_MOST, VIDEO_TYPES, type InstagramView, type PostKind } from "@/lib/instagram/model";
import { ASK_MOST, changeOf, changeSaid, styleLine, type Lasting } from "@/lib/instagram/style";
import { copyText, downloadFiles, fileSafe, handOff, shareSupport } from "@/lib/share/native";
import { Button, Sheet } from "../ui";
import { asText, count, Items, Long, Page, Pick, Preview, smaller, Wrong, type Chosen, type InstagramCalls, type Item } from "./instagram-parts";
import { Heading, Notice, RecordRow, Value } from "./parts";

const ABOUT: Record<PostKind, string> = { post: "Stays on your page", story: "Gone after 24 hours", reel: "Your video", slideshow: "A short video from your photos. No music" };
type Film = { file: File; url: string };
/**
 * Making a post: what goes in it, the words, and then either Threadflo posts it (a connected account) or the person shares it
 * from the phone (nothing connected). Figma page 90: IG3, and IG4 "Check and post".
 */
export function NewPost({ view, calls, onView, onBack, onPosted, onLost }: { view: InstagramView; calls: InstagramCalls; onView: (v: InstagramView) => void; onBack: () => void; onPosted: (v: InstagramView) => void; onLost: () => void }) {
  const [step, setStep] = useState<"choose" | "words" | "own" | "end">("choose"), [photos, setPhotos] = useState<Chosen[]>([]), [film, setFilm] = useState<Film | null>(null), [kind, setKind] = useState<PostKind | null>(null), [picking, setPicking] = useState(false);
  const [options, setOptions] = useState<string[]>([]), [picked, setPicked] = useState(""), [ask, setAsk] = useState(""), [words, setWords] = useState(""), [typed, setTyped] = useState(""), [lasting, setLasting] = useState<Lasting | null>(null), [busy, setBusy] = useState(""), [error, setError] = useState("");
  const sent = useRef<string | undefined>(undefined), urls = useRef<string[]>([]), n = useRef(0), seen = useRef<string[]>([]), work = useRef<{ key: string; post?: string; files: Promise<File[]> } | null>(null), left = useRef(false);
  const itself = view.state === "connected" && view.canPost, { write } = view.may;
  const show = (b: Blob) => { const u = URL.createObjectURL(b); urls.current.push(u); return u; };
  /** What was put together for sharing is deleted as soon as nobody needs it. If this fails, it goes a day later. */
  const drop = useCallback(() => { const old = work.current; work.current = null; if (old) void old.files.catch(() => {}).then(() => { if (old.post) return calls.change({ do: "cancel", id: old.post }); }).catch(() => {}); }, [calls]);
  useEffect(() => { left.current = false; const all = urls.current; return () => { left.current = true; drop(); all.forEach((u) => URL.revokeObjectURL(u)); }; }, [drop]);
  const kinds = kindsFor(photos.length, Boolean(film), view.canMakeVideo), chosen = kind && kinds.includes(kind) ? kind : kinds[0], items = [...new Map(photos.flatMap((p) => (p.item ? [[p.item.id, p.item] as const] : []))).values()] as Item[];
  const go = (to: typeof step) => { setError(""); setStep(to); window.scrollTo(0, 0); };
  const change = (next: Chosen[], video: Film | null = null) => { sent.current = undefined; drop(); setOptions([]); setPicked(""); seen.current = []; setPhotos(next); setFilm(video); };
  const add = async (more: { blob: Blob; item?: Item }[]) => { setError(""); setBusy("Preparing…"); try { const next = [...photos]; for (const m of more.slice(0, PHOTOS_MOST - photos.length)) { const small = await smaller(m.blob); next.push({ key: `p${++n.current}`, blob: small, url: show(small), item: m.item }); } change(next); if (more.length > PHOTOS_MOST - photos.length) setError(`A post takes up to ${PHOTOS_MOST} photos. The rest were left out.`); } catch (e) { setError((e as Error).message); } finally { setBusy(""); } };
  const choose = (file: File) => { if (!VIDEO_TYPES.includes(file.type)) return setError("Choose an MP4 or MOV video."); if (file.size > VIDEO_MOST) return setError("Choose a video under 100 MB."); setError(""); change([], { file, url: show(file) }); };

  /** For sharing from the phone: starts while the person is still choosing words, so there is less to wait for. */
  const prepare = useCallback(() => {
    if (!chosen) return; const key = `${chosen}:${film?.url ?? photos.map((p) => p.key).join()}`; if (work.current?.key === key) return work.current; drop();
    const mine: NonNullable<typeof work.current> = { key, files: Promise.resolve([]) }, name = fileSafe(photos[0]?.item?.title ?? "", "instagram");
    mine.files = (async () => {
      if (film) return [film.file];
      const put = async (p: Chosen) => { mine.post = await calls.photo(p.blob, mine.post); }; for (const p of photos) { if (left.current) return []; await put(p); }
      await calls.change({ do: "make", id: mine.post!, kind: chosen });
      for (let turn = 0; turn < 150 && !left.current; turn++) {
        await new Promise((r) => setTimeout(r, turn < 4 ? 1000 : 2500)); const made = await calls.made(mine.post!); if (made.step === "stopped") throw Error(made.note);
        if (made.step === "ready") return Promise.all(made.files.map(async (f, i) => new File([await calls.file(f.url)], `${name}${made.files.length > 1 ? `-${i + 1}` : ""}.${f.type === "video/mp4" ? "mp4" : "jpg"}`, { type: f.type })));
      }
      throw Error("This took too long. Try again.");
    })();
    mine.files.catch(() => {}); work.current = mine; return mine;
  }, [calls, chosen, drop, film, photos]);

  const suggest = async (wish = ask) => {
    setBusy("Writing…"); setError("");
    try {
      const photo = photos[0] ? await asText(photos[0].blob) : undefined, r = await calls.words({ do: "words", items: items.map((i) => i.id).slice(0, 5), ...(photo ? { photo } : {}), ...(wish.trim() ? { ask: wish.trim() } : {}), ...(seen.current.length ? { seen: seen.current.slice(-9) } : {}) });
      seen.current.push(...r.options); setOptions(r.options); setPicked(r.options[0] ?? "");
    } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };
  const next = () => { if (!itself) prepare(); if (chosen === "story") return go("end"); if (!write) { setTyped(words); return go("own"); } go("words"); if (!options.length) void suggest(); };
  const take = (text: string) => { setWords(text); go("end"); };
  /** Words the person changed. When the change could hold for every post, ask once; never assume. */
  const useTyped = () => { const text = typed.trim(), was = write && words ? changeOf(words, text) : null; if (was) { setError(""); setLasting(was); } else take(text); };
  const every = async () => { setBusy("Saving…"); try { onView((await calls.change({ do: "every", rule: lasting! })).view); setLasting(null); take(typed.trim()); } catch (e) { setError((e as Error).message); } finally { setBusy(""); } };

  async function post() {
    if (!chosen) return; setError("");
    try {
      if (!sent.current) {
        let id: string | undefined;
        if (film) { setBusy("Sending the video…"); const r = await calls.change({ do: "video", type: film.file.type, size: film.file.size }); await calls.video(r.upload!, film.file); await calls.change({ do: "ready", id: r.upload!.id }); id = r.upload!.id; }
        else for (const [i, p] of photos.entries()) { setBusy(`Sending photo ${i + 1} of ${photos.length}…`); id = await calls.photo(p.blob, id); }
        sent.current = id;
      }
    } catch (e) { setBusy(""); return setError((e as Error).message); }
    // From here it may already be on its way, so a lost answer goes back to the list, never to a second post.
    setBusy("Posting…");
    try { onPosted((await calls.change({ do: "post", id: sent.current!, kind: chosen, caption: chosen === "story" ? "" : words })).view); }
    catch (e) { setBusy(""); if (e instanceof TypeError) onLost(); else setError((e as Error).message); }
  }

  const what = [items.length === 1 ? items[0].title : items.length ? count(items.length, "item") : "", chosen && KIND_NAME[chosen]].filter(Boolean).join(" · "), name = view.account?.username ? `@${view.account.username}` : "Your shop";
  if (step === "words") return <Page title="Choose the words" context={what} onBack={() => go("choose")} footer={<><Button variant="primary" disabled={Boolean(busy) || !picked} onClick={() => take(picked)}>Use these words</Button><Button disabled={Boolean(busy)} onClick={() => { setWords(""); setTyped(""); go("own"); }}>Write my own</Button></>}>
    {photos[0] && <ul className="ig-photos ig-small">{photos.map((p, i) => <li key={p.key}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a photo still on this phone */}
      <img src={p.url} alt={`Photo ${i + 1}`} /></li>)}</ul>}
    <Wrong>{error}</Wrong>
    <fieldset className="ig-options"><legend className="ig-top"><span>Pick one</span>{options.length > 0 && <button type="button" disabled={Boolean(busy)} onClick={() => void suggest()}>Three more</button>}</legend>
      {busy && !options.length ? <p className="cx-status" role="status">Writing in your style…</p> : options.map((o) => <label key={o}><input type="radio" name="words" checked={picked === o} disabled={Boolean(busy)} onChange={() => setPicked(o)} /><span>{o}</span></label>)}
      {!busy && !options.length && <Button onClick={() => void suggest()}>Try again</Button>}</fieldset>
    <Long label="Or ask for something else" value={ask} most={ASK_MOST} rows={2} disabled={Boolean(busy)} placeholder={film ? "Say what is in the video" : "For example: write about the dupatta too"} onChange={setAsk} />
    {ask.trim() && <Button loading={Boolean(busy)} onClick={() => void suggest()}>Write again</Button>}
    <p className="cx-status">You can change any word before you share.</p>
  </Page>;

  const problem = captionProblem(typed);
  if (step === "own") return <Page title={words ? "Change the words" : "Your words"} context={what} onBack={() => go(words ? "end" : write ? "words" : "choose")} footer={<Button variant="primary" disabled={Boolean(problem)} onClick={useTyped}>{typed.trim() ? "Use these words" : "Go on without words"}</Button>}>
    <Long label="Words under it" value={typed} most={CAPTION_MOST + 200} rows={8} placeholder="Maroon silk saree with zari border. Write to us for the price." onChange={setTyped} note={<small className={problem ? "ig-bad" : ""}>{problem || `${typed.length.toLocaleString("en-IN")} of ${CAPTION_MOST.toLocaleString("en-IN")}`}</small>} />
    {lasting && <Sheet title="Do this every time?" onClose={() => { setLasting(null); take(typed.trim()); }} paused={Boolean(busy)} compact className="cx-sheet"><div className="cx-sheet-body ig">
      <Wrong>{error}</Wrong><p className="ig-words">{changeSaid(lasting)}</p><p>“Every time” adds it to Your style. You can remove it there.</p>
      <Button variant="primary" loading={Boolean(busy)} onClick={() => void every()}>Every time</Button><Button disabled={Boolean(busy)} onClick={() => { setLasting(null); take(typed.trim()); }}>Only this post</Button>
    </div></Sheet>}
  </Page>;

  const reword = () => { setTyped(words); go("own"); };
  if (step === "end" && !itself) return <Ready prepare={prepare} words={chosen === "story" ? "" : words} kind={chosen!} what={what} name={name} connected={view.state === "connected"} onBack={() => go(chosen === "story" ? "choose" : write && !words ? "own" : write ? "words" : "own")} onReword={chosen === "story" ? undefined : reword} onDone={onBack} onAgain={drop} />;
  if (step === "end") return <Page title="Check and post" context={[name, chosen && KIND_NAME[chosen]].filter(Boolean).join(" · ")} onBack={busy ? undefined : () => go(chosen === "story" ? "choose" : write ? "words" : "own")} footer={<><Button variant="primary" loading={Boolean(busy)} onClick={() => void post()}>Post to Instagram</Button>{busy ? <p className="cx-status" role="status">{busy}</p> : chosen !== "story" && <Button onClick={reword}>Change the words</Button>}</>}>
    <Wrong>{error}</Wrong>
    <Preview name={name} words={chosen === "story" ? "" : words}>{film ? <video src={film.url} controls playsInline /> : <div className="ig-strip">{photos.map((p, i) =>
      // eslint-disable-next-line @next/next/no-img-element -- a photo still on this phone
      <img key={p.key} src={p.url} alt={`Photo ${i + 1}`} />)}</div>}</Preview>
    {photos.length > 1 && <Value label="Photos" value={photos.length} />}{view.style.words && <Value label="Style" value={styleLine(view.style.understood) || "Yours"} />}
    <p className="cx-status">Everyone on Instagram can see this as soon as it is up.</p>
  </Page>;

  return <Page title="New post" context={view.account?.username ? name : undefined} onBack={busy ? undefined : onBack} footer={<><Button variant="primary" disabled={!chosen || Boolean(busy)} onClick={next}>{chosen === "story" ? "Next" : write ? "Choose the words" : "Write the words"}</Button>{busy && <p className="cx-status" role="status">{busy}</p>}</>}>
    <Wrong>{error}</Wrong>
    {photos.length > 0 && <ul className="ig-photos">{photos.map((p, i) => <li key={p.key}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a photo still on this phone */}
      <img src={p.url} alt={`Photo ${i + 1}`} /><button type="button" disabled={Boolean(busy)} aria-label={`Remove photo ${i + 1}`} onClick={() => change(photos.filter((x) => x !== p))}>×</button>{i > 0 && <button type="button" disabled={Boolean(busy)} className="ig-first" onClick={() => change([p, ...photos.filter((x) => x !== p)])}>Put first</button>}</li>)}</ul>}
    {items.length > 0 && <section>{items.map((i) => <RecordRow key={i.id} title={i.title} detail={i.detail || "From your items"} chevron={false} />)}</section>}
    {film && <div className="ig-video"><video src={film.url} controls playsInline /><Button disabled={Boolean(busy)} onClick={() => change([])}>Choose something else</Button></div>}
    {!film && <div className="ig-add">
      {photos.length < PHOTOS_MOST && <><Button disabled={Boolean(busy)} onClick={() => setPicking(true)}>{photos.length ? "Add from your items" : "Choose from your items"}</Button><Pick label={photos.length ? "Add photos from this phone" : "Photos from this phone"} accept="image/*" multiple disabled={Boolean(busy)} onPick={(f) => void add(f.map((blob) => ({ blob })))} /></>}
      {!photos.length && <Pick label="A video" accept="video/mp4,video/quicktime" disabled={Boolean(busy)} onPick={([f]) => choose(f)} />}
    </div>}
    {kinds.length > 0 && <fieldset className="ig-kinds"><legend>Make it a</legend>{kinds.map((k) => <label key={k}><input type="radio" name="kind" checked={chosen === k} disabled={Boolean(busy)} onChange={() => setKind(k)} /><span><strong>{KIND_NAME[k]}</strong><small>{ABOUT[k]}</small></span></label>)}</fieldset>}
    {photos.length === 1 && view.canMakeVideo && <p className="cx-status">Add one more photo to make a reel.</p>}
    {kinds.length > 0 && write && view.style.words && <Notice title="Made in your style">{styleLine(view.style.understood) || "As you described it."}</Notice>}
    {picking && <Items calls={calls} room={PHOTOS_MOST - photos.length} priced={view.style.understood?.price !== "hide"} onClose={() => setPicking(false)} onAdd={(b) => { setPicking(false); void add(b); }} />}
  </Page>;
}

/** Figma IG3 "Ready to share". The files are ready before the button works: a phone opens its share list only straight from a press. */
function Ready({ prepare, words, kind, what, name, connected, onBack, onReword, onDone, onAgain }: { prepare: () => { files: Promise<File[]> } | undefined; words: string; kind: PostKind; what: string; name: string; connected: boolean; onBack: () => void; onReword?: () => void; onDone: () => void; onAgain: () => void }) {
  const [files, setFiles] = useState<File[] | null>(null), [error, setError] = useState(""), [turn, setTurn] = useState(0), [note, setNote] = useState(""), [copied, setCopied] = useState(false), [done, setDone] = useState<"" | "shared" | "saved">(""), [links, setLinks] = useState<string[]>([]), begin = useRef(prepare); begin.current = prepare;
  useEffect(() => { let on = true, made: string[] = []; setError(""); setFiles(null); begin.current()?.files.then((f) => { if (!on) return; made = f.map((x) => URL.createObjectURL(x)); setLinks(made); setFiles(f); }, (e: Error) => { if (on) setError(e.message); }); return () => { on = false; made.forEach((u) => URL.revokeObjectURL(u)); }; }, [turn]);
  const can = Boolean(files?.length && shareSupport({ files, title: "Instagram" }).files), film = files?.[0]?.type.startsWith("video/"), place = KIND_NAME[kind];
  const copy = () => { if (words) void copyText(words).then(setCopied); };
  // Straight from the press: nothing may be waited for before the share list opens.
  const share = () => { if (!files) return; setNote(""); copy(); void handOff({ files, title: "Instagram" } as Parameters<typeof handOff>[0], { withText: false }).then((r) => { if (r.status === "shared") setDone("shared"); else if (r.status !== "cancelled") setNote(r.reason); }); };
  const save = () => { if (!files) return; copy(); downloadFiles(files); setDone("saved"); };
  return <Page title={done === "shared" ? "Handed to your phone" : done ? "Saved" : "Ready to share"} context={what} onBack={done ? () => setDone("") : onBack} footer={done ? <><Button variant="primary" onClick={onDone}>Done</Button><Button onClick={done === "shared" ? share : save}>{done === "shared" ? "Share again" : "Save again"}</Button></> : <>{(can || !files) && <Button variant="primary" loading={!files && !error} disabled={!files} onClick={share}>Share to Instagram</Button>}<Button variant={files && !can ? "primary" : "secondary"} disabled={!files} onClick={save}>{can || !files ? "Save to phone" : "Save"}</Button></>}>
    {error && <><Wrong>{error}</Wrong><Button onClick={() => { onAgain(); setTurn(turn + 1); }}>Try again</Button></>}
    {!files && !error && <p className="cx-status" role="status">{kind === "slideshow" ? "Making your reel. This can take a minute…" : "Making your post…"}</p>}
    {files && <Preview name={name} words={words}>{film ? <video src={links[0]} controls playsInline /> : <div className="ig-strip">{links.map((u, i) =>
      // eslint-disable-next-line @next/next/no-img-element -- made a moment ago, on this phone
      <img key={u} src={u} alt={`Photo ${i + 1}`} />)}</div>}</Preview>}
    {note && <p className="cx-status" role="status">{note}</p>}
    {words && !done && onReword && <Button onClick={onReword}>Change the words</Button>}
    {files && (words || done !== "shared") && <section className="ig-says"><Heading>{done === "shared" ? "If you still need the words" : "What happens next"}</Heading>
      {done !== "shared" && (can ? <p>{done ? `1. Open Instagram and choose ${film ? "the video" : "the photo"} you saved, as a ${place}.` : `1. Press Share. Your phone opens its list. Choose Instagram, then ${place}.`}</p> : <p>1. This browser cannot open Instagram. Save {files.length > 1 ? "the photos" : film ? "the video" : "the photo"}, then post from the Instagram app.</p>)}
      {words && <p>{done === "shared" ? "" : "2. "}{copied ? "Paste the words. Threadflo has copied them for you." : "Paste the words. Threadflo copies them when you press Share or Save."}</p>}
      {words && <Button onClick={copy}>{copied ? "Copied" : "Copy the words"}</Button>}</section>}
    <p className="cx-status">{connected ? "Threadflo is not allowed to post to this account, so you share it yourself. It cannot see whether it went up." : "While Instagram is off, Threadflo cannot see whether it went up."}</p>
  </Page>;
}
