import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { ChatImport, CodeSessions, importLimits, JsonSplitter, matchRules, readChat, relatedTo, screenChat, shorten, zipEntries } from "../lib/living-map/hq-research-import";
import { byTopic, entryLine, filterEntries, noTopic, readRecap, readResearchView, recapText, type ResearchEntry } from "../lib/living-map/hq-research-view";
import { gatewayAsk } from "../lib/living-map/hq-research";
import { logisticsUrl, researchUrl } from "../app/internal/control-room/map/journey-model";

/** A ZIP as an export tool would write it. */
function zip(files: { name: string; data: string; stored?: boolean; flags?: number; method?: number }[], change: (end: Buffer) => void = () => {}) {
  const parts: Buffer[] = [], directory: Buffer[] = [];
  let at = 0;
  for (const { name, data, stored, flags = 0, method = stored ? 0 : 8 } of files) {
    const raw = Buffer.from(data), packed = stored ? raw : deflateRawSync(raw), title = Buffer.from(name), local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(flags, 8); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, title, packed); directory.push(entry, title); at += 30 + title.length + packed.length;
  }
  const list = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  change(end);
  return new Blob([Buffer.concat([...parts, list, end])]);
}
const gpt = { id: "aaaaaaaa-0000-4000-8000-000000000001", title: "Refund rules", create_time: 1_764_000_000.5, update_time: 1_765_500_000, current_node: "c",
  mapping: { root: { id: "root", message: null, parent: null, children: ["s"] }, s: { id: "s", parent: "root", children: ["a"], message: { author: { role: "system" }, content: { content_type: "text", parts: ["hidden"] } } },
    a: { id: "a", parent: "s", children: ["b", "c"], message: { author: { role: "user" }, create_time: 1, content: { content_type: "text", parts: ["How should Threadflo round refunds?"] } } },
    b: { id: "b", parent: "a", children: [], message: { author: { role: "assistant" }, create_time: 2, content: { content_type: "text", parts: ["An answer the founder replaced"] } } },
    c: { id: "c", parent: "a", children: [], message: { author: { role: "assistant" }, create_time: 3, content: { content_type: "multimodal_text", parts: [{ content_type: "image_asset_pointer" }, "Round half up."] } } } } };
const claude = { uuid: "bbbbbbbb-0000-4000-8000-000000000002", name: "", created_at: "2026-12-01T10:00:00.000000Z", updated_at: "2026-12-02T10:00:00.000000Z", account: { uuid: "x" },
  chat_messages: [{ uuid: "1", sender: "human", text: "Plan a trip to Jaipur", created_at: "2026-12-01T10:00:00Z" },
    { uuid: "2", sender: "assistant", text: "", content: [{ type: "thinking", thinking: "secret thought" }, { type: "text", text: "Go in winter." }, { type: "tool_use", name: "x", input: {} }] }, { sender: "tool", text: "noise" }, null] };
const code = [{ type: "summary", summary: "x", leafUuid: "y" }, { type: "user", sessionId: "cccccccc-0000-4000-8000-000000000003", timestamp: "2026-11-28T09:00:00Z", message: { role: "user", content: "<system-reminder>ignore</system-reminder>Set up the barcode printer for the saree shop, GST too" } },
  { type: "user", isMeta: true, sessionId: "cccccccc-0000-4000-8000-000000000003", message: { content: "meta" } }, { type: "assistant", sessionId: "cccccccc-0000-4000-8000-000000000003", timestamp: "2026-11-28T09:05:00Z", message: { content: [{ type: "text", text: "Done." }, { type: "tool_use" }] } },
  { type: "user", sessionId: "cccccccc-0000-4000-8000-000000000003", message: { content: [{ type: "tool_result", content: "output" }] } }, { type: "assistant", isSidechain: true, sessionId: "cccccccc-0000-4000-8000-000000000003", message: { content: "side" } }].map(row => JSON.stringify(row)).join("\n");
const load = async (files: { name: string; blob: Blob }[], total?: number) => { const all = new ChatImport(matchRules(["Purchase returns"]), undefined, total); return { all, ...await all.add(files) }; };
const json = (value: unknown) => new Blob([JSON.stringify(value)]);

