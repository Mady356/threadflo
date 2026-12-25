import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Pool } from "pg";
import { answerSlackEvent, linkedGoals, mentionsIn, readSlackEvent, screenSlackName, screenSlackText, slackApi, slackConfig, slackMissing,
  slackPermalink, slackVariables, textLimit, verifySlackSignature, type MatchItem, type SlackConfig } from "../lib/living-map/hq-slack";
import { isUnfiled, readSlackView, slackBoundary, slackFiledText, slackPlain, slackStateText } from "../lib/living-map/hq-slack-view";
import { slackNotice, type NoticeJob, type WorkerNotice } from "../lib/living-map/hq-notify";
import { slackFileLimits, slackFileReader, storeSlackFiles, type SlackFileRead, type StoreDeps } from "../lib/living-map/hq-files-slack";
import { forgetFilesStored } from "../lib/living-map/hq-files";
import { StorageFailure, type FilesStorage } from "../lib/living-map/hq-files-storage";
import { fileLimits, slackCategory, slackTitle, storeRequest } from "../lib/living-map/hq-files-view";
import { pictureLimits, pictureReader } from "../lib/living-map/hq-picture";
import { heardMessage, plainWords, type PlansDeps } from "../lib/living-map/hq-slack-plans";

// Offline. No database, no network and no real Slack: every secret here is made for the test and thrown away, and
// Slack's Web API is a local fake.
const origin = "https://hq.example.test";
const env = () => ({ THREADFLO_HQ_SLACK_BOT_TOKEN: "xoxb-" + randomBytes(12).toString("hex"), THREADFLO_HQ_SLACK_SIGNING_SECRET: randomBytes(16).toString("hex"),
  THREADFLO_HQ_SLACK_CHANNEL_ID: "C0HQFOUNDERS", THREADFLO_HQ_SLACK_TEAM_ID: "T0THREADFLO" });
const config = slackConfig(env(), origin)!;
const sign = (secret: string, timestamp: string, raw: string) => "v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${raw}`).digest("hex");
const now = Date.UTC(2026, 11, 21, 10, 0, 0);
const seconds = String(Math.floor(now / 1000));
const message = (event: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ type: "event_callback", team_id: config.team,
  event_id: "Ev" + randomBytes(5).toString("hex").toUpperCase(), event: { type: "message", channel: config.channel, channel_type: "channel",
    user: "U0MADY", ts: "1766311200.000100", text: "hello", ...event }, ...over });

test("Slack is used only with all four settings, each well formed, and never says a value", () => {
  assert.ok(config);
  assert.deepEqual(slackMissing({}), [...slackVariables]);
  assert.equal(slackConfig({}, origin), null);
  for (const name of slackVariables) {
    const partial = { ...env(), [name]: "" };
    assert.equal(slackConfig(partial, origin), null, name);
    assert.deepEqual(slackMissing(partial), [name]);
  }
  // A user token, a private channel, a short secret and an enterprise id are refused.
  for (const [name, value] of [["THREADFLO_HQ_SLACK_BOT_TOKEN", "xoxp-123456789012"], ["THREADFLO_HQ_SLACK_CHANNEL_ID", "G0PRIVATE1"],
    ["THREADFLO_HQ_SLACK_SIGNING_SECRET", "abc"], ["THREADFLO_HQ_SLACK_TEAM_ID", "E0ENTERPRISE"]]) {
    assert.equal(slackConfig({ ...env(), [name]: value }, origin), null, name);
  }
  assert.equal(slackConfig(env(), "http://hq.example.test"), null);
  const secrets = env();
  const text = slackStateText({ state: "unset", missing: slackMissing({ ...secrets, THREADFLO_HQ_SLACK_BOT_TOKEN: "" }) });
  assert.match(text, /THREADFLO_HQ_SLACK_BOT_TOKEN/);
  assert.ok(!text.includes(secrets.THREADFLO_HQ_SLACK_SIGNING_SECRET));
  assert.match(slackStateText({ state: "unstored", missing: [] }), /migration 005/);
});

test("every request must carry Slack's v0 signature over its exact bytes, made in the last five minutes", () => {
  const raw = JSON.stringify(message({}));
  const good = sign(config.signingSecret, seconds, raw);
  assert.equal(verifySlackSignature(config.signingSecret, seconds, good, raw, now), "ok");
  // One byte changed, another secret, an upper-case or truncated signature, or no signature at all.
  assert.equal(verifySlackSignature(config.signingSecret, seconds, good, raw.replace("hello", "hellp"), now), "bad");
  assert.equal(verifySlackSignature(randomBytes(16).toString("hex"), seconds, good, raw, now), "bad");
  assert.equal(verifySlackSignature(config.signingSecret, seconds, good.toUpperCase(), raw, now), "bad");
  assert.equal(verifySlackSignature(config.signingSecret, seconds, good.slice(0, -2), raw, now), "bad");
  assert.equal(verifySlackSignature(config.signingSecret, seconds, "v1=" + good.slice(3), raw, now), "bad");
  assert.equal(verifySlackSignature(config.signingSecret, null, good, raw, now), "missing");
  assert.equal(verifySlackSignature(config.signingSecret, seconds, null, raw, now), "missing");
  // The timestamp is signed too: moving it breaks the signature.
  assert.equal(verifySlackSignature(config.signingSecret, String(Number(seconds) + 1), good, raw, now), "bad");
  // A recorded request replayed later is stale, even with its original, valid signature.
  const old = String(Number(seconds) - 301);
  assert.equal(verifySlackSignature(config.signingSecret, old, sign(config.signingSecret, old, raw), raw, now), "stale");
  const early = String(Number(seconds) + 301);
  assert.equal(verifySlackSignature(config.signingSecret, early, sign(config.signingSecret, early, raw), raw, now), "stale");
  const edge = String(Number(seconds) - 300);
  assert.equal(verifySlackSignature(config.signingSecret, edge, sign(config.signingSecret, edge, raw), raw, now), "ok");
  assert.equal(verifySlackSignature(config.signingSecret, "12.5", good, raw, now), "bad");
});

