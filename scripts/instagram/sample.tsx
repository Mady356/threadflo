"use client";
/** The Instagram screens on made-up data, kept in memory. Nothing is read, sent or posted. */
import { createRoot } from "react-dom/client";
import type { InstagramChange, InstagramView, Post, Thread, Waiting } from "@/lib/instagram/model";
import { InstagramScreens, type InstagramCalls } from "@/components/threadflo/connections/Instagram";

declare const PHOTOS: Record<string, string>;
const now = Date.now(), H = 3_600_000, ago = (h: number) => new Date(now - h * H).toISOString();
const wait = (id: string, name: string, last: string, hours: number, about = ""): Waiting => ({ id, name, last, kind: "text", about, at: ago(hours), left: (24 - hours) * H });
let view: InstagramView = { state: "not_connected", account: null, choices: [], paused: false, listening: true, trouble: "", canPost: true, canReply: false, canMakeVideo: true, historyAt: null, waiting: [], posts: [] };
const connected: InstagramView = { ...view, state: "connected", account: { username: "madeup.sarees", since: ago(400) },
  waiting: [wait("1", "@anita.m", "Is this one still there? I need it by Sunday", 21.4, "About your story"), wait("2", "@ritu.creates", "Price of the maroon lehenga?", 6, "About a post"), wait("3", "@farah_k", "Sent a voice message", 1.2), wait("4", "@neha.s", "Do you ship to Surat?", 40)],
  posts: [{ id: "p1", kind: "post", caption: "Ivory kurta, all sizes in the shop", photos: 1, video: false, step: "posted", note: "", link: null, at: ago(20) }, { id: "p2", kind: "reel", caption: "How we fold a bandhani set", photos: 0, video: true, step: "unsure", note: "Instagram did not say whether this went up. Look at your Instagram before posting it again.", link: null, at: ago(44) }] };
const threads: Record<string, Thread["lines"]> = { "1": [{ id: "a", own: false, kind: "text", text: "Hi, how much is the blue dupatta?", about: "", at: ago(30) }, { id: "b", own: true, kind: "text", text: "₹1,250. Pure cotton.", about: "", at: ago(29) }, { id: "c", own: false, kind: "story_reply", text: "Is this one still there? I need it by Sunday", about: "About your story", at: ago(21.4) }] };
const names = Object.keys(PHOTOS), prices = [18500, 3200, 1250, 4800, null], pause = (ms = 350) => new Promise((r) => setTimeout(r, ms)); let n = 0;
const change = (c: InstagramChange) => {
  if (c.do === "done") view = { ...view, waiting: view.waiting.filter((x) => x.id !== c.buyer) };
  if (c.do === "cancel") view = { ...view, posts: view.posts.filter((p) => p.id !== c.id) };
  if (c.do === "check") view = { ...view, posts: view.posts.map((p) => (p.id === c.id ? { ...p, step: "posted", note: "" } : p)) };
  if (c.do === "post") { const post: Post = { id: c.id, kind: c.kind, caption: c.caption, photos: 1, video: false, step: "posting", note: "", link: null, at: new Date().toISOString() }; view = { ...view, posts: [post, ...view.posts] }; setTimeout(() => { view = { ...view, posts: view.posts.map((p) => (p.id === c.id ? { ...p, step: "posted" } : p)) }; }, 5000); }
  if (c.do === "pause" || c.do === "resume") view = { ...view, paused: c.do === "pause", listening: c.do === "resume" };
  if (c.do === "history") view = { ...view, historyAt: new Date().toISOString() };
  if (c.do === "disconnect") view = { ...connected, state: "not_connected" };
};
const calls: InstagramCalls = {
  view: async () => view, thread: async (id) => { await pause(); const w = connected.waiting.find((x) => x.id === id)!; return { id, name: w.name, left: w.left, lines: threads[id] ?? [{ id: "x", own: false, kind: w.kind, text: w.last, about: w.about, at: w.at }] }; },
  change: async (c) => { await pause(); change(c); return { view, ...(c.do === "video" ? { upload: { id: `n${++n}`, bucket: "", path: "", token: "" } } : {}) }; },
  photo: async (_b, post) => { await pause(200); return post ?? `n${++n}`; }, video: async () => { await pause(900); },
  items: async (q) => names.filter((x) => x.toLowerCase().includes(q.toLowerCase())).map((x, i) => ({ id: x, title: x, detail: `TF${i + 1}` })),
  itemPhotos: async (ids) => ids.map((x) => ({ id: x, name: x, code: null, photos: [{ id: x, source: "capture", role: "front", main: true, thumbnail: PHOTOS[x], display: PHOTOS[x], original: PHOTOS[x] }], retail: prices[names.indexOf(x)], wholesale: null, canQuote: true })),
};
// "Continue to Instagram" leaves the app for Meta. Here it goes straight to a connected shop.
document.addEventListener("click", (e) => { const a = (e.target as HTMLElement).closest?.("a"); if (!a) return; e.preventDefault(); if (a.getAttribute("href")?.endsWith("/connect")) { view = connected; draw(); } }, true);
const root = createRoot(document.getElementById("ig-root")!); let key = 0;
if (location.hash === "#connected") view = connected;
function draw() { root.render(<div className="tf-app tf-approved"><div className="tf-route-content"><InstagramScreens key={++key} calls={calls} /></div></div>); }
draw();
