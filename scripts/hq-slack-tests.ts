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