test("only a person's message in the configured public channel of the configured workspace is kept", () => {
  const kept = readSlackEvent(message({ thread_ts: "1766311100.000200" }), config);
  assert.deepEqual({ ...kept, eventId: undefined }, { kind: "message", eventId: undefined, channel: config.channel, ts: "1766311200.000100",
    threadTs: "1766311100.000200", user: "U0MADY", text: "hello", files: false, bot: null });
  // The parent of a thread carries its own ts as thread_ts: it is not a reply.
  assert.equal((readSlackEvent(message({ thread_ts: "1766311200.000100" }), config) as { threadTs: string | null }).threadTs, null);
  assert.deepEqual(readSlackEvent({ type: "url_verification", challenge: "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P" }, config),
    { kind: "challenge", challenge: "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P" });
  const ignored = (body: unknown) => { const event = readSlackEvent(body, config); return event.kind === "ignore" ? event.reason : event.kind; };
  assert.equal(ignored({ type: "url_verification", challenge: "<script>" }), "bad_challenge");
  assert.equal(ignored(message({}, { team_id: "T0SOMEONEELSE" })), "team");
  assert.equal(ignored(message({ channel: "C0OTHER123" })), "channel");
  assert.equal(ignored(message({ channel_type: "im" })), "channel");
  assert.equal(ignored(message({ channel_type: "group" })), "channel");
  assert.equal(ignored(message({ bot_id: "B0HQ" })), "bot");
  assert.equal(ignored(message({ subtype: "bot_message" })), "bot");
  assert.equal(ignored(message({ app_id: "A0OTHER" })), "bot");
  for (const subtype of ["channel_join", "channel_topic", "message_deleted", "thread_broadcast", "me_message"]) assert.equal(ignored(message({ subtype })), "subtype");
  assert.equal(ignored(message({ user: "not a user" })), "shape");
  assert.equal(ignored(message({}, { event_id: "x" })), "shape");
  assert.equal(ignored(message({ type: "reaction_added" })), "event");
  assert.equal(ignored({ type: "app_rate_limited" }), "type");
  assert.equal(ignored(null), "not_json");
  // Files are noted and never fetched.
  assert.equal((readSlackEvent(message({ subtype: "file_share", files: [{ id: "F1", url_private: "https://files.slack.com/x" }] }), config) as { files: boolean }).files, true);
  // A simple edit is kept as an edit. An edit to a bot's post, or to anything but a plain message, is ignored.
  const edited = { user: "U0MADY", ts: "1766311200.000100", text: "hello again", edited: { user: "U0MADY", ts: "1766311300.000000" } };
  const edit = readSlackEvent(message({ subtype: "message_changed", user: undefined, message: edited }), config);
  assert.equal(edit.kind, "edit");
  // A reply added under a message, or a link preview, is a message_changed without `edited`: not an edit.
  assert.equal(ignored(message({ subtype: "message_changed", user: undefined, message: { ...edited, edited: undefined, reply_count: 1 } })), "not_an_edit");
  assert.equal(ignored(message({ subtype: "message_changed", message: { ...edited, bot_id: "B0HQ" } })), "edit");
  assert.equal(ignored(message({ subtype: "message_changed", message: { ...edited, subtype: "tombstone" } })), "edit");
});

test("what HQ keeps of a message is bounded, and private-looking text is withheld", () => {
  assert.deepEqual(screenSlackText("Purchase is slow today"), { text: "Purchase is slow today", withheld: false });
  for (const leak of ["see /Users/mady/threadflo/.env", "key sk-" + "a".repeat(30), "token eyJhbGciOiJIUzI1NiJ9.payload", "/home/advik/x", "/tmp/notes"]) {
    assert.deepEqual(screenSlackText(leak), { text: null, withheld: true }, leak);
  }
  const long = screenSlackText("x".repeat(textLimit + 500)).text!;
  assert.equal(long.length, textLimit);
  assert.ok(long.endsWith("…"));
  assert.equal(screenSlackText("a\u202eb\u0000c\nnew line").text, "a b c\nnew line");
  assert.equal(screenSlackName("  Mady  "), "Mady");
  assert.equal(screenSlackName("/Users/mady"), null);
  assert.equal(screenSlackName(42), null);
  assert.equal(slackPermalink("C0HQFOUNDERS", "1766311200.000100"), "https://slack.com/archives/C0HQFOUNDERS/p1766311200000100");
});

test("a message is filed under a job or an item only when it clearly names one, and the reason is kept", () => {
  const items: MatchItem[] = [
    { id: "module:purchase", names: ["Purchase"] }, { id: "module:sales", names: ["Sales"] }, { id: "workflow:intelligence.ask", names: ["Ask"] },
    { id: "workflow:purchase.orders", names: ["Purchase Orders"] }, { id: "workflow:sales.orders", names: ["Sales Orders"] },
    { id: "step:production.stock-order", names: ["For stock"] }, { id: "agent:product-stock", names: ["Product & Stock"] },
    { id: "workflow:purchase.inward", names: ["Post purchase inward", "Receive stock"] },
  ];
  const goal = randomUUID(), other = randomUUID();
  const about = (text: string, thread: string | null = null) => mentionsIn(text, items, origin, thread);
  assert.deepEqual(about("module:purchase feels slow on the phone"), { goal: null, component: "module:purchase", reasons: ["names module:purchase"] });
  assert.deepEqual(about("Can we look at Purchase Orders again?"), { goal: null, component: "workflow:purchase.orders", reasons: ["names “Purchase Orders”"] });
  assert.equal(about("receive   STOCK is confusing").component, "workflow:purchase.inward");
  assert.equal(about("Product & Stock agent idea").component, "agent:product-stock");
  // Everyday single words and filler names never file a message.
  for (const text of ["Sales were good today", "ask Advik", "We made more for stock this week", "purchase something"]) assert.equal(about(text).component, null, text);
  // Two different items: neither. An id that is not on the map: nothing. An id inside an address: nothing.
  assert.equal(about("module:purchase vs module:sales").component, null);
  assert.equal(about("Purchase Orders and Sales Orders").component, null);
  assert.equal(about("module:unknown is broken").component, null);
  assert.equal(about("see https://example.com/module:purchase").component, null);
  // The same item twice is one mention.
  assert.equal(about("module:purchase, again module:purchase").component, "module:purchase");
  // A link to a job on this HQ, as Slack writes it.
  const link = `<${origin}/internal/control-room/map?area=work&amp;job=${goal}|the job>`;
  assert.deepEqual(about("look at " + link), { goal, component: null, reasons: ["links to this job"] });
  assert.deepEqual(linkedGoals(link, origin), [goal]);
  assert.deepEqual(linkedGoals(`<https://evil.example/internal/control-room/map?area=work&amp;job=${goal}>`, origin), []);
  assert.equal(about(link + " " + link.replace(goal, other)).goal, null);
  // A reply in the thread of HQ's own post wins over a link, and an item can be named as well.
  assert.deepEqual(about("module:purchase " + link.replace(goal, other), goal),
    { goal, component: "module:purchase", reasons: ["is a reply to HQ’s post about this job", "names module:purchase"] });
  assert.equal(slackFiledText({ filedBy: "auto", reason: "names module:purchase" }), "Filed here because it names module:purchase");
  assert.equal(slackFiledText({ filedBy: "founder", reason: null }), "Attached by a founder");
  assert.equal(slackFiledText({ filedBy: null, reason: null }), "");
  assert.ok(isUnfiled({ component: null, goal: null }));
});