test("the three formats: only what was said, on the branch last seen", () => {
  const chat = readChat(gpt)!;
  assert.deepEqual([chat.source, chat.ref, chat.title, chat.date, chat.turns], ["chatgpt", gpt.id, "Refund rules", "2025-12-12", [{ who: "Founder", text: "How should Threadflo round refunds?" }, { who: "Assistant", text: "Round half up." }]]);
  // Without current_node every branch is read by time.
  assert.equal(readChat({ ...gpt, current_node: undefined })!.turns.length, 3);
  const other = readChat(claude)!;
  assert.deepEqual([other.source, other.title, other.date, other.turns.map(turn => turn.text)], ["claude", "Plan a trip to Jaipur", "2026-12-02", ["Plan a trip to Jaipur", "Go in winter."]]);
  const sessions = new CodeSessions();
  assert.ok(code.split("\n").every(row => sessions.add(row)));
  const [session] = sessions.chats();
  assert.deepEqual([session.title, session.date, session.turns.length], ["Set up the barcode printer for the saree shop, GST too", "2026-11-28", 2]);
});

test("odd and hostile chats never throw, loop or reach inherited names", () => {
  const loop = { ...gpt, current_node: "a", mapping: { a: { parent: "b", message: gpt.mapping.a.message }, b: { parent: "a", message: gpt.mapping.b.message } } };
  assert.equal(readChat(loop)!.turns.length, 2);
  for (const bad of [null, 1, "x", [], {}, { mapping: {} }, { mapping: [], current_node: "a" }, { mapping: { a: null }, current_node: "a" }, { ...gpt, current_node: "constructor", mapping: {} }, { ...gpt, current_node: "__proto__", mapping: {} },
    { chat_messages: [] }, { chat_messages: [{ sender: "human", text: 5 }] }, { mapping: { a: { message: { author: { role: "user" }, content: { parts: [null, {}] } } } } }]) assert.equal(readChat(bad), null, JSON.stringify(bad));
  // No usable id: a made-up one that stays the same for the same chat.
  const plain = { ...claude, uuid: "../../x" }, ref = readChat(plain)!.ref;
  assert.match(ref, /^made-[0-9a-f]{8}$/);
  assert.equal(readChat(plain)!.ref, ref);
  assert.equal(readChat({ ...claude, updated_at: "soon", created_at: 1e99 })!.date, null);
});

test("a big list is split without holding the file, wherever the pieces break", () => {
  const list = [gpt, claude, { text: "quotes \" and \\ and ]}[{ in \u0939\u093f words" }], text = JSON.stringify(list, null, 1);
  for (const size of [1, 2, 3, 7, 64, text.length]) {
    const out: unknown[] = [], splitter = new JsonSplitter(part => out.push(JSON.parse(part)));
    for (let i = 0; i < text.length; i += size) splitter.push(text.slice(i, i + size));
    assert.deepEqual([out, splitter.done], [list, true], String(size));
  }
  const small: string[] = [], limited = new JsonSplitter(part => small.push(part), 40);
  limited.push(JSON.stringify([{ a: "x".repeat(100) }, { b: 1 }]));
  assert.deepEqual([small, limited.skipped], [['{"b":1}'], 1]);
  for (const bad of ["hello", "\"text\"", "]"]) assert.throws(() => new JsonSplitter(() => {}).push(bad), /not a chat export/);
});

test("ZIP, several files, plain JSON and session files are read together; the same chat counts once", async () => {
  const longer = { ...claude, chat_messages: [...claude.chat_messages, { sender: "human", text: "One more" }] };
  const { chats, report, all } = await load([{ name: "export.zip", blob: zip([{ name: "chat.html", data: "<html>" }, { name: "photos/a.png", data: "x", method: 99 }, { name: "x/conversations-000.json", data: JSON.stringify([gpt]) }, { name: "x/conversations-001.json", data: JSON.stringify([claude]), stored: true }]) },
    { name: "conversations.json", blob: json([longer, { chat_messages: [] }]) }, { name: "one.json", blob: json(gpt) }, { name: "s.jsonl", blob: new Blob([code]) }]);
  assert.deepEqual(chats.map(chat => [chat.source, chat.messages, chat.related]), [["claude-code", 2, true], ["chatgpt", 2, true], ["claude", 3, false]]);
  assert.deepEqual([report.skipped, report.notes], [1, []]);
  assert.match(all.text("chatgpt:" + gpt.id)!.text, /^Founder: How should Threadflo round refunds\?\n\nAssistant: Round half up\.$/);
  assert.equal(all.text("nothing"), null);
});

