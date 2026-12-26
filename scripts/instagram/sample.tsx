"use client";
/** The Instagram screens on made-up data, kept in memory. Nothing is read, sent or posted, and no AI is asked: its answers are written here. */
import { createRoot } from "react-dom/client";
import type { InstagramChange, InstagramView, Post, Thread, Waiting } from "@/lib/instagram/model";
import { applyRules, cleanUnderstood, NO_STYLE, type Rule } from "@/lib/instagram/style";
import { InstagramScreens } from "@/components/threadflo/connections/Instagram";
import type { InstagramCalls } from "@/components/threadflo/connections/instagram-parts";

declare const PHOTOS: Record<string, string>;
declare const REEL: string;
const now = Date.now(), H = 3_600_000, ago = (h: number) => new Date(now - h * H).toISOString();
const wait = (id: string, name: string, last: string, hours: number, about = ""): Waiting => ({ id, name, last, kind: "text", about, at: ago(hours), left: (24 - hours) * H });
let view: InstagramView = { may: { make: true, write: true, connect: location.hash === "#connect" }, style: NO_STYLE, state: location.hash === "#connect" ? "not_connected" : "unavailable", account: null, choices: [], paused: false, listening: true, trouble: "", canPost: true, canReply: false, canMakeVideo: true, historyAt: null, waiting: [], posts: [] };
const connected: InstagramView = { ...view, may: { make: true, write: true, connect: true }, state: "connected", account: { username: "madeup.sarees", since: ago(400) },
  waiting: [wait("1", "@anita.m", "Is this one still there? I need it by Sunday", 21.4, "About your story"), wait("2", "@ritu.creates", "Price of the maroon lehenga?", 6, "About a post"), wait("3", "@farah_k", "Sent a voice message", 1.2), wait("4", "@neha.s", "Do you ship to Surat?", 40)],
  posts: [{ id: "p1", kind: "post", caption: "Ivory kurta, all sizes in the shop", photos: 1, video: false, step: "posted", note: "", link: null, at: ago(20) }, { id: "p2", kind: "reel", caption: "How we fold a bandhani set", photos: 0, video: true, step: "unsure", note: "Instagram did not say whether this went up. Look at your Instagram before posting it again.", link: null, at: ago(44) }] };
const threads: Record<string, Thread["lines"]> = { "1": [{ id: "a", own: false, kind: "text", text: "Hi, how much is the blue dupatta?", about: "", at: ago(30) }, { id: "b", own: true, kind: "text", text: "₹1,250. Pure cotton.", about: "", at: ago(29) }, { id: "c", own: false, kind: "story_reply", text: "Is this one still there? I need it by Sunday", about: "About your story", at: ago(21.4) }] };
const names = Object.keys(PHOTOS), prices = [18500, 3200, 1250, 4800, null], pause = (ms = 350) => new Promise((r) => setTimeout(r, ms)); let n = 0;
const drafts = new Map<string, { photos: Blob[]; kind: string }>(), WRITTEN: Record<string, string[]> = {
  "Maroon lehenga": ["Maroon lehenga, zari ke kaam ke saath. Dekhne ke liye DM karein.", "Shaadi ke liye ek sukoon wala maroon. Zari work. DM karein.", "Haldi se sangeet tak, ek maroon lehenga. Photos ke liye DM karein."],
  "": ["Aaj ki pasand. Dekhne ke liye DM karein.", "Simple, par royal. DM karein.", "Dukaan par aaiye, ya yahin DM karein."],
};
const change = (c: InstagramChange) => {
  const { style } = view, set = (more: Partial<typeof style>) => { view = { ...view, style: { ...style, ...more } }; };
  if (c.do === "style") set({ words: c.words, understood: c.understood });
  if (c.do === "every") set({ rules: [...style.rules, { id: `r${++n}`, ...c.rule } as Rule] });
  if (c.do === "forget") set({ rules: style.rules.filter((r) => r.id !== c.rule) });
  if (c.do === "days") set({ days: [...style.days.filter((d) => d.id !== c.id), { id: `d${++n}`, words: c.words, until: c.until }] });
  if (c.do === "undays") set({ days: style.days.filter((d) => d.id !== c.id) });
  if (c.do === "make") drafts.get(c.id)!.kind = c.kind;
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
  photo: async (b, post) => { await pause(200); const id = post ?? `n${++n}`; drafts.set(id, { kind: "", photos: [...(drafts.get(id)?.photos ?? []), b] }); return id; }, video: async () => { await pause(900); },
  made: async (post) => { const d = drafts.get(post)!; return { step: "ready", note: "", files: d.kind === "slideshow" ? [{ url: REEL, type: "video/mp4" }] : d.photos.map((b) => ({ url: URL.createObjectURL(b), type: "image/jpeg" })) }; },
  file: async (url) => (await fetch(url)).blob(),
  words: async (c) => { await pause(900); const all = WRITTEN[c.items[0] ?? ""] ?? WRITTEN[""].map((w) => `${c.items[0]}. ${w}`); return { options: all.map((w) => applyRules(c.ask ? `${w} (${c.ask})` : w, view.style.rules)) }; },
  example: async (c) => { await pause(900); const last = c.words.split("\n").at(-1)!, english = /english/i.test(last), short = /shorter/i.test(last), show = /show the price/i.test(last); return { understood: cleanUnderstood({ feel: /modern/i.test(c.words) ? "Royal, and a little modern" : "Royal, but simple", wording: english ? "Short, in English" : "Short, in Hinglish like yours", ask: "Send a message", price: show ? "show" : "hide", ground: "cream", pace: "slow" }), words: english ? "A maroon lehenga for the wedding. Simple, but royal. Message us to see it." : short ? "Simple, par royal. Message karein." : "Shaadi ka maroon lehenga. Simple, par royal. Dekhne ke liye message karein." }; },
  items: async (q) => names.filter((x) => x.toLowerCase().includes(q.toLowerCase())).map((x, i) => ({ id: x, title: x, detail: `TF${i + 1}` })),
  itemPhotos: async (ids) => ids.map((x) => ({ id: x, name: x, code: null, photos: [{ id: x, source: "capture", role: "front", main: true, thumbnail: PHOTOS[x], display: PHOTOS[x], original: PHOTOS[x] }], retail: prices[names.indexOf(x)], wholesale: null, canQuote: true })),
};
// "Continue to Instagram" leaves the app for Meta. Here it goes straight to a connected shop.
document.addEventListener("click", (e) => { const a = (e.target as HTMLElement).closest?.("a"); if (!a) return; e.preventDefault(); if (a.getAttribute("href")?.endsWith("/connect")) { view = connected; draw(); } }, true);
const root = createRoot(document.getElementById("ig-root")!); let key = 0;
if (location.hash === "#connected") view = connected;
function draw() { root.render(<div className="tf-app tf-approved"><div className="tf-route-content"><InstagramScreens key={++key} calls={calls} /></div></div>); }
draw();