test("HQ's post is a fixed title, the screened job title and a link to the job, and nothing else", () => {
  const goal = randomUUID();
  const job: NoticeJob = { goal, kind: "handoff", title: "Receive 28 of 30 pieces <b>&", mac: "Advik's MacBook", macOwner: randomUUID(), anyDevice: false };
  const post = (notice: WorkerNotice, over: Partial<NoticeJob> = {}, titled = true) => slackNotice(notice, { ...job, ...over }, origin, { titled });
  const plan = post({ kind: "plan_ready", goal, key: "a".repeat(64) });
  assert.deepEqual(plan, { text: "Plan to approve: Receive 28 of 30 pieces &lt;b&gt;&amp;", unfurl_links: false, unfurl_media: false,
    blocks: [{ type: "section", text: { type: "mrkdwn",
      text: `*Plan to approve*\nReceive 28 of 30 pieces &lt;b&gt;&amp;\n<${origin}/internal/control-room/map?area=work&amp;job=${goal}|Open in HQ>` } }] });
  // No Mac name in the channel, for any notice.
  const confirm = post({ kind: "confirm", goal, key: "b".repeat(64), actor: randomUUID() });
  assert.match(confirm.text, /^Confirm on a Mac: /);
  for (const notice of [{ kind: "failed", goal, key: "3", reason: "provider_exhausted" }, { kind: "failed", goal, key: "4", reason: "mac_declined" },
    { kind: "result", goal, key: "5" }] as WorkerNotice[]) assert.ok(!JSON.stringify(post(notice)).includes("MacBook"));
  assert.match(post({ kind: "failed", goal, key: "3", reason: "provider_exhausted" }).text, /^Out of tokens · job stopped: /);
  assert.match(post({ kind: "result", goal, key: "5" }, { kind: "assess" }).text, /^Verdict ready: /);
  assert.match(post({ kind: "result", goal, key: "5" }, { kind: "steward" }).text, /^Report ready: /);
  // A title that looks like a path or a key, or a handoff not every founder can read, is not named.
  assert.equal(post({ kind: "result", goal, key: "6" }, { title: "Fix /Users/mady/x and sk-" + "a".repeat(30) }).text, "Result ready: An HQ job");
  assert.equal(post({ kind: "result", goal, key: "6" }, {}, false).text, "Result ready: An HQ job");
  // Mentions cannot be smuggled in: < and > are escaped, so <!channel> is just text.
  assert.ok(!JSON.stringify(post({ kind: "result", goal, key: "7" }, { title: "<!channel> look" })).includes("<!channel>"));
});

test("HQ calls only chat.postMessage and users.info, with the bot token, and gives up quietly", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let answer: () => Promise<Response> = async () => new Response(JSON.stringify({ ok: true, ts: "1766311200.000300", channel: config.channel }), { status: 200 });
  const fake = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return answer(); }) as unknown as typeof fetch;
  const send = slackApi(config, { send: fake, base: "http://127.0.0.1:9/fake-slack/" });
  assert.deepEqual(await send("chat.postMessage", { channel: config.channel, text: "x" }), { ok: true, ts: "1766311200.000300", channel: config.channel });
  assert.equal(calls[0].url, "http://127.0.0.1:9/fake-slack/chat.postMessage");
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer " + config.token);
  assert.equal(calls[0].init.redirect, "error");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { channel: config.channel, text: "x" });
  await send("users.info", { user: "U0MADY" });
  assert.equal(String(calls[1].init.body), "user=U0MADY");
  // Any other method is refused before anything is sent.
  assert.equal(await send("conversations.history" as "users.info", {}), null);
  assert.equal(calls.length, 2);
  answer = async () => new Response(JSON.stringify({ ok: false, error: "not_in_channel" }), { status: 200 });
  assert.equal(await send("chat.postMessage", {}), null);
  answer = async () => new Response("down", { status: 500 });
  assert.equal(await send("chat.postMessage", {}), null);
  answer = async () => { throw new Error("network"); };
  assert.equal(await send("chat.postMessage", {}), null);
  // A Slack that never answers is given up on.
  const slow = slackApi(config, { send: ((_url: string, init: RequestInit) => new Promise((_resolve, reject) =>
    init.signal!.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch, timeoutMs: 50 });
  // AbortSignal.timeout does not keep the process alive on its own.
  const awake = setTimeout(() => undefined, 5000);
  assert.equal(await slow("chat.postMessage", {}), null);
  clearTimeout(awake);
});