test("damaged, locked and oversized files are refused in plain words, and the others still load", async () => {
  const good = { name: "conversations.json", blob: json([gpt]) };
  const cases: [Blob, RegExp][] = [
    [new Blob(["PK\u0003\u0004 nothing"]), /damaged or not complete/], [zip([{ name: "conversations.json", data: "[]", flags: 1 }]), /password/], [zip([{ name: "conversations.json", data: "[]", method: 12 }]), /compression/],
    [zip([{ name: "conversations.json", data: "[]" }], end => end.writeUInt32LE(0xffffffff, 16)), /too big/], [zip([{ name: "conversations.json", data: "[]" }], end => end.writeUInt32LE(999_999, 12)), /can’t be read/],
    [zip([{ name: "conversations.json", data: "[]" }], end => end.writeUInt16LE(5, 10)), /damaged/], [zip([{ name: "notes.txt", data: "x" }]), /no conversations file/]];
  for (const [blob, reason] of cases) {
    const { chats, report } = await load([{ name: "a.zip", blob }, good]);
    assert.equal(chats.length, 1);
    assert.match(report.notes.join(), reason);
  }
  await assert.rejects(zipEntries(new Blob(["x".repeat(100)])), /damaged/);
  // A small ZIP that unpacks to far more than the limit stops there.
  const bomb = await load([{ name: "b.zip", blob: zip([{ name: "conversations.json", data: "[" + " ".repeat(5_000_000) + "]" }]) }], 1_000_000);
  assert.deepEqual([bomb.chats.length, /more than HQ can read/.test(bomb.report.notes.join())], [0, true]);
  const cut = await load([{ name: "conversations.json", blob: new Blob([JSON.stringify([gpt, claude]).slice(0, -200)]) }]);
  assert.deepEqual([cut.chats.length, /ends too early/.test(cut.report.notes.join())], [1, true]);
  assert.match((await load([{ name: "x.jsonl", blob: new Blob(["not json\n".repeat(300)]) }])).report.notes.join(), /not a Claude Code session/);
  assert.match((await load([{ name: "x.pdf", blob: new Blob(["x"]) }])).report.notes.join(), /choose a ZIP/);
  await assert.rejects(load(Array.from({ length: importLimits.files + 1 }, () => good)), /at most/);
});

test("matching is by plain words, and says which", () => {
  const rules = matchRules(["Sales", "Purchase returns", "Today"]), of = (title: string, text = "") => relatedTo({ title, turns: [{ who: "Founder", text }] }, rules);
  assert.deepEqual(of("Trip", "ask THREADFLO about it"), { related: true, matched: ["threadflo"] });
  assert.deepEqual(of("GST on sarees"), { related: true, matched: ["gst", "sarees"] });
  assert.deepEqual(of("Tax", "my gst invoice"), { related: false, matched: ["gst", "invoice"] });
  assert.equal(of("Shop", "gst invoice for a purchase  returns desk").matched.length, 3);
  // One-word map names say nothing, and a word inside another is not that word.
  assert.deepEqual(of("Sales today", "postal posture"), { related: false, matched: [] });
});

test("what may be sent: no secret line, address or phone number, bounded, and the same the second time", () => {
  const text = "Ask meena@shop.example.com or +91 98765 43210\npassword: hunter2222\nkey ghp_" + "a".repeat(36) + "\n-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\nThe price is 1499 for 12 months";
  const { text: clean, removed } = screenChat(text);
  assert.equal(clean, "Ask [email address] or [number]\n[line removed]\nThe price is 1499 for 12 months");
  assert.equal(removed, 5);
  assert.deepEqual(screenChat(clean), { text: clean, removed: 0 });
  const long = shorten("a".repeat(50_000) + "END", 24_000);
  assert.ok(long.length <= 24_000 && long.startsWith("aaa") && long.endsWith("END") && long.includes("left out"));
});

test("a long chat keeps its start and its end within the limit", async () => {
  const many = { ...claude, chat_messages: Array.from({ length: 4000 }, (_, i) => ({ sender: i % 2 ? "assistant" : "human", text: "Message number " + i + " about looms" })) };
  const { all } = await load([{ name: "conversations.json", blob: json([many]) }]), { text } = all.text("claude:" + claude.uuid)!;
  assert.ok(text.length <= importLimits.text && text.includes("Message number 0 ") && text.includes("Message number 3999 "), String(text.length));
});

