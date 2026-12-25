import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { gmailManifest, gmailScript } from "../lib/hq-mail/script";
import { readPeople } from "../lib/hq-mail/store";
import { conversations, gmailFilter, mailboxStatus, mailGroup, splitQuoted, type Head } from "../lib/hq-mail/view";
import { connectionGuides } from "../lib/living-map/hq-connection-guides";
import { connectionGroups } from "../lib/living-map/hq-connections";
import type { WorkerOverviewView } from "../lib/living-map/hq-work";

const key = "tfgm_" + "a".repeat(43), endpoint = "https://hq.example.test/api/internal/hq-mail/gmail";
const now = Date.parse("2026-12-24T10:00:00Z"), ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
const b64 = (text: string) => Buffer.from(text).toString("base64url");

/** Google's side, made up: just what the script uses, so any other call fails the test. */
function google({ labels = [{ id: "L1", name: "threadflo" }], threads = {} as Record<string, any>, answer = (_body: any): { status: number; body?: unknown } => ({ status: 200, body: { wanted: Object.keys(threads) } }), pages = 1, tick = 0 } = {}) {
  const posts: any[] = [], logs: string[] = [], triggers: string[] = ["old"], reads: any[] = [], sent: any[] = [];
  let clock = now;
  const list = Object.keys(threads);
  const context = vm.createContext({
    console: { log: (line: string) => logs.push(line) }, Date: { now: () => (clock += tick) },
    LockService: { getUserLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    ScriptApp: { getProjectTriggers: () => [...triggers], deleteTrigger: (name: string) => triggers.splice(triggers.indexOf(name), 1),
      newTrigger: (name: string) => ({ timeBased: () => ({ everyMinutes: (minutes: number) => ({ create: () => triggers.push(name + minutes) }) }) }) },
    Utilities: { Charset: { UTF_8: "utf8" }, base64Encode: (text: string) => Buffer.from(text, "utf8").toString("base64"), base64EncodeWebSafe: (text: string) => Buffer.from(text, "utf8").toString("base64url"),
      base64DecodeWebSafe: (text: string) => Buffer.from(text, "base64url"), newBlob: (bytes: Uint8Array) => ({ getDataAsString: () => Buffer.from(bytes).toString("utf8") }) },
    UrlFetchApp: { fetch: (url: string, options: any) => { assert.equal(url, endpoint); assert.equal(options.headers.Authorization, "Bearer " + key); assert.equal(options.followRedirects, false);
      const body = JSON.parse(options.payload); posts.push(body); const reply = body.action === "sync" || body.action === "outbox" || answer(body).status !== 200 ? answer(body) : { status: 200, body: {} };
      return { getResponseCode: () => reply.status, getContentText: () => JSON.stringify(reply.body) }; } },
    Gmail: { Users: { getProfile: () => ({ emailAddress: "Founder@Example.test" }), Labels: { list: () => ({ labels }) },
      Threads: { list: (_: string, query: any) => { reads.push(query); const page = Number(query.pageToken ?? 0), size = Math.ceil(list.length / pages);
        return { threads: list.slice(page * size, (page + 1) * size).map(id => ({ id, historyId: 77 })), ...(page + 1 < pages && { nextPageToken: String(page + 1) }) }; },
        get: (_: string, id: string) => { if (threads[id] instanceof Error) throw threads[id]; if (!threads[id]) throw new Error("no such conversation"); return threads[id]; } },
      Messages: { send: (message: any, user: string) => { assert.equal(user, "me"); if (message.threadId === "dddddddd9") throw new Error("quota"); sent.push(message); return { id: "new" }; } } } },
  });
  vm.runInContext(gmailScript(endpoint, key), context);
  return { posts, logs, triggers, reads, sent, run: (name: string) => vm.runInContext(name + "()", context) };
}
const mail = (id: string, text: string, over: any = {}) => ({ id, internalDate: String(now), labelIds: ["L1"], payload: { mimeType: "text/plain", headers: [{ name: "From", value: "Shop <shop@example.test>" }, { name: "Message-ID", value: "<" + id + "@example.test>" }, { name: "Subject", value: "Hello" }], body: { data: b64(text) } }, ...over });

test("the script asks to read and to send, sends in one place only, and holds no code that changes or deletes mail", () => {
  assert.deepEqual(JSON.parse(gmailManifest).oauthScopes.map((scope: string) => scope.split("/").at(-1)).sort(), ["gmail.readonly", "gmail.send", "script.external_request", "script.scriptapp"]);
  const text = gmailScript(endpoint, key);
  assert.ok(!/GmailApp|MailApp|\.(modify|trash|untrash|insert|batchModify|batchDelete|import)\(|Drafts|attachments/i.test(text.replace(/ScriptApp/g, "")));
  // One call sends, and only inside reply(), which only sendQueued() calls with what HQ handed over.
  assert.equal(text.match(/\.send\(/g)!.length, 1); assert.ok(text.includes("Gmail.Users.Messages.send(")); assert.equal(text.match(/\breply\(/g)!.length, 2);
  assert.ok(!text.includes("@@")); assert.equal(text.split(key).length, 2);
  for (const bad of ["http://hq.example.test/api", "https://hq.example.test/a'+x"]) assert.throws(() => gmailScript(bad, key));
  assert.throws(() => gmailScript(endpoint, "tfgm_x"));
});
test("a run: lists only the label, sends what HQ asks for, names attachments, leaves drafts out, logs counts only", () => {
  const html = "<html><head><style>p{}</style><title>x</title></head><body><p>Rate&nbsp;is &#8377;500 &amp; up</p><br>Thanks<script>bad()</script></body></html>";
  const run = google({ threads: { aaaaaaaa1: { messages: [mail("bbbbbbbb1", "namaste नमस्ते"), mail("bbbbbbbb2", "draft", { labelIds: ["DRAFT"] }),
    mail("bbbbbbbb3", "", { labelIds: ["SENT"], payload: { mimeType: "multipart/mixed", headers: [{ name: "From", value: "me@example.test" }], parts: [{ mimeType: "text/html", body: { data: [...Buffer.from(html)] } }, { mimeType: "application/pdf", filename: "rates.pdf", body: { attachmentId: "secret" } }] } })] } } });
  run.run("start");
  assert.deepEqual(run.triggers, ["readLabel10", "sendQueued1"]); assert.equal(run.reads[0].labelIds.join(), "L1");
  assert.deepEqual(run.posts[0], { action: "sync", address: "Founder@Example.test", state: "ok", send: true, complete: true, threads: [["aaaaaaaa1", "77"]] });
  const { messages, history } = run.posts[1];
  assert.equal(history, "77"); assert.deepEqual(messages.map((message: any) => [message.id, message.sent, message.text, message.files]),
    [["bbbbbbbb1", false, "namaste नमस्ते", []], ["bbbbbbbb3", true, "Rate is ₹500 & up\n\nThanks", ["rates.pdf"]]]);
  assert.match(run.logs.join(), /Connected to HQ\. 1 conversations/); assert.ok(!/@|namaste|rates|Hello/.test(run.logs.join()));
});
test("a run that is cut short, a missing label, an unreadable conversation, and a retired key", () => {
  const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => ["aaaaaaa" + i, { messages: [mail("bbbbbbb" + i, "x")] }]));
  const slow = google({ threads: many, tick: 70_000, pages: 3 }); slow.run("readLabel");
  assert.equal(slow.reads.length, 3); assert.equal(slow.posts[0].threads.length, 6); assert.ok(slow.posts.length > 1 && slow.posts.length < 7); assert.match(slow.logs.join(), /left for the next run/);
  const none = google({ labels: [] }); none.run("readLabel"); assert.deepEqual(none.posts.map(post => post.state), ["no_label"]); assert.equal(none.reads.length, 0);
  const broken = google({ threads: { ...many, aaaaaaa0: new Error("private subject") } }); broken.run("readLabel"); assert.equal(broken.posts.length, 6); assert.match(broken.logs.join(), /1 could not be read/); assert.ok(!broken.logs.join().includes("private"));
  for (const status of [401, 409]) { const retired = google({ answer: () => ({ status }) }); assert.throws(() => retired.run("start"), /open Connections, Gmail/); assert.deepEqual(retired.triggers, []); }
  const down = google({ answer: () => ({ status: 503 }) }); assert.throws(() => down.run("start"), /next run tries again/); assert.deepEqual(down.triggers, ["readLabel10", "sendQueued1"]);
  const long = google({ threads: { aaaaaaaa1: { messages: Array.from({ length: 130 }, (_, i) => mail("bbbbbbb" + i.toString(16).padStart(3, "0"), "y".repeat(30_000))) } } }); long.run("readLabel");
  assert.ok(long.posts[1].messages.length <= 31); assert.equal(long.posts[1].messages.at(-1).id, "bbbbbbb081"); assert.equal(long.posts[1].messages[0].text.length, 20_000);
});
test("sending: only what HQ hands over, once each, as a reply in its own conversation, and HQ is told what happened", () => {
  const thread = { messages: [mail("bbbbbbbb1", "old"), { id: "x", labelIds: ["L1"], payload: { headers: [{ name: "Message-ID", value: "<last@example.test>" }, { name: "Subject", value: "Pricing for\r\nBcc: evil@example.test two shops" }, { name: "References", value: "<first@example.test> junk <second@example.test>" }] } },
    { id: "d", labelIds: ["DRAFT"], payload: { headers: [{ name: "Message-ID", value: "<draft@example.test>" }] } }] };
  const hindi = { messages: [{ id: "h", labelIds: [], payload: { headers: [{ name: "Subject", value: "Re: साड़ी के दाम और नई डिज़ाइन की सूची" }] } }] };
  const items = [{ id: "1", thread: "aaaaaaaa1", to: "anita@example.test", text: "Hi Anita,\nPricing is attached. नमस्ते" }, { id: "2", thread: "cccccccc2", to: "kavya@example.test", text: "दाम भेज रहा हूँ" },
    { id: "3", thread: "aaaaaaaa1", to: "a@example.test\r\nBcc: evil@example.test", text: "x" }, { id: "4", thread: "aaaaaaaa1", to: "a@example.test", text: "   " }, { id: "5", thread: "../etc", to: "a@example.test", text: "x" },
    { id: "6", thread: "eeeeeeee7", to: "a@example.test", text: "x" }, { id: "7", thread: "dddddddd9", to: "a@example.test", text: "x" }];
  const run = google({ threads: { aaaaaaaa1: thread, cccccccc2: hindi, dddddddd9: thread }, answer: body => ({ status: 200, body: body.action === "outbox" ? { items } : {} }) });
  run.run("sendQueued");
  // Two are sent. The rest are refused before Gmail is asked, or Gmail refuses them, and none takes the others down with it.
  assert.deepEqual(run.posts, [{ action: "outbox" }, { action: "sent", id: "1" }, { action: "sent", id: "2" }, ...["3", "4", "5", "6", "7"].map(id => ({ action: "failed", id }))]);
  assert.deepEqual(run.sent.map(message => message.threadId), ["aaaaaaaa1", "cccccccc2"]);
  const [first, second] = run.sent.map(message => Buffer.from(message.raw, "base64url").toString("utf8"));
  const [head, body] = first.split("\r\n\r\n");
  // The header an email tried to add is one harmless line of the subject, never a header of its own.
  assert.deepEqual(head.split("\r\n"), ["To: anita@example.test", "Subject: Re: Pricing for Bcc: evil@example.test two shops", "In-Reply-To: <last@example.test>", "References: <first@example.test> <second@example.test> <last@example.test>",
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64"]);
  assert.equal(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), "Hi Anita,\r\nPricing is attached. नमस्ते");
  // A subject in Hindi travels in short encoded pieces, and "Re:" is not added twice. No earlier email means no reply headers.
  const subject = second.split("\r\n\r\n")[0].split("\r\nMIME-Version")[0].split("Subject: ")[1];
  assert.ok(subject.split("\r\n ").every(piece => /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(piece) && piece.length <= 75));
  assert.equal(subject.split("\r\n ").map(piece => Buffer.from(piece.slice(10, -2), "base64").toString("utf8")).join(""), "Re: साड़ी के दाम और नई डिज़ाइन की सूची");
  assert.ok(!second.includes("In-Reply-To"));
  // The log has counts only.
  assert.deepEqual(run.logs, ["Sent 2 replies from HQ, 5 could not be sent."]);
  // Nothing waiting: nothing sent, nothing logged. HQ not answering: no error, nothing sent. A retired key stops the script.
  const idle = google({ answer: () => ({ status: 200, body: { items: [] } }) }); idle.run("sendQueued"); assert.deepEqual([idle.sent.length, idle.logs.length, idle.posts.length], [0, 0, 1]);
  const down = google({ answer: () => ({ status: 503 }) }); down.run("sendQueued"); assert.deepEqual([down.sent.length, down.triggers], [0, ["old"]]);
  const retired = google({ answer: () => ({ status: 401 }) }); retired.run("sendQueued"); assert.deepEqual(retired.triggers, []);
});
test("people in a header", () => {
  assert.deepEqual(readPeople('"Rao, Asha" <Asha@Example.test>, b@example.test, Asha <asha@example.test>, undisclosed-recipients:;, <x@y@z>'), [{ name: "Rao, Asha", address: "asha@example.test" }, { name: "", address: "b@example.test" }]);
  assert.deepEqual(readPeople(""), []);
});
test("two founders' copies are one conversation, and founders are not listed as the shop", () => {
  const me = { name: "Me", address: "me@example.test" }, other = { name: "", address: "other@example.test" }, shop = { name: "Shop", address: "shop@example.test" };
  const head = (thread: string, message: string, hours: number, ours: boolean, over: Partial<Head> = {}): Head => ({ thread, mailbox: "m" + thread, message, at: ago(hours), ours, from: ours ? me : shop, to: ours ? [shop, other] : [me], subject: "Rates", ...over });
  const found = conversations([head("t1", "a", 100, true), head("t2", "a", 100, true), head("t2", "b", 90, false), head("t3", "c", 80, true, { subject: " " })], [me.address, other.address]);
  assert.deepEqual(found.map(item => [item.threads, item.emails, item.subject, item.people.map(person => person.address), item.lastOurs]), [[["t3"], 1, "(no subject)", [shop.address], true], [["t1", "t2"], 2, "Rates", [shop.address], false]]);
  assert.deepEqual(found.map(item => mailGroup(item, now)), ["quiet", "theirs"]); assert.equal(mailGroup({ lastOurs: true, lastAt: ago(71) }, now), "ours");
});
test("quoted text is folded, and never the whole email", () => {
  assert.deepEqual(splitQuoted("Yes please\n\nOn Mon, 21 Dec 2026 at 10:00,\nShop <shop@example.test> wrote:\n> old"), { fresh: "Yes please", quoted: "On Mon, 21 Dec 2026 at 10:00,\nShop <shop@example.test> wrote:\n> old" });
  assert.deepEqual(splitQuoted("Sure\n> old\n> older\n"), { fresh: "Sure", quoted: "> old\n> older" });
  assert.equal(splitQuoted("On Monday we can meet.\nSee you").quoted, ""); assert.equal(splitQuoted("> only quoted").fresh, "> only quoted");
  assert.equal(splitQuoted("---------- Forwarded message ---------\nFrom: x").quoted, "");
});
test("the Gmail filter: exact addresses only, in groups, safe as XML", () => {
  const people = Array.from({ length: 16 }, (_, i) => ({ name: "", address: `p${i}@example.test` }));
  const filter = gmailFilter([...people, people[0], { name: "", address: "a'}b@example.test" }])!;
  assert.equal(filter.count, 16); assert.equal(filter.text.match(/<entry>/g)!.length, 2); assert.match(filter.text, /value='\{from:p0@example\.test to:p0@example\.test /); assert.match(filter.text, /name='label' value='Threadflo'/);
  assert.equal(gmailFilter([]), null);
});
test("the Gmail row says only what the script told HQ", () => {
  const box = { id: "1", label: "mady", mine: true, address: "a@example.test", seenAt: ago(0.1), problem: null, conversations: 4 };
  const row = (gmail: any) => connectionGroups({ devices: [], jobs: [], events: [], connections: { whatsapp: { state: "off", accounts: [] }, github: true, gmail } } as unknown as WorkerOverviewView, now).flatMap(group => group.rows).find(item => item.id === "gmail")!;
  assert.equal(row(undefined).status, "Couldn’t check"); assert.equal(row({ state: "unstored", mailboxes: [] }).status, "Not set up"); assert.equal(row({ state: "ready", mailboxes: [] }).action?.label, "Set up");
  assert.deepEqual([row({ state: "ready", mailboxes: [box] }).status, row({ state: "ready", mailboxes: [box] }).tone], ["Connected", "ok"]); assert.equal(row({ state: "ready", mailboxes: [{ ...box, seenAt: null }] }).status, "Not finished");
  assert.equal(row({ state: "ready", mailboxes: [box, { ...box, seenAt: ago(30) }] }).status, "Needs a look"); assert.match(mailboxStatus({ seenAt: ago(30), problem: null }, now).problem!, /30 hours/);
});
test("every connection has a guide that is complete, points at real things and holds no secret", () => {
  const rows = connectionGroups({ devices: [], jobs: [], events: [] } as unknown as WorkerOverviewView, now).flatMap(group => group.rows);
  assert.deepEqual(rows.map(row => row.id).sort(), Object.keys(connectionGuides).sort());
  const text = JSON.stringify(connectionGuides);
  for (const guide of Object.values(connectionGuides)) { assert.ok(guide.who && guide.time && guide.check && guide.parts.every(part => part.title && part.steps.length));
    for (const step of guide.parts.flatMap(part => part.steps)) if (step.link) assert.match(step.link.href, /^(https:\/\/|\/internal\/)/); }
  assert.ok(!/xox[a-z]-|ghp_|github_pat_|sk-|eyJ|\+?91\d{10}/.test(text));
  const settings = readFileSync("lib/living-map/hq-logistics-settings.ts", "utf8") + readFileSync("lib/living-map/github-read.ts", "utf8");
  for (const name of text.match(/\b(THREADFLO|AI)_[A-Z_]+/g)!) assert.ok(settings.includes(name), name);
  for (const file of text.match(/\d{3}_[a-z_]+\.sql/g)!) assert.ok(existsSync("supabase/hq/" + file), file);
  // The menu words on the Mac, and the connector's commands, as they are today.
  const menu = readFileSync("hq-mac/main.swift", "utf8"), connector = JSON.parse(readFileSync("hq-whatsapp-mac/package.json", "utf8")).scripts;
  for (const words of ["Enrol this Mac…", "Accept HQ jobs on this Mac", "Pause HQ jobs", "Forget this Mac’s enrolment…", "HQ job agents"]) { assert.ok(menu.includes(words), words); assert.ok(text.includes(words), words); }
  assert.ok(connector.setup && connector.unlink);
});
test("only the script's address is open, POST only, and it fails closed", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { THREADFLO_HOSTED_HQ: "1", VERCEL_ENV: "preview", SATVASEEKR_APP_ENV: "staging", THREADFLO_HQ_SUPABASE_REF: "abcdefghijklmnopqrst", NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", THREADFLO_ENGINEERING_ORIGIN: "https://hq.example.test" });
  try {
    const { middleware } = await import("../middleware"), { NextRequest } = await import("next/server"), route = await import("../app/api/internal/hq-mail/gmail/route");
    const call = (path: string, method: string, host = "hq.example.test") => middleware(new NextRequest("https://hq.example.test" + path, { method, headers: { host } }));
    const path = "/api/internal/hq-mail/gmail", passed = (response: Response) => response.headers.get("x-middleware-next") === "1";
    assert.ok(passed(await call(path, "POST"))); for (const method of ["GET", "PUT", "DELETE"]) assert.equal((await call(path, method)).status, 404);
    assert.equal((await call(path + "/x", "POST")).status, 404); assert.equal((await call(path, "POST", "elsewhere.example.test")).status, 404);
    assert.ok(!passed(await call("/api/internal/hq-worker/mail", "GET")));
    const post = (host: string) => route.POST(new NextRequest("https://hq.example.test" + path, { method: "POST", headers: { host, authorization: "Bearer " + key }, body: "{}" }));
    assert.equal((await post("elsewhere.example.test")).status, 404); delete process.env.THREADFLO_HQ_DATABASE_URL; assert.equal((await post("hq.example.test")).status, 503);
  } finally { for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]; Object.assign(process.env, saved); }
});