test("an unsigned, stale or oversized request never reaches the database; the challenge is answered", async () => {
  const untouchable = new Proxy({}, { get: () => { throw new Error("database touched"); } }) as unknown as Pool;
  const later = () => { throw new Error("nothing to do later"); };
  const options = { items: () => [], now, later };
  const raw = JSON.stringify(message({}));
  assert.equal((await answerSlackEvent(untouchable, config, raw, { timestamp: seconds, signature: null }, options)).status, 401);
  assert.equal((await answerSlackEvent(untouchable, config, raw, { timestamp: seconds, signature: sign("0".repeat(32), seconds, raw) }, options)).status, 401);
  const old = String(Number(seconds) - 600);
  assert.deepEqual(await answerSlackEvent(untouchable, config, raw, { timestamp: old, signature: sign(config.signingSecret, old, raw) }, options),
    { status: 401, body: { error: "signature_stale" } });
  const big = " ".repeat(70000);
  assert.equal((await answerSlackEvent(untouchable, config, big, { timestamp: seconds, signature: sign(config.signingSecret, seconds, big) }, options)).status, 413);
  const challenge = JSON.stringify({ token: "legacy", challenge: "abc123", type: "url_verification" });
  assert.deepEqual(await answerSlackEvent(untouchable, config, challenge, { timestamp: seconds, signature: sign(config.signingSecret, seconds, challenge) }, options),
    { status: 200, body: { challenge: "abc123" } });
  const bot = JSON.stringify(message({ bot_id: "B0HQ" }));
  assert.deepEqual(await answerSlackEvent(untouchable, config, bot, { timestamp: seconds, signature: sign(config.signingSecret, seconds, bot) }, options),
    { status: 200, body: { ok: true, ignored: "bot" } });
  const notJson = "{";
  assert.equal((await answerSlackEvent(untouchable, config, notJson, { timestamp: seconds, signature: sign(config.signingSecret, seconds, notJson) }, options)).status, 400);
});

test("the page shows Slack text as plain words and says what Slack cannot do", () => {
  assert.equal(slackPlain("see <https://hq.example.test/x?a=1&amp;b=2|the job> &lt;b&gt; <@U0MADY> <#C0HQ|founders> <!here>"),
    "see the job (https://hq.example.test/x?a=1&b=2) <b> @U0MADY #founders @here");
  assert.equal(slackPlain("<https://example.com>"), "https://example.com");
  assert.match(slackBoundary, /HQ does nothing with these messages.*only with its button/);
  assert.match(slackBoundary, /HQ does nothing with these messages/);
  assert.deepEqual(readSlackView(undefined), { state: "unset", missing: [], channelUrl: null, messages: [] });
  assert.equal(readSlackView({ state: "ready", channelUrl: "javascript:alert(1)", messages: [] }).channelUrl, null);
});