test("recaps are closed, bounded and free of secrets; the page's helpers group and filter", () => {
  const items = new Set(["module:sales"]), good = { title: " Refund\n rules ", topic: "Sales", component: "module:sales", summary: "How refunds round.", decisions: ["Round half up", " "], ideas: [], questions: ["Old bills?"] };
  const recap = readRecap(good, items);
  assert.deepEqual([recap.title, recap.decisions], ["Refund rules", ["Round half up"]]);
  assert.equal(recapText(recap), "How refunds round.\n\nDecided:\n- Round half up\n\nOpen questions:\n- Old bills?");
  for (const change of [{ title: "" }, { summary: "" }, { summary: "x".repeat(601) }, { component: "module:nope" }, { ideas: "x" }, { ideas: Array(9).fill("x") }, { decisions: ["x".repeat(241)] }, { topic: 5 }]) assert.throws(() => readRecap({ ...good, ...change }, items), { code: "invalid_command" }, JSON.stringify(change));
  assert.throws(() => readRecap({ ...good, ideas: ["password: hunter2222"] }, items), { code: "private_text" });
  const entry = (over: Partial<ResearchEntry>): ResearchEntry => ({ ...recap, id: "11111111-2222-4333-8444-555555555555", kind: "import", app: "Claude", source: "claude", ref: "abcdefgh", date: "2026-12-01", label: "mady", mine: true, shared: false, version: "v", ...over });
  const entries = [entry({ topic: null, date: "2026-12-09" }), entry({}), entry({ topic: "sales", app: "ChatGPT", shared: true, date: "2026-12-05", title: "Exchanges" })];
  assert.deepEqual(byTopic(entries).map(group => [group.topic, group.entries.length]), [["sales", 2], [noTopic, 1]]);
  assert.deepEqual([filterEntries(entries, { query: "HALF old" }).length, filterEntries(entries, { app: "shared" }).length, filterEntries(entries, { app: "ChatGPT", item: "module:sales", query: "exchanges" }).length, filterEntries(entries, { item: "x" }).length], [3, 1, 1, 0]);
  assert.equal(entryLine(entries[0]), "Decided: Round half up · 1 open question");
  assert.equal(readResearchView({ state: "ready", model: true, entries: [entries[0], { id: "x" }, null] })!.entries.length, 1);
  for (const bad of [null, {}, { state: "x", entries: [] }]) assert.equal(readResearchView(bad), null);
});

test("any failure of the outside model is an ordinary no", async () => {
  const seen: unknown[] = [], reply = (body: unknown, ok = true) => gatewayAsk({ token: "t", model: "m", send: (async (_url: unknown, init: RequestInit) => { seen.push(JSON.parse(String(init.body))); return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: ok ? 200 : 500 }); }) as typeof fetch });
  const say = (content: unknown) => ({ choices: [{ message: { content } }] });
  assert.deepEqual(await reply(say("```json\n{\"a\":1}\n```"))("s", { x: 1 }, 5), { a: 1 });
  for (const bad of ["not json", say("not json"), say(5), say("x".repeat(30_000)), {}, null]) assert.equal(await reply(bad)("s", {}, 5), null);
  assert.equal(await reply(say("{}"), false)("s", {}, 5), null);
  assert.equal(await gatewayAsk({ token: "t", model: "m", send: (async () => { throw new Error("x"); }) as typeof fetch })("s", {}, 5), null);
  assert.match(JSON.stringify(seen[0]), /<<<DATA/);
});

test("the pages, the worker and the guide keep their promises", () => {
  const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  assert.ok(researchUrl.endsWith("?area=research") && researchUrl !== logisticsUrl);
  assert.ok(read("middleware.ts").includes("\"/api/internal/hq-worker/research\""));
  // The file reader cannot reach the network, and the page never sends a file.
  for (const file of ["lib/living-map/hq-research-import.ts", "app/internal/control-room/map/research-import.worker.ts"]) assert.doesNotMatch(read(file), /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|importScripts/, file);
  const page = read("app/internal/control-room/map/research.tsx");
  assert.equal(page.match(/\bfetch\(/g)?.length, 2);
  assert.doesNotMatch(page, /FormData|dangerouslySetInnerHTML/);
  assert.match(page, /outside AI model reads it/);
  for (const file of ["lib/living-map/hq-research.ts", "app/api/internal/hq-worker/research/route.ts"]) for (const line of read(file).split("\n").filter(text => /console\./.test(text))) assert.match(line, /\?\.code \?\? \(error instanceof Error \? error\.name : "unknown"\)/);
  const migration = read("supabase/hq/014_research.sql"), guide = read("docs/architecture/hq-research.md");
  assert.doesNotMatch(migration, /\b(drop table|truncate|delete from|drop column)\b|grant [^;]*\bdelete\b|create table (?!if not exists)/i);
  assert.doesNotMatch(migration.replace(/research_\w+/g, ""), /alter table threadflo_hq\.(?!\s*enable)\w/);
  for (const text of ["014_research.sql", "not specified", "current_node", "chat_messages", ".jsonl", "never stored"]) assert.ok(guide.includes(text), text);
});
