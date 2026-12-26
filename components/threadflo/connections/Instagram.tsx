"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { KIND_NAME, leftWords, STEP_WORDS, type InstagramChange, type InstagramView, type Made, type Post, type Thread } from "@/lib/instagram/model";
import { GROUNDS, styleLine } from "@/lib/instagram/style";
import type { ProductShareRow } from "@/lib/share/product-photos";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Button } from "../ui";
import { Page, useSample, Wrong, type InstagramCalls } from "./instagram-parts";
import { NewPost } from "./InstagramPost";
import { StyleScreens } from "./InstagramStyle";
import { DisconnectSheet, Heading, Notice, RecordRow, Value, when } from "./parts";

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

/**
 * Instagram for a shop. Figma page 90, "Instagram · proposed", approved by Maadhavan on 26 December 2026. With nothing connected
 * a shop sets its style, makes posts and shares them from the phone (THREADFLO_INSTAGRAM_MAKE); connecting is THREADFLO_INSTAGRAM.
 */
export function Instagram() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId ?? "", params = useSearchParams(), code = params.get("error");
  const calls = useMemo<InstagramCalls>(() => ({
    view: async () => (await json<{ view: InstagramView }>(API)).view, thread: async (id) => (await json<{ thread: Thread }>(`${API}?buyer=${id}`)).thread, change: (c) => send(API, c),
    photo: async (blob, post) => (await json<{ id: string }>(`${API}/photo${post ? `?post=${post}` : ""}`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob })).id,
    video: async (to, file) => { const { error } = await createSupabaseBrowserClient().storage.from(to.bucket).uploadToSignedUrl(to.path, to.token, file, { contentType: file.type }); if (error) throw Error("The video could not be sent. Check your connection and try again."); },
    words: (c) => send(`${API}/words`, c), example: (c) => send(`${API}/words`, c), made: async (post) => (await json<{ made: Made }>(`${API}?made=${post}`)).made,
    file: async (url) => { const r = await fetch(url, { cache: "no-store" }); if (!r.ok) throw Error("This could not be opened. Try again."); return r.blob(); },
    items: async (q) => (await json<{ rows: { id: string; title: string; code?: string | null }[] }>(`/api/item-master?${new URLSearchParams({ entity, q, category: "", offset: "0", view: "inventory" })}`)).rows.map((r) => ({ id: r.id, title: r.title, detail: r.code || "" })),
    itemPhotos: async (ids) => (await send<{ products: ProductShareRow[] }>("/api/share/products", { ids })).products,
  }), [entity]);
  return <InstagramScreens calls={calls} problem={code ? ERRORS[code] ?? "Instagram could not be connected. Try again." : ""} />;
}
export function InstagramScreens({ calls, problem = "" }: { calls: InstagramCalls; problem?: string }) {
  const [view, setView] = useState<InstagramView | null>(null), [error, setError] = useState(problem), [busy, setBusy] = useState(false), [page, setPage] = useState<"home" | "new" | "manage" | "style" | "before" | { buyer: string } | { post: Post }>("home"), [ending, setEnding] = useState(false);
  const load = useCallback(async () => { try { setView(await calls.view()); } catch (e) { setError((e as Error).message); } }, [calls]);
  useEffect(() => { void load(); }, [load]);
  // While something is going up, look again every few seconds.
  const posting = view?.posts.some((p) => p.step === "posting");
  useEffect(() => { if (!posting) return; const t = setInterval(() => void load(), 6000); return () => clearInterval(t); }, [posting, load]);
  const go = (next: typeof page) => { setError(""); setPage(next); window.scrollTo(0, 0); }, home = () => go("home");
  const run = async (c: InstagramChange, then?: () => void) => { setBusy(true); setError(""); try { setView((await calls.change(c)).view); then?.(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  if (!view) return <Page title="Instagram">{error ? <><Wrong>{error}</Wrong><Button onClick={() => { setError(""); void load(); }}>Try again</Button></> : <p className="cx-status" role="status">Opening…</p>}</Page>;
  const wrong = <Wrong>{error}</Wrong>, connect = (label: string) => <a className="tf-button tf-action-primary tf-primary" href={CONNECT}>{label}</a>;
  const style = view.may.write ? <RecordRow title="Your style" detail={view.style.words ? styleLine(view.style.understood) || "As you described it" : "Say how your account should feel"} value={view.style.words ? "" : "Start"} onClick={() => go("style")} /> : null;

  if (page === "style") return <StyleScreens calls={calls} view={view} onView={setView} onBack={home} />;
  if (page === "new") return <NewPost view={view} calls={calls} onView={setView} onBack={home} onPosted={(v) => { setView(v); home(); }} onLost={() => { home(); void load(); }} />;
  if (view.state === "unavailable" || view.state === "not_connected") {
    if (page === "before" && view.may.connect) return <Page title="Before you connect" onBack={home} footer={connect("Continue to Instagram")}>
      <section className="ig-says"><Heading>Your account</Heading><p>It has to be a Business or Creator account. You can change that in Instagram’s settings. Then turn on “Allow access to messages”.</p></section>
      <section className="ig-says"><Heading>What Threadflo reads</Heading><p>Every direct message to this account from the day you connect. Instagram does not let you leave some out, so use the shop’s account and not a personal one.</p><p>Owners and admins can read them here. They are deleted after 30 days.</p></section>
      <section className="ig-says"><Heading>What it never does</Heading><p>It never writes to a buyer, and it never posts by itself. You sign in on Meta’s page, so Threadflo never sees your password.</p></section>
    </Page>;
    return <Page title="Instagram" footer={view.may.connect ? <Button variant="primary" onClick={() => go("before")}>Connect Instagram</Button> : <Button variant="primary" onClick={() => go("new")}>Make a post or a reel</Button>}>
      {wrong}<OwnExample calls={calls} view={view} />
      <section><Heading>You can use these now</Heading>{style}<RecordRow title="Make a post or a reel" detail="From your items. You share it yourself" onClick={() => go("new")} /></section>
      {view.may.connect ? <section><Heading>When you connect</Heading><RecordRow title="See who is waiting" detail="Buyers’ messages, and the time left to answer" chevron={false} /><RecordRow title="Post in one press" detail="Straight from here, nothing to save or share" chevron={false} /></section>
        : <Notice title="Connecting is not open yet">Instagram has to approve Threadflo first. Everything above already works.</Notice>}
    </Page>;
  }
  if (view.state === "choose") return <Page title="Which account?">{wrong}<p className="cx-status">You shared more than one. Choose the shop’s account.</p><section>{view.choices.map((a) => <RecordRow key={a.id} title={`@${a.username}`} detail="Instagram account" onClick={() => !busy && void run({ do: "choose", account: a.id })} />)}</section></Page>;
  if (typeof page === "object" && "buyer" in page) return <Chat id={page.buyer} calls={calls} view={view} busy={busy} onBack={home} run={run} wrong={wrong} />;
  if (typeof page === "object") { const post = view.posts.find((p) => p.id === page.post.id); if (post) return <OnePost post={post} busy={busy} wrong={wrong} run={run} home={home} />; }
  if (page === "manage") return <Page title="Manage" onBack={home}>
    {wrong}<Value label="Account" value={`@${view.account?.username}`} /><Value label="Messages" value={view.paused ? "Not reading" : view.listening ? "Reading" : "Not confirmed by Instagram"} /><Value label="Earlier chats read" value={when(view.historyAt)} />
    {!view.paused && <><p className="cx-status">Instagram gives the last 20 messages of up to 20 earlier chats.</p><Button loading={busy} onClick={() => void run({ do: "history" }, home)}>Read earlier chats</Button></>}
    <Button disabled={busy} onClick={() => void run({ do: view.paused ? "resume" : "pause" })}>{view.paused ? "Start reading again" : "Stop reading messages"}</Button>
    <Button variant="danger" disabled={busy} onClick={() => setEnding(true)}>Disconnect</Button>
    {ending && <DisconnectSheet name="Instagram" busy={busy} onClose={() => setEnding(false)} onConfirm={() => void run({ do: "disconnect" }, () => { setEnding(false); home(); }).finally(() => setEnding(false))}>Threadflo deletes the messages it kept and gives up its access. What is already on your Instagram stays there. Your style stays too, and you can go on making posts to share yourself.</DisconnectSheet>}
  </Page>;

  const open = view.waiting.filter((x) => x.left > 0), late = view.waiting.filter((x) => x.left <= 0), row = (x: (typeof open)[number]) => <RecordRow key={x.id} title={x.name} detail={[x.last, x.about].filter(Boolean).join(" · ")} value={x.left > 0 ? leftWords(x.left) : ""} onClick={() => go({ buyer: x.id })} />;
  const expired = view.state === "expired";
  return <Page title="Instagram" context={`@${view.account?.username}`} footer={expired ? connect("Connect Instagram again") : <Button variant="primary" onClick={() => go("new")}>New post</Button>}>
    {wrong}
    {expired ? <Notice tone="error" title="Instagram ended the sign-in">New messages are not arriving here. Connect again to carry on.</Notice>
      : view.paused ? <Notice tone="attention" title="Not reading messages">You stopped this. Buyers can still write to you in Instagram.</Notice>
      : !view.listening ? <><Notice tone="error" title="Messages are not arriving">{view.trouble || "Instagram has not confirmed that it will send messages."} In Instagram, check that “Allow access to messages” is on.</Notice><Button loading={busy} onClick={() => void run({ do: "resume" })}>Try again</Button></> : null}
    <section aria-label="To answer"><Heading>To answer</Heading>{open.length ? open.map(row) : <p className="cx-status">Nobody is waiting.</p>}</section>
    {late.length > 0 && <section aria-label="Waiting more than a day"><Heading>Waiting more than a day</Heading>{late.map(row)}</section>}
    {view.posts.length > 0 && <section aria-label="Posts"><Heading>Posts</Heading>{view.posts.map((p) => <RecordRow key={p.id} title={p.caption.split("\n")[0].slice(0, 80) || (p.kind ? KIND_NAME[p.kind] : "Post")} detail={[p.kind && KIND_NAME[p.kind], when(p.at)].filter(Boolean).join(" · ")} value={STEP_WORDS[p.step]} onClick={() => go({ post: p })} />)}</section>}
    <section><Heading>Settings</Heading>{style}<RecordRow title="Manage" detail="Reading, earlier chats, disconnect" onClick={() => go("manage")} /></section>
  </Page>;
}
/** What the shop has today beside what it could post: its own item, or nothing when no item has a photo yet. */
function OwnExample({ calls, view }: { calls: InstagramCalls; view: InstagramView }) {
  const item = useSample(calls), { understood, words } = view.style; if (!item) return null;
  // eslint-disable-next-line @next/next/no-img-element -- the item's own private photo
  const photo = <img src={item.photo} alt="" style={{ background: GROUNDS[understood?.ground ?? "white"].colour }} />;
  return <div className="ig-pair"><figure><div>{photo}</div><figcaption><strong>Photo of your item</strong><small>What you have today</small></figcaption></figure>
    <figure><div>{photo}<span><strong>{item.name}</strong>{item.price !== null && understood?.price !== "hide" && <small>₹{item.price.toLocaleString("en-IN")}</small>}</span></div><figcaption><strong>Your post</strong><small>{words ? "Example, in your style" : "Example"}</small></figcaption></figure></div>;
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