test("only the Slack events route goes without a founder session, only on the HQ host, and only by POST", async () => {
  const saved = { ...process.env };
  const ref = "abcdefghijklmnopqrst";
  Object.assign(process.env, { THREADFLO_HOSTED_HQ: "1", VERCEL_ENV: "preview", SATVASEEKR_APP_ENV: "staging", THREADFLO_HQ_SUPABASE_REF: ref,
    NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`, THREADFLO_ENGINEERING_ORIGIN: origin });
  for (const name of ["NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN", "SUPABASE_SERVICE_ROLE_KEY", "THREADFLO_ENGINEERING_STATE_DIR", "THREADFLO_HQ_INTEGRATION_PILOT",
    "THREADFLO_HQ_CHATGPT_READER", "THREADFLO_BRAIN_MODE", "THREADFLO_SCOPED_CLIENTS"]) delete process.env[name];
  try {
    const { middleware } = await import("../middleware");
    const { NextRequest } = await import("next/server");
    const call = (path: string, method = "POST", host = "hq.example.test") =>
      middleware(new NextRequest(origin + path, { method, headers: { host } }));
    const passed = (response: Response) => response.headers.get("x-middleware-next") === "1";
    assert.ok(passed(await call("/api/internal/hq-slack/events")));
    assert.equal((await call("/api/internal/hq-slack/events", "GET")).status, 404);
    assert.equal((await call("/api/internal/hq-slack/events", "POST", "elsewhere.example.test")).status, 404);
    for (const path of ["/api/internal/hq-slack/events/", "/api/internal/hq-slack/events/x", "/api/internal/hq-slack/founder", "/api/internal/hq-slack"]) {
      assert.equal((await call(path)).status, 404, path);
    }
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("no Slack secret or address is written in the code; the setup guide names every setting and scope", () => {
  const files: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else files.push(path); } };
  for (const dir of ["lib/living-map", "app/api/internal/hq-slack", "app/internal/control-room/map"]) walk(new URL("../" + dir, import.meta.url).pathname);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    assert.ok(!/xox[abpr]-[A-Za-z0-9]{6,}/.test(text), file);
    assert.ok(!/hooks\.slack\.com/.test(text), file);
  }
  const lib = readFileSync(new URL("../lib/living-map/hq-slack.ts", import.meta.url), "utf8");
  assert.deepEqual([...new Set(lib.match(/THREADFLO_HQ_SLACK_[A-Z_]+/g))].sort(), [...slackVariables].sort());
  assert.deepEqual([...new Set(lib.match(/https:\/\/slack\.com\/[a-z_]+/g))].sort(), ["https://slack.com/api", "https://slack.com/app_redirect", "https://slack.com/archives"]);
  const guide = readFileSync(new URL("../docs/architecture/hq-slack.md", import.meta.url), "utf8");
  for (const name of slackVariables) assert.ok(guide.includes(name), name);
  for (const scope of ["chat:write", "channels:history", "users:read", "message.channels", "/api/internal/hq-slack/events", "005_slack.sql", "Preview"]) {
    assert.ok(guide.includes(scope), scope);
  }
  // 003 and 004 are untouched by this feature; 005 only adds.
  const migration = readFileSync(new URL("../supabase/hq/005_slack.sql", import.meta.url), "utf8");
  assert.ok(!/\b(drop table|alter table threadflo_hq\.(worker|push|ledger)|truncate|delete from)\b/i.test(migration));
  assert.equal([...migration.matchAll(/create table (?!if not exists)/gi)].length, 0);
});

// ------------------------------------------------------------------ "Store this" (docs/architecture/hq-files.md)

test("store or save after the mention stores the files; any other words are a task, as before", () => {
  const bot = "U0HQBOT";
  const asked = (text: string) => storeRequest(plainWords(text, bot))?.rest ?? null;
  assert.equal(asked("<@U0HQBOT> store Meera Textiles bill for November"), "Meera Textiles bill for November");
  assert.equal(asked("<@U0HQBOT> Save this: karigar slip, Lakshmi"), "karigar slip, Lakshmi");
  assert.equal(asked("<@U0HQBOT>   STORE these"), "");
  assert.equal(asked("<@U0HQBOT> save"), "");
  assert.equal(asked("<@U0HQBOT> save: pitch deck v3"), "pitch deck v3");
  assert.equal(asked("store it under company <@U0HQBOT>"), "under company");
  for (const text of ["<@U0HQBOT> this button is cut off", "<@U0HQBOT>", "<@U0HQBOT> please store this", "<@U0HQBOT> stored bills look wrong", "<@U0HQBOT> files are missing on the purchase screen",
    "<@U0HQBOT> keeper list is empty", "<@U0HQBOT> file a bug: the total is wrong", "<@U0HQBOT> keep the button blue", "<@U0HQBOT> saves fail on the sales screen", "<@U0HQBOT> fix the store page", "<@U0HQBOT> file-upload button is broken", "<@U0HQBOT> cloud: store the report"]) {
    assert.equal(asked(text), null, text);
  }
  // The files of a signed message: Slack's ids only, each once, kept by Slack itself, twenty at most.
  const event = (files: unknown) => readSlackEvent(message({ subtype: "file_share", text: "<@U0HQBOT> store", files }), config) as { fileIds?: string[]; files: boolean };
  assert.deepEqual(event([{ id: "F0BILLNOV01", name: "x.pdf", url_private: "https://files.slack.com/x" }, { id: "F0BILLNOV01" }, { id: "F0SLIP00002" }]).fileIds, ["F0BILLNOV01", "F0SLIP00002"]);
  assert.deepEqual(Object.keys(event([{ id: "F0BILLNOV01", name: "x.pdf", url_private: "https://files.slack.com/x" }])).filter(key => /file/i.test(key)).sort(), ["fileIds", "files"]);
  assert.equal(event([{ id: "F0DRIVE0001", is_external: true }, { id: "not an id" }, "F0BILLNOV01", null]).fileIds, undefined);
  assert.equal(event(Array.from({ length: 30 }, (_value, index) => ({ id: "F0MANY" + String(index).padStart(4, "0") }))).fileIds!.length, 20);
  assert.equal((readSlackEvent(message({ text: "hello" }), config) as { fileIds?: string[] }).fileIds, undefined);
});

test("the category comes from the message: one named outright wins, else everyday words, else Other", () => {
  for (const [words, category] of [
    ["Meera Textiles bill for November", "supplier-bills"], ["invoice from the zari supplier", "supplier-bills"], ["purchase order to Meera Textiles", "supplier-bills"],
    ["sales invoice 114", "sales-documents"], ["Diwali sale summary", "sales-documents"], ["order from Ananya Boutique", "sales-documents"],
    ["karigar slip, Lakshmi", "job-work"], ["job work bill for embroidery", "job-work"], ["dyeing slips", "job-work"],
    ["photo of the new lehenga", "product-photos"], ["product pictures", "product-photos"],
    ["stock register, October", "stock-reports"], ["month end report", "stock-reports"],
    ["pitch deck v3", "pitch"], ["investor update", "pitch"],
    ["screenshot of the purchase screen", "screens"], ["figma export", "screens"], ["new design for the bill print", "supplier-bills"], ["home screen design", "screens"],
    ["shop visit notes", "merchant-notes"], ["questionnaire answers", "merchant-notes"], ["user research", "merchant-notes"],
    ["founders agreement", "company"], ["GST registration", "company"], ["legal opinion", "company"],
    ["", "other"], ["the thing from yesterday", "other"], ["billing address list", "other"],
    // Named outright: the id, the full name, or one word after as, under, in or category.
    ["Meera Textiles bill under company", "company"], ["sales invoice as other", "other"], ["photo in pitch", "pitch"], ["this bill, category: stock-reports", "stock-reports"],
    ["supplier bill in Company and legal", "company"], ["karigar slip merchant-notes", "merchant-notes"], ["the pitch deck under Screenshots and designs", "screens"],
    ["invoice as Sales invoices and orders", "sales-documents"], ["the other bill", "supplier-bills"], ["company registration", "company"],
  ] as const) assert.equal(slackCategory(words), category, words);
  // The title: the founder's words, else the file's name; with several files the name is added. Never one that looks like a secret.
  assert.equal(slackTitle("Meera Textiles bill for November", "scan0012.pdf", false), "Meera Textiles bill for November");
  assert.equal(slackTitle("Meera Textiles bills", "nov_page_1.pdf", true), "Meera Textiles bills · nov page 1");
  assert.equal(slackTitle("", "karigar_slip_lakshmi.jpg", false), "karigar slip lakshmi");
  assert.equal(slackTitle("", "IMG_4821.jpg", true), "IMG 4821");
  assert.equal(slackTitle("", randomBytes(16).toString("hex") + ".pdf", false), "File from Slack");
  assert.equal(slackTitle("the November bills", randomBytes(16).toString("hex") + ".pdf", true), "the November bills");
  const long = slackTitle("x".repeat(300), "a.pdf", true);
  assert.ok(long.length <= fileLimits.title, String(long.length));
});

const founder = randomUUID();
const mapItems: MatchItem[] = [{ id: "module:purchase", names: ["Purchase", "Purchase Orders"] }];
const pdf = (size = 2048) => Buffer.concat([Buffer.from("%PDF-1.7 made up "), Buffer.alloc(Math.max(0, size - 17), 0x20)]);
function bucket() {
  const kept = new Map<string, Buffer>(), rows: Record<string, unknown>[] = [];
  const db = { async query(sql: string, params: unknown[] = []) {
    if (sql.includes("to_regclass")) return { rows: [{ found: true }], rowCount: 1 };
    if (sql.includes("WHERE slack_file=$1")) return { rows: [], rowCount: rows.some(row => row.slackFile === params[0]) ? 1 : 0 };
    if (sql.includes("INSERT INTO threadflo_hq.files")) {
      const [id, category, title, component, name, mime, bytes, sha256, path, slackFile, permalink, by] = params;
      if (rows.some(row => row.slackFile === slackFile)) return { rows: [], rowCount: 0 };
      rows.push({ id, category, title, component, name, mime, bytes, sha256, path, slackFile, permalink, by });
      return { rows: [], rowCount: 1 };
    }
    throw new Error("the fake database does not know this");
  } } as unknown as Pool;
  const storage: FilesStorage = { signUpload: async () => { throw new Error("not for Slack"); }, info: async () => null, signDownload: async () => { throw new Error("not for Slack"); },
    upload: async (path, bytes) => { kept.set(path, Buffer.from(bytes)); }, remove: async path => { kept.delete(path); } };
  return { db, storage, kept, rows };
}
const reading = (files: Record<string, { name: string; type?: string; bytes: Buffer } | { problem: "scope" | "unavailable" | "too_big" | "empty"; name?: string }>) => {
  const asked: string[] = [];
  const read: SlackFileRead = async file => { asked.push(file); return files[file] ?? { problem: "unavailable" }; };
  return { read, asked };
};
const storeDeps = (over: Partial<StoreDeps>): StoreDeps => ({ config, storage: null, missing: [], read: async () => ({ problem: "unavailable" }), match: mapItems, ...over });

test("HQ stores each file of a store message once, under one category, and says so in one reply", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const { db, storage, kept, rows } = bucket();
  const { read, asked } = reading({ F0BILLNOV01: { name: "meera_nov.pdf", type: "application/pdf", bytes: pdf() }, F0SLIP00002: { name: "IMG_4821.jpg", type: "image/jpeg", bytes: pdf(900) },
    F0HUGE00003: { problem: "too_big", name: "all-bills.zip" }, F0PAGE00004: { name: "export.html", type: "text/html", bytes: pdf(300) } });
  const input = { files: ["F0BILLNOV01", "F0SLIP00002", "F0HUGE00003", "F0PAGE00004", "F0BILLNOV01"], rest: "Meera Textiles bills for module:purchase", founder, ts: "1766311200.000100" };
  const first = await storeSlackFiles(db, input, storeDeps({ storage, read }));
  assert.equal(first.stored, 3);
  assert.deepEqual(asked, ["F0BILLNOV01", "F0SLIP00002", "F0HUGE00003", "F0PAGE00004"]);
  assert.deepEqual(rows.map(row => [row.category, row.title, row.name, row.mime, row.bytes, row.component, row.slackFile, row.by, row.permalink]), [
    ["supplier-bills", "Meera Textiles bills for module:purchase · meera nov", "meera_nov.pdf", "application/pdf", 2048, "module:purchase", "F0BILLNOV01", founder, slackPermalink(config.channel, input.ts)],
    // A camera's name looks like a password to the screen: the title is kept as its name. An HTML page is plain bytes.
    ["supplier-bills", "Meera Textiles bills for module:purchase · IMG 4821", "Meera Textiles bills for module:purchase · IMG 4821.jpg", "image/jpeg", 900, "module:purchase", "F0SLIP00002", founder, slackPermalink(config.channel, input.ts)],
    ["supplier-bills", "Meera Textiles bills for module:purchase · export", "export.html", "application/octet-stream", 300, "module:purchase", "F0PAGE00004", founder, slackPermalink(config.channel, input.ts)]]);
  for (const row of rows) {
    assert.match(String(row.path), new RegExp(`^supplier-bills/\\d{4}/${row.id}-[A-Za-z0-9._-]+$`));
    assert.match(String(row.sha256), /^[0-9a-f]{64}$/);
    assert.ok(kept.has(String(row.path)));
  }
  assert.equal(kept.size, 3);
  assert.equal(first.text, ["Stored 3 files in HQ under *Supplier bills*:", "• “Meera Textiles bills for module:purchase · meera nov” (meera_nov.pdf, 2 KB)",
    "• “Meera Textiles bills for module:purchase · IMG 4821” (Meera Textiles bills for module:purchase · IMG 4821.jpg, 900 bytes)",
    "• “Meera Textiles bills for module:purchase · export” (export.html, 300 bytes)", "Not stored:", "• all-bills.zip: it is larger than 50 MB. HQ stores files up to 50 MB.",
    `<${origin}/internal/control-room/map?area=logistics#logistics-documents|Open Documents in HQ>`].join("\n"));

  // The same message again (a retried event that slipped through, or the same files re-shared): nothing is read or stored twice.
  asked.length = 0;
  const again = await storeSlackFiles(db, { ...input, files: ["F0BILLNOV01", "F0SLIP00002"] }, storeDeps({ storage, read }));
  assert.deepEqual([again.stored, asked, rows.length, kept.size], [0, [], 3, 3]);
  assert.equal(again.text, "HQ stored nothing.\n• One file: it is already in HQ.\n• One file: it is already in HQ.");
  // Two requests at the same moment: the database keeps one row, and the loser's bytes are removed.
  const race = bucket();
  const racing = { ...race.db, query: async (sql: string, params?: unknown[]) => sql.includes("WHERE slack_file=$1") ? { rows: [], rowCount: 0 }
    : (race.db as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown> }).query(sql, params) } as unknown as Pool;
  const one = { ...input, files: ["F0BILLNOV01"] };
  assert.equal((await storeSlackFiles(racing, one, storeDeps({ storage: race.storage, read }))).stored, 1);
  const lost = await storeSlackFiles(racing, one, storeDeps({ storage: race.storage, read }));
  assert.deepEqual([lost.stored, race.rows.length, race.kept.size], [0, 1, 1]);
  assert.match(lost.text, /already in HQ/);

  // One file, in plain words.
  const single = bucket();
  const alone = await storeSlackFiles(single.db, { files: ["F0BILLNOV01"], rest: "", founder, ts: input.ts }, storeDeps({ storage: single.storage, read }));
  assert.equal(alone.text, `Stored in HQ under *Other*: “meera nov” (meera_nov.pdf, 2 KB).\n<${origin}/internal/control-room/map?area=logistics#logistics-documents|Open Documents in HQ>`);
});

test("at most ten files a message; a file that cannot be stored is named with the reason; nothing is stored before HQ is set up", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const errors = console.error; console.error = () => undefined; t.after(() => { console.error = errors; });
  const ids = Array.from({ length: 13 }, (_value, index) => "F0PAGE" + String(index).padStart(5, "0"));
  const all = Object.fromEntries(ids.map((id, index) => [id, { name: `page ${index + 1}.pdf`, bytes: pdf(100 + index) }]));
  const many = bucket(), { read, asked } = reading(all);
  const result = await storeSlackFiles(many.db, { files: ids, rest: "stock register", founder, ts: "1766311200.000100" }, storeDeps({ storage: many.storage, read }));
  assert.deepEqual([result.stored, asked.length, many.rows.length, many.kept.size], [10, 10, 10, 10]);
  assert.deepEqual(asked, ids.slice(0, 10));
  assert.match(result.text, /^Stored 10 files in HQ under \*Stock registers and reports\*:/);
  assert.match(result.text, /HQ stores at most 10 files from one message, so it left out 3\. Post them in another message\./);

  // Each reason, in words. A name that looks like a secret is not repeated in Slack.
  const mixed = bucket(), secretName = "Hunter2024!.pdf";
  const failing: FilesStorage = { ...mixed.storage, upload: async path => { if (path.includes("broken")) throw new StorageFailure("answer"); } };
  const outcome = await storeSlackFiles(mixed.db, { files: ["F0SCOPE0001", "F0GONE00002", "F0EMPTY0003", "F0BROKEN004", "F0SECRET005", "F0FINE00006"], rest: "", founder, ts: "1766311200.000100" },
    storeDeps({ storage: failing, read: reading({ F0SCOPE0001: { problem: "scope" }, F0EMPTY0003: { problem: "empty", name: "blank.pdf" }, F0BROKEN004: { name: "broken.pdf", bytes: pdf() },
      F0SECRET005: { problem: "too_big", name: secretName }, F0FINE00006: { name: "a <b> & c.pdf", bytes: pdf(64) } }).read }));
  assert.equal(outcome.stored, 1);
  assert.deepEqual(outcome.text.split("\n"), ["Stored in HQ under *Other*: “a &lt;b&gt; &amp; c” (a &lt;b&gt; &amp; c.pdf, 64 bytes).", "Not stored:",
    "• One file: HQ isn’t allowed to open files in Slack yet. In the Slack app’s settings, under OAuth & Permissions, add the bot scope files:read and reinstall the app.",
    "• One file: HQ couldn’t open it in Slack. Post it again.", "• blank.pdf: it is empty.", "• broken.pdf: HQ couldn’t reach its file storage. Post it again in a moment.",
    "• One file: it is larger than 50 MB. HQ stores files up to 50 MB.", `<${origin}/internal/control-room/map?area=logistics#logistics-documents|Open Documents in HQ>`]);
  assert.ok(!outcome.text.includes("Hunter"));
  assert.deepEqual([mixed.rows.length, mixed.kept.size], [1, 0]);

  // Out of time: what HQ did not get to is said, and nothing is half stored.
  const slow = bucket();
  let clock = 0;
  const late = await storeSlackFiles(slow.db, { files: ids.slice(0, 3), rest: "", founder, ts: "1766311200.000100" },
    storeDeps({ storage: slow.storage, read: async file => { clock += 30_000; return all[file]; }, now: () => clock }));
  assert.deepEqual([late.stored, slow.rows.length, slow.kept.size], [2, 2, 2]);
  assert.match(late.text, /• One file: HQ ran out of time before it got to it\. Post it again on its own\./);
  assert.equal(slackFileLimits.budgetMs, 45_000);

  // Not set up: says exactly what is missing; Slack is not asked for anything.
  const unset = bucket(), never = reading(all);
  assert.deepEqual(await storeSlackFiles(unset.db, { files: ids, rest: "", founder, ts: "1766311200.000100" }, storeDeps({ storage: null, missing: ["THREADFLO_HQ_FILES_URL", "THREADFLO_HQ_FILES_KEY"], read: never.read })),
    { stored: 0, text: "File storage isn’t set up on this HQ yet: the settings THREADFLO_HQ_FILES_URL and THREADFLO_HQ_FILES_KEY are missing or not in the right shape. Nothing was stored." });
  forgetFilesStored();
  const bare = { query: async () => ({ rows: [{ found: false }], rowCount: 1 }) } as unknown as Pool;
  assert.deepEqual(await storeSlackFiles(bare, { files: ids, rest: "", founder, ts: "1766311200.000100" }, storeDeps({ storage: unset.storage, read: never.read })),
    { stored: 0, text: "File storage isn’t set up on this HQ yet: its database is missing the files table (migration 018). Nothing was stored." });
  assert.deepEqual([never.asked, unset.rows, unset.kept.size], [[], [], 0]);
});

