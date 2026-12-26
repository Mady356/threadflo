"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { CAPTION_MOST, captionProblem, KIND_NAME, kindsFor, leftWords, PHOTOS_MOST, STEP_WORDS, VIDEO_MOST, VIDEO_TYPES, type InstagramChange, type InstagramView, type Post, type PostKind, type Thread } from "@/lib/instagram/model";
import { renderSharePhoto, type ProductShareRow } from "@/lib/share/product-photos";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { MoreSurface } from "../MoreSurface";
import { Button, SearchInput, Sheet } from "../ui";
import { DisconnectSheet, Heading, Notice, RecordRow, Value, when } from "./parts";
import "./instagram.css";

type Upload = { id: string; bucket: string; path: string; token: string };
export type Item = { id: string; title: string; detail: string };
/** Everything the screens ask for. The sample page answers from memory instead. */
export type InstagramCalls = {
  view: () => Promise<InstagramView>; thread: (id: string) => Promise<Thread>; change: (c: InstagramChange) => Promise<{ view: InstagramView; post?: string; upload?: Upload }>;
  photo: (blob: Blob, post?: string) => Promise<string>; video: (to: Upload, file: File) => Promise<void>;
  items: (q: string) => Promise<Item[]>; itemPhotos: (ids: string[]) => Promise<ProductShareRow[]>;
};
const API = "/api/integrations/instagram", CONNECT = `${API}/connect`, INBOX = "https://www.instagram.com/direct/inbox/";
const ERRORS: Record<string, string> = {
  cancelled: "The sign-in was closed. Nothing was connected.",
  extra_permissions: "Meta granted more than Threadflo asks for, so nothing was connected. Tell us, so we can put it right.",
  missing_permissions: "Threadflo needs to be allowed to read messages. Connect again and allow it.",
  no_accounts: "No Instagram account was shared. It has to be a Business or Creator account. Connect again and choose it.",
  taken: "This Instagram account is already connected to another business in Threadflo.",
  not_configured: "Instagram is not set up in Threadflo yet.",
  oauth_state_invalid: "The sign-in took too long or was opened in another browser. Try again.",
  oauth_business_mismatch: "You changed business or user during the sign-in. Try again.",
};
async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init }), body = await r.json().catch(() => null);
  if (!r.ok || !body) throw Error(body?.error || "Something went wrong. Try again."); return body as T;
}
const send = <T,>(url: string, body: unknown) => json<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Instagram for a shop. Proposed screens, not yet approved: only businesses named in THREADFLO_INSTAGRAM see them. */
export function Instagram() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId ?? "", params = useSearchParams(), code = params.get("error");
  const calls = useMemo<InstagramCalls>(() => ({
    view: async () => (await json<{ view: InstagramView }>(API)).view, thread: async (id) => (await json<{ thread: Thread }>(`${API}?buyer=${id}`)).thread, change: (c) => send(API, c),
    photo: async (blob, post) => (await json<{ id: string }>(`${API}/photo${post ? `?post=${post}` : ""}`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob })).id,
    video: async (to, file) => { const { error } = await createSupabaseBrowserClient().storage.from(to.bucket).uploadToSignedUrl(to.path, to.token, file, { contentType: file.type }); if (error) throw Error("The video could not be sent. Check your connection and try again."); },
    items: async (q) => (await json<{ rows: { id: string; title: string; code?: string | null }[] }>(`/api/item-master?${new URLSearchParams({ entity, q, category: "", offset: "0", view: "inventory" })}`)).rows.map((r) => ({ id: r.id, title: r.title, detail: r.code || "" })),
    itemPhotos: async (ids) => (await send<{ products: ProductShareRow[] }>("/api/share/products", { ids })).products,
  }), [entity]);
  return <InstagramScreens calls={calls} problem={code ? ERRORS[code] ?? "Instagram could not be connected. Try again." : ""} />;
}
const Page = ({ title, context, onBack, footer, children }: { title: string; context?: string; onBack?: () => void; footer?: ReactNode; children: ReactNode }) => <MoreSurface title={title} context={context} back="/more/integrations" onBack={onBack} operationalHeader className="cx-screen ig" footer={footer}>{children}</MoreSurface>;
const Wrong = ({ children }: { children: string }) => (children ? <Notice tone="error" title="That did not work">{children}</Notice> : null);
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function InstagramScreens({ calls, problem = "" }: { calls: InstagramCalls; problem?: string }) {
  const [view, setView] = useState<InstagramView | null>(null), [error, setError] = useState(problem), [busy, setBusy] = useState(false), [page, setPage] = useState<"home" | "new" | "manage" | { buyer: string } | { post: Post }>("home"), [ending, setEnding] = useState(false);
  const load = useCallback(async () => { try { setView(await calls.view()); } catch (e) { setError((e as Error).message); } }, [calls]);
  useEffect(() => { void load(); }, [load]);
  // While something is going up, look again every few seconds.
  const posting = view?.posts.some((p) => p.step === "posting");
  useEffect(() => { if (!posting) return; const t = setInterval(() => void load(), 6000); return () => clearInterval(t); }, [posting, load]);
  const go = (next: typeof page) => { setError(""); setPage(next); window.scrollTo(0, 0); }, home = () => go("home");
  const run = async (c: InstagramChange, then?: () => void) => { setBusy(true); setError(""); try { setView((await calls.change(c)).view); then?.(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  if (!view) return <Page title="Instagram">{error ? <><Wrong>{error}</Wrong><Button onClick={() => { setError(""); void load(); }}>Try again</Button></> : <p className="cx-status" role="status">Opening…</p>}</Page>;
  const wrong = <Wrong>{error}</Wrong>, connect = (label: string) => <a className="tf-button tf-action-primary tf-primary" href={CONNECT}>{label}</a>;

  if (view.state === "unavailable") return <Page title="Instagram">{wrong}<Notice tone="attention" title="Not available yet">Instagram is not set up in Threadflo yet.</Notice></Page>;
  if (view.state === "not_connected") return <Page title="Instagram" footer={connect("Continue to Instagram")}>
    {wrong}<Notice title="Never miss a buyer on Instagram">See who is waiting for an answer and how long you have left. Post photos and reels of your items from here.</Notice>
    <section className="ig-says"><Heading>Before you connect</Heading><p>Your account has to be a Business or Creator account. You can change that in Instagram’s settings.</p><p>In Instagram, turn on “Allow access to messages”.</p></section>
    <section className="ig-says"><Heading>What Threadflo reads</Heading><p>Every direct message to this account, from the day you connect. Instagram does not let you leave some out, so use your shop’s account and not a personal one.</p><p>Owners and admins of this business can read them here. They are deleted after 30 days.</p></section>
    <section className="ig-says"><Heading>What it never does</Heading><p>It never writes to a buyer or posts by itself. You sign in on Meta’s page, and Threadflo never sees your password.</p></section>
  </Page>;
  if (view.state === "choose") return <Page title="Which account?">{wrong}<p className="cx-status">You shared more than one. Choose the shop’s account.</p><section>{view.choices.map((a) => <RecordRow key={a.id} title={`@${a.username}`} detail="Instagram account" onClick={() => !busy && void run({ do: "choose", account: a.id })} />)}</section></Page>;
  if (typeof page === "object" && "buyer" in page) return <Chat id={page.buyer} calls={calls} view={view} busy={busy} onBack={home} run={run} wrong={wrong} />;
  if (typeof page === "object") { const post = view.posts.find((p) => p.id === page.post.id); if (post) return <OnePost post={post} busy={busy} wrong={wrong} run={run} home={home} />; }
  if (page === "new") return <NewPost view={view} calls={calls} onBack={home} onPosted={(v) => { setView(v); home(); }} onLost={() => { home(); void load(); }} />;
  if (page === "manage") return <Page title="Manage" onBack={home}>
    {wrong}<Value label="Account" value={`@${view.account?.username}`} /><Value label="Messages" value={view.paused ? "Not reading" : view.listening ? "Reading" : "Not confirmed by Instagram"} /><Value label="Earlier chats read" value={when(view.historyAt)} />
    {!view.paused && <><p className="cx-status">Instagram gives the last 20 messages of up to 20 earlier chats.</p><Button loading={busy} onClick={() => void run({ do: "history" }, home)}>Read earlier chats</Button></>}
    <Button disabled={busy} onClick={() => void run({ do: view.paused ? "resume" : "pause" })}>{view.paused ? "Start reading again" : "Stop reading messages"}</Button>
    <Button variant="danger" disabled={busy} onClick={() => setEnding(true)}>Disconnect</Button>
    {ending && <DisconnectSheet name="Instagram" busy={busy} onClose={() => setEnding(false)} onConfirm={() => void run({ do: "disconnect" }, () => { setEnding(false); home(); }).finally(() => setEnding(false))}>Threadflo deletes the messages it kept and gives up its access. What is already on your Instagram stays there.</DisconnectSheet>}
  </Page>;

  const open = view.waiting.filter((x) => x.left > 0), late = view.waiting.filter((x) => x.left <= 0), row = (x: (typeof open)[number]) => <RecordRow key={x.id} title={x.name} detail={[x.last, x.about].filter(Boolean).join(" · ")} value={x.left > 0 ? leftWords(x.left) : ""} onClick={() => go({ buyer: x.id })} />;
  const expired = view.state === "expired";
  return <Page title="Instagram" context={`@${view.account?.username}`} footer={expired ? connect("Connect Instagram again") : view.canPost ? <Button variant="primary" onClick={() => go("new")}>New post</Button> : undefined}>
    {wrong}
    {expired ? <Notice tone="error" title="Instagram ended the sign-in">New messages are not arriving here. Connect again to carry on.</Notice>
      : view.paused ? <Notice tone="attention" title="Not reading messages">You stopped this. Buyers can still write to you in Instagram.</Notice>
      : !view.listening ? <><Notice tone="error" title="Messages are not arriving">{view.trouble || "Instagram has not confirmed that it will send messages."} In Instagram, check that “Allow access to messages” is on.</Notice><Button loading={busy} onClick={() => void run({ do: "resume" })}>Try again</Button></> : null}
    <section aria-label="To answer"><Heading>To answer</Heading>{open.length ? open.map(row) : <p className="cx-status">Nobody is waiting.</p>}</section>
    {late.length > 0 && <section aria-label="Waiting more than a day"><Heading>Waiting more than a day</Heading>{late.map(row)}</section>}
    {view.posts.length > 0 && <section aria-label="Posts"><Heading>Posts</Heading>{view.posts.map((p) => <RecordRow key={p.id} title={p.caption.split("\n")[0].slice(0, 80) || (p.kind ? KIND_NAME[p.kind] : "Post")} detail={[p.kind && KIND_NAME[p.kind], when(p.at)].filter(Boolean).join(" · ")} value={STEP_WORDS[p.step]} onClick={() => go({ post: p })} />)}</section>}
    <section><Heading>Settings</Heading><RecordRow title="Manage" detail="Reading, earlier chats, disconnect" onClick={() => go("manage")} /></section>
  </Page>;
}
type Run = (c: InstagramChange, then?: () => void) => Promise<void>;

function Chat({ id, calls, view, busy, onBack, run, wrong }: { id: string; calls: InstagramCalls; view: InstagramView; busy: boolean; onBack: () => void; run: Run; wrong: ReactNode }) {
  const [thread, setThread] = useState<Thread | null>(null), [failed, setFailed] = useState(""), [text, setText] = useState("");
  const load = useCallback(() => calls.thread(id).then(setThread, (e: Error) => setFailed(e.message)), [calls, id]);
  useEffect(() => { void load(); }, [load]);
  const waiting = view.waiting.some((x) => x.id === id), reply = view.canReply && thread && thread.left > 0;
  return <Page title={thread?.name ?? "Chat"} context={thread && waiting ? leftWords(thread.left) : undefined} onBack={onBack} footer={<><a className={`tf-button ${reply ? "" : "tf-action-primary tf-primary"}`} href={INBOX} target="_blank" rel="noreferrer">Answer in Instagram</a>{waiting && <Button disabled={busy} onClick={() => void run({ do: "done", buyer: id }, onBack)}>No answer needed</Button>}</>}>
    {wrong}{failed ? <Notice tone="error" title="This chat did not open">{failed}</Notice> : !thread ? <p className="cx-status" role="status">Opening…</p> : <>
      <ol className="ig-chat">{thread.lines.map((l) => <li key={l.id} className={l.own ? "ig-own" : ""}>{l.about && <small>{l.about}</small>}<p>{l.text}</p><time>{l.own ? "You · " : ""}{when(l.at)}</time></li>)}</ol>
      <p className="cx-status">Photos and voice messages open in Instagram.</p>
      {reply && <form className="ig-reply" onSubmit={(e) => { e.preventDefault(); void run({ do: "reply", buyer: id, text }, () => { setText(""); void load(); }); }}><label><span>Your answer</span><textarea rows={3} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} /></label><Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>Send on Instagram</Button></form>}
    </>}
  </Page>;
}

function OnePost({ post, busy, wrong, run, home }: { post: Post; busy: boolean; wrong: ReactNode; run: Run; home: () => void }) {
  const again = post.step === "failed" || post.step === "held", unsure = post.step === "unsure";
  return <Page title={post.kind ? KIND_NAME[post.kind] : "Post"} context={STEP_WORDS[post.step]} onBack={home} footer={again ? <Button variant="primary" loading={busy} onClick={() => void run({ do: "post", id: post.id, kind: post.kind!, caption: post.caption }, home)}>Post now</Button> : unsure ? <Button variant="primary" loading={busy} onClick={() => void run({ do: "check", id: post.id })}>Ask Instagram again</Button> : post.link ? <a className="tf-button tf-action-primary tf-primary" href={post.link} target="_blank" rel="noreferrer">See it on Instagram</a> : undefined}>
    {wrong}{post.note && <Notice tone="attention" title={unsure ? "Not sure this went up" : "Not posted"}>{post.note}</Notice>}
    {post.step === "posting" && <Notice title="Posting">This can take a few minutes. You can leave this page.</Notice>}
    {post.caption && <p className="ig-words">{post.caption}</p>}<Value label="When" value={when(post.at)} />
    {post.step !== "posting" && <Button disabled={busy} onClick={() => void run({ do: "cancel", id: post.id }, home)}>Remove from this list</Button>}
    {post.step === "posted" && <p className="cx-status">This does not take it off Instagram.</p>}
  </Page>;
}

type Chosen = { key: string; blob: Blob; url: string };
/** Smaller, upright and a JPEG, so a photo from any phone goes through quickly. */
async function smaller(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => { throw Error("This photo cannot be opened. Choose a JPEG or PNG."); });
  try {
    const scale = Math.min(1, 2160 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.75, 0.55]) { const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality)); if (out && out.size < 4_000_000) return out; }
    throw Error("This photo is too large. Choose a smaller one.");
  } finally { bitmap.close(); }
}
const ABOUT: Record<PostKind, string> = { post: "Stays on your page", story: "Gone after 24 hours", reel: "Your video", slideshow: "A short video: each photo moves slowly, then fades into the next. No music" };

