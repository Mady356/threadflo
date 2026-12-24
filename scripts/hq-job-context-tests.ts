import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
// @ts-ignore The Mac app is plain JavaScript with no type declarations.
import * as onMac from "../hq-mac/context.mjs";
import { detailsOf, leavesOutContext, rankContext, topicWords } from "../lib/living-map/hq-job-context";
import { contextCount, contextKinds, contextLimits, detailLimits, noteLimits, planPicture, privateLine, readContext, readDetails, readNotes, sawLimit, type ContextItem } from "../lib/living-map/hq-job-context-view";
import { pictureAddress, pictureLimits, pictureOf, pictureReader, pictureType, readPicture } from "../lib/living-map/hq-picture";
import { readSlackEvent } from "../lib/living-map/hq-slack";
import { planBlocks } from "../lib/living-map/hq-slack-plans";
import { readPlan } from "../lib/living-map/hq-work";

type Item = ContextItem & { own: boolean };
const entry = (over: Partial<Item> = {}): Item => ({ kind: "decision", date: "2026-12-01", by: "a founder (mady)", text: "Round refunds half up", own: true, ...over });
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);

test("the context is chosen by the item and the task's words, bounded, and dated newest first", () => {
  assert.equal(rankContext([], "x"), null);
  const old = entry({ date: "2026-10-01", text: "Refunds round down" }), latest = entry({ date: "2026-12-15", text: "Refunds round half up" });
  assert.deepEqual(rankContext([old, latest], "round the refunds")!.items.map(item => item.date), ["2026-12-15", "2026-10-01"]);
  // Another item's entry needs two of the task's words.
  const far = entry({ own: false, text: "Loom hire is paid on Friday" }), near = entry({ own: false, text: "Rounding a refund never loses a paisa" });
  assert.deepEqual(rankContext([far, near], "round refunds")!.items.map(item => item.text), [near.text]);
  // More than fits: the closest are kept, inside every limit, and the same words once.
  const many = Array.from({ length: 40 }, (_, at) => entry({ date: `2026-11-${String(at % 28 + 1).padStart(2, "0")}`, text: `Note ${at} ` + "x".repeat(200) }));
  const full = rankContext([...many, latest, latest], "refunds")!;
  assert.equal(full.items.length, contextLimits.each.decision);
  assert.equal(full.items.filter(item => item.text === latest.text).length, 1);
  const every = rankContext(contextKinds.flatMap(kind => many.map(item => ({ ...item, kind, text: kind + item.text }))), "refunds")!;
  assert.ok(readContext(every) && every.items.reduce((sum, item) => sum + item.text.length + item.by.length + item.date.length, 0) <= contextLimits.total);
  assert.ok(topicWords("Receiving stock").has("receiv") && topicWords("received the stock").has("receiv"));
  assert.equal(contextCount({ items: [latest, old, entry({ kind: "job" })] }), "2 decisions and 1 earlier job");
  assert.match(privateLine(1), /One of your own private chats/); assert.equal(privateLine(0), "");
  for (const yes of ["Fix it without HQ context", "no HQ context please", "Leave out HQ's context."]) assert.ok(leavesOutContext(yes), yes);
  for (const no of ["Show the context of a sale", "without context menus", "HQ context"]) assert.ok(!leavesOutContext(no), no);
});

test("the Mac and HQ read the same context, picture and limits", () => {
  assert.deepEqual([onMac.contextKinds, onMac.sawLimit, onMac.pictureBytes], [[...contextKinds], sawLimit, pictureLimits.bytes]);
  const { each: _each, ...limits } = contextLimits;
  assert.deepEqual(onMac.contextLimits, limits);
  assert.deepEqual([onMac.detailLimits, onMac.noteLimits], [detailLimits, noteLimits]);
  const { own: _own, ...item } = entry();
  for (const value of [{ items: [item] }, { items: [] }, { items: [{ ...item, note: "x" }] }, { items: [{ ...item, kind: "order" }] }, { items: [item], more: 1 }, null, "x"]) assert.equal(Boolean(onMac.readContext(value)), Boolean(readContext(value)));
  // Each of the Mac's modules has to be installed with it.
  assert.match(readFileSync(new URL("../hq-mac/install.sh", import.meta.url), "utf8"), /for part in [^;]*\bcontext\b/);
});