test("HQ reads a file from Slack with the bot token, from Slack's two addresses only, and only when it is what Slack says it is", async () => {
  const bytes = pdf(4096), signal = () => AbortSignal.timeout(5000);
  const info = (over: Record<string, unknown> = {}) => ({ ok: true, file: { id: "F0BILLNOV01", name: "meera_nov.pdf", title: "Meera", mimetype: "application/pdf", size: bytes.length, mode: "hosted",
    channels: [config.channel], url_private: "https://files.slack.com/files-pri/T0-F0/meera_nov.pdf", url_private_download: "https://files.slack.com/files-pri/T0-F0/download/meera_nov.pdf", ...over } });
  const slack = (answer: unknown, file: () => Response = () => new Response(bytes, { status: 200 })) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const send = (async (url: RequestInfo | URL, init?: RequestInit) => { calls.push({ url: String(url), init: init! }); return String(url).startsWith("https://slack.com/api/") ? Response.json(answer) : file(); }) as typeof fetch;
    return { calls, read: slackFileReader(config, { send }) };
  };
  const good = slack(info());
  const found = await good.read("F0BILLNOV01", signal());
  assert.ok("bytes" in found && found.bytes.equals(bytes));
  assert.deepEqual("bytes" in found && [found.name, found.type], ["meera_nov.pdf", "application/pdf"]);
  assert.deepEqual(good.calls.map(call => [call.url, call.init.method ?? "GET", call.init.redirect]), [["https://slack.com/api/files.info", "POST", "error"],
    ["https://files.slack.com/files-pri/T0-F0/download/meera_nov.pdf", "GET", "manual"]]);
  for (const call of good.calls) assert.equal((call.init.headers as Record<string, string>).authorization, "Bearer " + config.token);
  assert.equal(good.calls[0].init.body, "file=F0BILLNOV01");

  const problem = async (answer: unknown, file?: () => Response, id = "F0BILLNOV01") => { const made = slack(answer, file); const result = await made.read(id, signal()); return ["problem" in result ? result.problem : "read", made.calls.length]; };
  // Refused before the token goes anywhere but slack.com.
  assert.deepEqual(await problem(info(), undefined, "not a file"), ["unavailable", 0]);
  assert.deepEqual(await problem({ ok: false, error: "missing_scope" }), ["scope", 1]);
  assert.deepEqual(await problem({ ok: false, error: "file_not_found" }), ["unavailable", 1]);
  assert.deepEqual(await problem(info({ id: "F0SOMEONE99" })), ["unavailable", 1]);
  assert.deepEqual(await problem(info({ is_external: true })), ["unavailable", 1]);
  assert.deepEqual(await problem(info({ mode: "snippet" })), ["unavailable", 1]);
  assert.deepEqual(await problem(info({ channels: ["C0OTHER123"] })), ["unavailable", 1]);
  assert.deepEqual(await problem(info({ size: fileLimits.bytes + 1 })), ["too_big", 1]);
  assert.deepEqual(await problem(info({ size: 0 })), ["empty", 1]);
  for (const address of ["https://files.slack.com.example.test/x", "http://files.slack.com/x", "https://slack-files.com/x", "https://user:pass@files.slack.com/x", "https://files.slack.com:8443/x", undefined]) {
    assert.deepEqual(await problem(info({ url_private: address, url_private_download: address })), ["unavailable", 1], String(address));
  }
  // A redirect (Slack's sign-in page) is not followed, and a page of another size is never stored as the file.
  assert.deepEqual(await problem(info(), () => new Response(null, { status: 302, headers: { location: "https://example.test/signin" } })), ["unavailable", 2]);
  assert.deepEqual(await problem(info(), () => new Response("<html>Sign in to Slack</html>", { status: 200 })), ["unavailable", 2]);
  assert.deepEqual(await problem(info(), () => new Response(null, { status: 404 })), ["unavailable", 2]);
  // A file shared into the channel counts; the picture path for a job is as strict as it was.
  assert.deepEqual(await problem(info({ channels: [], shares: { public: { [config.channel]: [{ ts: "1766311200.000100" }] } } })), ["read", 2]);
  assert.equal(pictureLimits.bytes, 3_000_000);
  const picture = pictureReader(config, { send: (async () => Response.json(info())) as unknown as typeof fetch });
  assert.equal(await picture.check("F0BILLNOV01"), "picture_unsupported");
});