function NewPost({ view, calls, onBack, onPosted, onLost }: { view: InstagramView; calls: InstagramCalls; onBack: () => void; onPosted: (v: InstagramView) => void; onLost: () => void }) {
  const [photos, setPhotos] = useState<Chosen[]>([]), [video, setVideo] = useState<{ file: File; url: string } | null>(null), [kind, setKind] = useState<PostKind | null>(null), [caption, setCaption] = useState(""), [busy, setBusy] = useState(""), [error, setError] = useState(""), [picking, setPicking] = useState(false);
  const sent = useRef<string | undefined>(undefined), urls = useRef<string[]>([]), n = useRef(0);
  useEffect(() => { const all = urls.current; return () => all.forEach((u) => URL.revokeObjectURL(u)); }, []);
  const show = (b: Blob) => { const u = URL.createObjectURL(b); urls.current.push(u); return u; };
  const kinds = kindsFor(photos.length, Boolean(video), view.canMakeVideo), chosen = kind && kinds.includes(kind) ? kind : kinds[0], problem = chosen === "story" ? "" : captionProblem(caption);
  const change = (next: Chosen[], film: typeof video = null) => { sent.current = undefined; setPhotos(next); setVideo(film); };
  const add = async (blobs: Blob[]) => { setError(""); setBusy("Preparing…"); try { const next = [...photos]; for (const b of blobs.slice(0, PHOTOS_MOST - photos.length)) { const small = await smaller(b); next.push({ key: `p${++n.current}`, blob: small, url: show(small) }); } change(next); if (blobs.length > PHOTOS_MOST - photos.length) setError(`A post takes up to ${PHOTOS_MOST} photos. The rest were left out.`); } catch (e) { setError((e as Error).message); } finally { setBusy(""); } };
  const film = (file: File) => { if (!VIDEO_TYPES.includes(file.type)) return setError("Choose an MP4 or MOV video."); if (file.size > VIDEO_MOST) return setError("Choose a video under 100 MB."); setError(""); change([], { file, url: show(file) }); };
  async function post() {
    if (!chosen) return; setError("");
    try {
      if (!sent.current) {
        let id: string | undefined;
        if (video) { setBusy("Sending the video…"); const r = await calls.change({ do: "video", type: video.file.type, size: video.file.size }); await calls.video(r.upload!, video.file); await calls.change({ do: "ready", id: r.upload!.id }); id = r.upload!.id; }
        else for (const [i, p] of photos.entries()) { setBusy(`Sending photo ${i + 1} of ${photos.length}…`); id = await calls.photo(p.blob, id); }
        sent.current = id;
      }
    } catch (e) { setBusy(""); return setError((e as Error).message); }
    // From here it may already be on its way, so a lost answer goes back to the list, never to a second post.
    setBusy("Posting…");
    try { onPosted((await calls.change({ do: "post", id: sent.current!, kind: chosen, caption: chosen === "story" ? "" : caption })).view); }
    catch (e) { setBusy(""); if (e instanceof TypeError) onLost(); else setError((e as Error).message); }
  }
  return <Page title="New post" context={`@${view.account?.username}`} onBack={busy ? undefined : onBack} footer={<><Button variant="primary" loading={Boolean(busy)} disabled={!chosen || Boolean(problem)} onClick={() => void post()}>Post to Instagram</Button>{busy && <p className="cx-status" role="status">{busy}</p>}</>}>
    <Wrong>{error}</Wrong>
    {photos.length > 0 && <ul className="ig-photos">{photos.map((p, i) => <li key={p.key}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a photo still on this phone */}
      <img src={p.url} alt={`Photo ${i + 1}`} /><button type="button" disabled={Boolean(busy)} aria-label={`Remove photo ${i + 1}`} onClick={() => change(photos.filter((x) => x !== p))}>×</button>{i > 0 && <button type="button" disabled={Boolean(busy)} className="ig-first" onClick={() => change([p, ...photos.filter((x) => x !== p)])}>Put first</button>}</li>)}</ul>}
    {video && <div className="ig-video"><video src={video.url} controls playsInline /><Button disabled={Boolean(busy)} onClick={() => change([])}>Choose something else</Button></div>}
    {!video && <div className="ig-add">
      {photos.length < PHOTOS_MOST && <><Button disabled={Boolean(busy)} onClick={() => setPicking(true)}>{photos.length ? "Add from your items" : "Choose from your items"}</Button><Pick label={photos.length ? "Add photos from this phone" : "Photos from this phone"} accept="image/*" multiple disabled={Boolean(busy)} onPick={(f) => void add(f)} /></>}
      {!photos.length && <Pick label="A video" accept="video/mp4,video/quicktime" disabled={Boolean(busy)} onPick={([f]) => film(f)} />}
    </div>}
    {kinds.length > 0 && <fieldset className="ig-kinds"><legend>Post it as</legend>{kinds.map((k) => <label key={k}><input type="radio" name="kind" checked={chosen === k} disabled={Boolean(busy)} onChange={() => setKind(k)} /><span><strong>{KIND_NAME[k]}</strong><small>{ABOUT[k]}</small></span></label>)}</fieldset>}
    {chosen && chosen !== "story" && <label className="ig-caption"><span>Words under it</span><textarea rows={5} value={caption} disabled={Boolean(busy)} onChange={(e) => setCaption(e.target.value)} placeholder="Maroon silk saree with zari border. Write to us for the price." /><small className={problem ? "ig-bad" : ""}>{problem || `${caption.length.toLocaleString("en-IN")} of ${CAPTION_MOST.toLocaleString("en-IN")}`}</small></label>}
    {chosen && <p className="cx-status">Everyone on Instagram can see this as soon as it is up.</p>}
    {picking && <Items calls={calls} room={PHOTOS_MOST - photos.length} onClose={() => setPicking(false)} onAdd={(b) => { setPicking(false); void add(b); }} />}
  </Page>;
}
const Pick = ({ label, onPick, ...input }: { label: string; accept: string; multiple?: boolean; disabled?: boolean; onPick: (files: File[]) => void }) => <label className="tf-button ig-pick" aria-disabled={input.disabled}>{label}<input type="file" {...input} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) onPick(files); }} /></label>;