test("details follow the entry they were saved with, bounded and screened, and both sides read the same notes", () => {
  const first = { ...entry({ text: "Screens approved" }), detail: "Figma page 18, section 05." }, second = { ...entry({ date: "2026-11-30", text: "Refunds round" }), detail: "y".repeat(900) };
  const secret = { ...entry({ date: "2026-11-01", text: "A key was made" }), detail: "sk-" + "a".repeat(40) };
  const context = rankContext([secret, second, first], "x")!, details = detailsOf(context, [secret, second, first])!;
  assert.deepEqual(context.items.map(item => item.text), ["Screens approved", "Refunds round", "A key was made"]);
  assert.deepEqual([details[0], details[1].length, details[2]], ["Figma page 18, section 05.", detailLimits.text, ""]);
  assert.equal(detailsOf(context, [entry()]), null); assert.equal(detailsOf(null, [first]), null);
  const pull = { number: "189", state: "draft", title: "Read a shop", about: "Orders." }, notes = { details, pulls: [pull], cannotSend: "Never sales." };
  for (const value of [notes, { ...notes, pulls: null }, { pulls: [], cannotSend: "x" }, { ...notes, details: ["x"] }, { ...notes, pulls: [{ ...pull, url: "x" }] }, { ...notes, pulls: [{ ...pull, number: "1a" }] }, { ...notes, more: 1 }, null])
    assert.equal(Boolean(onMac.readNotes(value, context)), Boolean(readNotes(value, context)));
  assert.ok(readNotes(notes, context) && !readNotes(notes, null) && !readDetails(["a\nb"], 1));
});

test("a plan shows what the planner was told: all of it in HQ, the count in Slack, the picture's words in both", () => {
  const { own: _own, ...item } = entry({ text: "Round <half> up" });
  const plan = { format: "threadflo-hq-mac/v5-objective/1", goal: "Fix totals", objective: "x", boundary: "No merge.", limits: { maxStarts: "4", minutes: "45" },
    tasks: [{ component: "module:sales", files: ["a.tsx"], checks: "static", difficulty: "hard", builder: "claude", reviewer: "codex", instructions: "Do it." }] };
  const bare = planBlocks(plan);
  const known = readPlan({ ...plan, context: { items: [item] }, picture: { file: "F0PICTURE1", saw: "The total is <cut> off." } });
  assert.ok(known?.kind === "plan" && known.context?.items[0].text === item.text && known.picture?.saw.includes("cut"));
  const told = planBlocks({ ...plan, context: { items: [item] }, picture: { file: "F0PICTURE1", saw: "The total is <cut> off." } }), text = JSON.stringify(told.blocks);
  assert.equal(told.whole, true);
  assert.match(text, /HQ told the planner:\* 1 decision\. Open it in HQ/); assert.match(text, /understood from your picture:\* The total is &lt;cut&gt; off\./); assert.doesNotMatch(text, /Round/);
  assert.equal(bare.blocks.length + 2, told.blocks.length);
  for (const bad of [{}, { file: "F0PICTURE1" }, { file: "../x", saw: "x" }, { file: "F0PICTURE1", saw: "" }, { file: "F0PICTURE1", saw: "x".repeat(601) }, { file: "F0PICTURE1", saw: "x", url: "y" }]) assert.equal(planPicture({ picture: bad }), null);
});

test("only a picture's file id is read from a Slack message, and hostile file objects are not pictures", () => {
  const good = { id: "F0PICTURE1", mimetype: "image/png", mode: "hosted", is_external: false, name: "Customer Asha 98765.png", url_private: "https://files.slack.com/x" };
  const event = (files: unknown) => readSlackEvent({ type: "event_callback", team_id: "T0THREADFLO", event_id: "EvPICTURE01", authorizations: [{ user_id: "U0HQBOT", is_bot: true }],
    event: { type: "message", subtype: "file_share", channel: "C0HQFOUNDERS", channel_type: "channel", user: "U0MADY", ts: "1776311200.000100", text: "<@U0HQBOT>", files } }, { team: "T0THREADFLO", channel: "C0HQFOUNDERS" });
  const read = event([good]);
  assert.ok(read.kind === "message" && read.files);
  assert.deepEqual(read.picture, { file: "F0PICTURE1", more: false });
  assert.doesNotMatch(JSON.stringify(read), /Asha|files\.slack/);
  assert.deepEqual(readPicture([{ id: "F0NOTES001", mimetype: "application/pdf" }, good, { ...good, id: "F0PICTURE2" }]), { file: "F0PICTURE1", more: true });
  assert.deepEqual(readPicture([{ id: "F0PICTURE1", file_access: "check_file_info" }]), { file: "F0PICTURE1", more: false });
  for (const none of [undefined, "x", [], [null], [{ id: "F0NOTES001", mimetype: "application/pdf" }]]) assert.equal(readPicture(none), undefined);
  for (const bad of [{ ...good, id: "../../F0" }, { ...good, id: 7 }, { ...good, mimetype: "image/svg+xml" }, { ...good, is_external: true }, { ...good, mode: "external" }]) assert.deepEqual(readPicture([bad]), { problem: true });
  assert.equal(pictureOf([{ by: "mady", text: "", picture: "F0PICTURE1" }, { by: "mady", text: "x" }, { by: "advik", text: "y", picture: "F0PICTURE2" }]), "F0PICTURE2");
  assert.equal(pictureOf([{ picture: "https://evil.test" }]), null);
});