test("in the channel: a founder's store message stores and starts nothing; the same files with other words are a task as before", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const bot = "U0HQBOT", said: string[] = [], stored: { files: string[]; rest: string; founder: string; ts: string }[] = [], queries: string[] = [];
  // A database with none of HQ's tables: the task path stops at its first question, which is enough to see which path was taken.
  const db = { query: async (sql: string) => { queries.push(sql); return { rows: [{ found: null }], rowCount: 1 }; } } as unknown as Pool;
  const deps = { config, founders: new Map([["U0MADY", "mady"], ["U0ADVIK", "advik"], ["U0NEWHIRE", "zoya"]]), items: [], match: mapItems, understand: null, pin: { repository: "threadflo", baseline: null },
    send: async (_method: string, body: Record<string, unknown>) => { said.push(String(body.text)); return { ok: true, ts: "1766311300.000100" }; },
    account: (label: string) => label === "zoya" ? null : founder, label: () => "mady", tell: () => undefined,
    files: async (input: { files: string[]; rest: string; founder: string; ts: string }) => { stored.push(input); return { text: "Stored in HQ under *Supplier bills*." }; } } as unknown as PlansDeps;
  const heard = (text: string, over: Record<string, unknown> = {}) => {
    const event = readSlackEvent(message({ subtype: "file_share", text, files: [{ id: "F0BILLNOV01", mimetype: "application/pdf", mode: "hosted" }, { id: "F0SLIP00002", mimetype: "application/pdf", mode: "hosted" }], ...over },
      { authorizations: [{ is_bot: true, user_id: bot }] }), config);
    assert.equal(event.kind, "message");
    return heardMessage(db, event as Extract<typeof event, { kind: "message" }>, deps);
  };
  assert.equal(await heard(`<@${bot}> store Meera Textiles bill for November`), "files");
  assert.deepEqual(stored, [{ files: ["F0BILLNOV01", "F0SLIP00002"], rest: "Meera Textiles bill for November", founder, ts: "1766311200.000100" }]);
  assert.deepEqual(said, ["Stored in HQ under *Supplier bills*."]);
  // A reply in a thread, and a picture: stored all the same, never read as a picture for a job.
  assert.equal(await heard(`<@${bot}> save`, { thread_ts: "1766311100.000200", files: [{ id: "F0PHOTO0003", mimetype: "image/gif", mode: "hosted" }] }), "files");
  assert.deepEqual([stored.length, stored[1].files, stored[1].rest, said.length], [2, ["F0PHOTO0003"], "", 2]);

  // Not a store message: HQ's file storage is never called, and the message goes down the task path it always took.
  const before = { stored: stored.length, queries: queries.length };
  said.length = 0;
  assert.equal(await heard(`<@${bot}> the bill print cuts off the GSTIN, fix it`), "unstored");
  assert.deepEqual(said, ["HQ isn’t set up for notes yet: its database is missing the notes table (migration 006)."]);
  assert.equal(await heard("store Meera Textiles bill for November"), "ignored");
  assert.equal(await heard(`<@${bot}> store Meera Textiles bill`, { files: undefined, subtype: undefined }), "unstored");
  assert.equal(stored.length, before.stored);
  assert.ok(queries.length > before.queries);
  // Only a founder, only with an HQ account, and never with a secret in the words.
  said.length = 0;
  assert.equal(await heard(`<@${bot}> store this`, { user: "U0SOMEONE" }), "refused");
  assert.equal(await heard(`<@${bot}> store this`, { user: "U0NEWHIRE" }), "refused");
  assert.equal(await heard(`<@${bot}> store the bill, portal key ghp_${"a".repeat(36)}`), "private");
  assert.equal(stored.length, before.stored);
  assert.match(said[0], /only the founders can give HQ work/);
  assert.match(said[1], /can’t store files for you from Slack.*Nothing was stored\./);
  assert.match(said[2], /HQ did nothing with it/);
  // Without file storage wired in, HQ says so and still starts no task.
  said.length = 0;
  assert.equal(await heardMessage(db, readSlackEvent(message({ subtype: "file_share", text: `<@${bot}> save`, files: [{ id: "F0BILLNOV01" }] }, { authorizations: [{ is_bot: true, user_id: bot }] }), config) as never,
    { ...deps, files: undefined }), "files_unset");
  assert.deepEqual(said, ["File storage isn’t set up on this HQ yet. Nothing was stored."]);
});