function Items({ calls, room, onAdd, onClose }: { calls: InstagramCalls; room: number; onAdd: (blobs: Blob[]) => void; onClose: () => void }) {
  const [q, setQ] = useState(""), [rows, setRows] = useState<Item[] | null>(null), [picked, setPicked] = useState<string[]>([]), [name, setName] = useState(true), [price, setPrice] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { let on = true; const t = setTimeout(() => calls.items(q.trim()).then((r) => { if (on) { setRows(r); setError(""); } }, (e: Error) => { if (on) setError(e.message); }), q ? 250 : 0); return () => { on = false; clearTimeout(t); }; }, [calls, q]);
  const add = async () => {
    setBusy(true); setError("");
    try {
      const items = await calls.itemPhotos(picked), out: Blob[] = [], none: string[] = [], unpriced: string[] = [];
      for (const id of picked) {
        const item = items.find((i) => i.id === id), photo = item?.photos[0]; if (!item || !photo) { none.push(item?.name ?? "One item"); continue; }
        if (price && item.retail === null) { unpriced.push(item.name); continue; }
        const r = await fetch(photo.display, { cache: "no-store" }); if (!r.ok) throw Error(`The photo of ${item.name} could not be opened. Try again.`);
        const blob = await r.blob(), labels = [name ? item.name : "", price ? `₹${item.retail!.toLocaleString("en-IN")}` : ""].filter(Boolean); out.push(labels.length ? await renderSharePhoto(blob, labels) : blob);
      }
      if (none.length) throw Error(`No photo yet: ${none.join(", ")}. Leave it out or add a photo in Items.`);
      if (unpriced.length) throw Error(`No price yet: ${unpriced.join(", ")}. Leave it out, or do not write the price.`);
      onAdd(out);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return <Sheet title="Choose items" onClose={onClose} paused={busy} className="cx-sheet"><div className="cx-sheet-body ig-items">
    <SearchInput value={q} onChange={setQ} placeholder="Search items" /><Wrong>{error}</Wrong>
    <div className="ig-list">{!rows ? <p className="cx-status" role="status">Opening your items…</p> : !rows.length ? <p className="cx-status">No item found.</p> : rows.map((r) => { const on = picked.includes(r.id); return <label key={r.id}><input type="checkbox" checked={on} disabled={busy || (!on && picked.length >= room)} onChange={() => setPicked(on ? picked.filter((x) => x !== r.id) : [...picked, r.id])} /><span><strong>{r.title || "No name"}</strong>{r.detail && <small>{r.detail}</small>}</span></label>; })}</div>
    <div className="ig-write"><span>Write on each photo</span><label><input type="checkbox" checked={name} onChange={(e) => setName(e.target.checked)} />Name</label><label><input type="checkbox" checked={price} onChange={(e) => setPrice(e.target.checked)} />Price</label></div>
    <Button variant="primary" loading={busy} disabled={!picked.length} onClick={() => void add()}>{picked.length ? `Use ${count(picked.length, "item")}` : "Choose items"}</Button>
  </div></Sheet>;
}