test("the bot token goes to Slack's two hosts only, no redirect is followed, and only small real pictures come back", async () => {
  for (const bad of ["http://files.slack.com/x", "https://files.slack.com.evil.test/x", "https://evil.test/files.slack.com", "https://files.slack.com@evil.test/x", "https://u:p@files.slack.com/x", "https://files.slack.com:8443/x",
    "https://169.254.169.254/latest", "file:///etc/passwd", "", null]) assert.equal(pictureAddress(bad), null, String(bad));
  assert.deepEqual([pictureType(png), pictureType(Buffer.from("GIF89a" + "x".repeat(20))), pictureType(Buffer.from("<svg onload=alert(1)>....")), pictureType(png.subarray(0, 8))], ["png", null, null, null]);
  const token = "xoxb-" + "a".repeat(24), config = { token, channel: "C0HQFOUNDERS" };
  const file = { id: "F0PICTURE1", mimetype: "image/png", mode: "hosted", size: png.length, channels: ["C0HQFOUNDERS"], url_private: "https://files.slack.com/files-pri/T0-F0/shot.png" };
  type Call = { url: string; init: RequestInit };
  const slack = (info: unknown, give: (url: string) => Response = () => new Response(png)) => {
    const calls: Call[] = [];
    const reader = pictureReader(config, { send: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return url === "https://slack.com/api/files.info" ? Response.json(info) : give(url); }) as unknown as typeof fetch });
    return { calls, reader };
  };
  const fine = slack({ ok: true, file });
  assert.equal(await fine.reader.check("F0PICTURE1"), null);
  assert.deepEqual(await fine.reader.read("F0PICTURE1"), { type: "png", bytes: png });
  assert.deepEqual(fine.calls.map(call => [new URL(call.url).host, call.init.redirect]), [["slack.com", "error"], ["slack.com", "error"], ["files.slack.com", "manual"]]);
  const outcome = async (info: unknown, give?: (url: string) => Response) => { const { reader, calls } = slack(info, give), result = await reader.read("F0PICTURE1");
    for (const { url } of calls) assert.ok(["https://slack.com/api/files.info"].includes(url) || url.startsWith("https://files.slack.com/"), url);
    return "problem" in result ? result.problem : result.type; };
  assert.equal(await outcome({ ok: false, error: "missing_scope" }), "picture_scope");
  assert.equal(await outcome({ ok: false, error: "file_not_found" }), "picture_unavailable");
  // Another file, another channel, a file kept elsewhere, an address elsewhere, another kind.
  assert.equal(await outcome({ ok: true, file: { ...file, id: "F0OTHER001" } }), "picture_unavailable");
  assert.equal(await outcome({ ok: true, file: { ...file, channels: ["C0PRIVATE1"] } }), "picture_unavailable");
  assert.equal(await outcome({ ok: true, file: { ...file, is_external: true } }), "picture_unavailable");
  assert.equal(await outcome({ ok: true, file: { ...file, url_private: "https://evil.test/x.png" } }), "picture_unavailable");
  assert.equal(await outcome({ ok: true, file: { ...file, size: 9e6 } }), "picture_too_big");
  assert.equal(await outcome({ ok: true, file: { ...file, mimetype: "image/svg+xml" } }), "picture_unsupported");
  // A redirect, a sign-in page called a PNG, a body that is larger than it says.
  assert.equal(await outcome({ ok: true, file }, () => new Response(null, { status: 302, headers: { location: "https://evil.test/" } })), "picture_unavailable");
  assert.equal(await outcome({ ok: true, file }, () => new Response("<!doctype html><title>Sign in</title>", { headers: { "content-type": "image/png" } })), "picture_unsupported");
  const endless = () => { let sent = 0; return new Response(new ReadableStream({ pull(controller) { sent += 65536; if (sent > 2e8) throw new Error("read too far"); controller.enqueue(new Uint8Array(65536)); } })); };
  assert.equal(await outcome({ ok: true, file: { ...file, size: 10 } }, endless), "picture_too_big");
  // A big original: Slack's own smaller copy.
  assert.equal(await outcome({ ok: true, file: { ...file, size: 9e6, thumb_1024: "https://files.slack.com/thumb.png" } }, url => { assert.match(url, /thumb/); return new Response(png); }), "png");
});
