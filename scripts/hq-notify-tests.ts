import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHmac, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { encryptPush, pushConfig, readPushTarget, sendPush, vapidAuthorization } from "../lib/living-map/hq-push";
import { noticeFrom, noticeMessage, noticeRecipients, type NoticeJob, type WorkerNotice } from "../lib/living-map/hq-notify";
import { awaitsMac, jobPath, needsApproval, notifyState, notifyText, waitingJobs, waitingTitle, type PushView, type WorkerJobView } from "../lib/living-map/hq-work";
import { containsPrivateMaterial } from "./engineering-control-plane/phase2/profiles.mjs";

// Offline. No database, no network, no real key: every key here is made for the test and thrown away.
const decode = (value: string) => Buffer.from(value, "base64url");
const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();

function testKeys() {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
  return { THREADFLO_HQ_PUSH_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), decode(jwk.x!), decode(jwk.y!)]).toString("base64url"),
    THREADFLO_HQ_PUSH_PRIVATE_KEY: jwk.d! };
}
function browser() {
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  const auth = randomBytes(16);
  return { keys, auth, target: { endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(), p256dh: keys.getPublicKey("base64url"), auth: auth.toString("base64url") } };
}
/** What a browser does with a push body (RFC 8291 section 3.4), written separately from the code under test. */
function open(body: Buffer, keys: ReturnType<typeof createECDH>, auth: Buffer) {
  const salt = body.subarray(0, 16), size = body[20], sender = body.subarray(21, 21 + size), sealed = body.subarray(21 + size);
  assert.equal(body.readUInt32BE(16), 4096);
  const ikm = hmac(hmac(auth, keys.computeSecret(sender)), Buffer.concat([Buffer.from("WebPush: info\0"), keys.getPublicKey(), sender, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const opener = createDecipheriv("aes-128-gcm", hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16),
    hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12));
  opener.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([opener.update(sealed.subarray(0, sealed.length - 16)), opener.final()]);
  assert.equal(plain[plain.length - 1], 2);
  return plain.subarray(0, plain.length - 1).toString("utf8");
}

test("push encryption reproduces the RFC 8291 example byte for byte", () => {
  // RFC 8291 section 5 and appendix A.
  const body = encryptPush({ p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    Buffer.from("When I grow up, I want to be a watermelon"),
    { privateKey: decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), salt: decode("DGv6ra1nlYgDCS1FRnbzlw") });
  assert.equal(body.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT"
    + "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("a push body opens only with the browser's own key, and a fresh sender key and salt are used each time", () => {
  const { keys, auth, target } = browser();
  const first = encryptPush(target, Buffer.from("Plan to approve"));
  const second = encryptPush(target, Buffer.from("Plan to approve"));
  assert.equal(open(first, keys, auth), "Plan to approve");
  assert.notDeepEqual(first.subarray(0, 86), second.subarray(0, 86));
  assert.throws(() => open(first, keys, randomBytes(16)));
  assert.throws(() => encryptPush(target, Buffer.alloc(3001)), /push_too_long/);
});

test("the notification keys come only from the environment, and anything short of a matching pair is refused", () => {
  const keys = testKeys();
  const origin = "https://hq.example.test";
  const config = pushConfig(keys, origin);
  assert.ok(config);
  assert.equal(config.publicKey, keys.THREADFLO_HQ_PUSH_PUBLIC_KEY);
  assert.equal(config.subject, origin);
  assert.equal(pushConfig({ ...keys, THREADFLO_HQ_PUSH_SUBJECT: "mailto:founders@example.test" }, origin)?.subject, "mailto:founders@example.test");
  // Fail closed: no keys, one key, keys from two different pairs, a malformed key, no usable contact.
  assert.equal(pushConfig({}, origin), null);
  assert.equal(pushConfig({ THREADFLO_HQ_PUSH_PUBLIC_KEY: keys.THREADFLO_HQ_PUSH_PUBLIC_KEY }, origin), null);
  assert.equal(pushConfig({ THREADFLO_HQ_PUSH_PRIVATE_KEY: keys.THREADFLO_HQ_PUSH_PRIVATE_KEY }, origin), null);
  assert.equal(pushConfig({ ...keys, THREADFLO_HQ_PUSH_PRIVATE_KEY: testKeys().THREADFLO_HQ_PUSH_PRIVATE_KEY }, origin), null);
  assert.equal(pushConfig({ ...keys, THREADFLO_HQ_PUSH_PUBLIC_KEY: "A".repeat(87) }, origin), null);
  assert.equal(pushConfig({ ...keys, THREADFLO_HQ_PUSH_PRIVATE_KEY: keys.THREADFLO_HQ_PUSH_PRIVATE_KEY + "=" }, origin), null);
  assert.equal(pushConfig(keys, ""), null);
  assert.equal(pushConfig({ ...keys, THREADFLO_HQ_PUSH_SUBJECT: "founders" }, origin), null);
  // The private key is held as a key object and is not a readable property of the configuration.
  assert.ok(!JSON.stringify(config).includes(keys.THREADFLO_HQ_PUSH_PRIVATE_KEY));
});

test("the VAPID header is a 12-hour ES256 token for one push service, signed by the configured key", () => {
  const keys = testKeys();
  const config = pushConfig(keys, "https://hq.example.test")!;
  const now = Date.UTC(2026, 11, 20, 10);
  const header = vapidAuthorization(config, "https://updates.push.services.mozilla.com/wpush/v2/abc", now);
  const [, token, key] = header.match(/^vapid t=([A-Za-z0-9_.-]+), k=([A-Za-z0-9_-]+)$/)!;
  assert.equal(key, keys.THREADFLO_HQ_PUSH_PUBLIC_KEY);
  const [head, claims, signature] = token.split(".");
  assert.deepEqual(JSON.parse(decode(head).toString()), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(JSON.parse(decode(claims).toString()), { aud: "https://updates.push.services.mozilla.com", exp: now / 1000 + 43200, sub: "https://hq.example.test" });
  const point = decode(key);
  const publicKey = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
  assert.equal(decode(signature).length, 64);
  assert.ok(verify("sha256", Buffer.from(head + "." + claims), { key: publicKey, dsaEncoding: "ieee-p1363" }, decode(signature)));
});

test("HQ sends only to a browser's own push service, never to an address a page made up", () => {
  const { target } = browser();
  assert.deepEqual(readPushTarget(target), target);
  for (const endpoint of ["https://updates.push.services.mozilla.com/wpush/v2/gAAAA", "https://web.push.apple.com/QGxyz", "https://wns2-par02p.notify.windows.com/w/?token=abc"]) {
    assert.equal(readPushTarget({ ...target, endpoint })?.endpoint, endpoint);
  }
  for (const endpoint of ["http://fcm.googleapis.com/fcm/send/x", "https://fcm.googleapis.com.evil.test/x", "https://evil.test/fcm.googleapis.com", "https://127.0.0.1/x",
    "https://user:pass@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://hq.threadflo.in/api", "fcm.googleapis.com/x", "https://fcm.googleapis.com/" + "x".repeat(1000), 7, null]) {
    assert.equal(readPushTarget({ ...target, endpoint }), null, String(endpoint));
  }
  assert.equal(readPushTarget({ ...target, p256dh: randomBytes(65).fill(2, 0, 1).toString("base64url") }), null);
  assert.equal(readPushTarget({ ...target, p256dh: target.p256dh.slice(4) }), null);
  assert.equal(readPushTarget({ ...target, auth: randomBytes(15).toString("base64url") }), null);
  assert.equal(readPushTarget({ ...target, auth: target.auth + "=" }), null);
  for (const nothing of [null, undefined, "x", [], {}]) assert.equal(readPushTarget(nothing), null);
});

test("sending never throws: a push service's answer becomes sent, gone or failed", async () => {
  const config = pushConfig(testKeys(), "https://hq.example.test")!;
  const { keys, auth, target } = browser();
  const seen: { url: string; init: RequestInit }[] = [];
  const reply = (status: number) => (async (url: string | URL | Request, init?: RequestInit) => { seen.push({ url: String(url), init: init! }); return new Response(null, { status }); }) as typeof fetch;
  assert.equal(await sendPush(config, target, "{\"title\":\"Plan to approve\"}", { send: reply(201) }), "sent");
  const [{ url, init }] = seen;
  assert.equal(url, target.endpoint);
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  const headers = init.headers as Record<string, string>;
  assert.equal(headers["content-encoding"], "aes128gcm");
  assert.equal(headers.ttl, "43200");
  assert.match(headers.authorization, /^vapid t=/);
  // The push service carries ciphertext. Only the browser can read the words.
  assert.ok(!Buffer.from(init.body as Uint8Array).includes("Plan to approve"));
  assert.equal(open(Buffer.from(init.body as Uint8Array), keys, auth), "{\"title\":\"Plan to approve\"}");
  assert.equal(await sendPush(config, target, "{}", { send: reply(404) }), "gone");
  assert.equal(await sendPush(config, target, "{}", { send: reply(410) }), "gone");
  for (const status of [400, 401, 403, 413, 429, 500]) assert.equal(await sendPush(config, target, "{}", { send: reply(status) }), "failed");
  assert.equal(await sendPush(config, target, "{}", { send: (async () => { throw new Error("offline"); }) as typeof fetch }), "failed");
  // A push service that never answers costs the wait and nothing else.
  const started = Date.now();
  const hang = ((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) =>
    init!.signal!.addEventListener("abort", () => reject(new Error("aborted"))))) as typeof fetch;
  // The timeout's own timer does not hold a process open, so this test holds it.
  const hold = setTimeout(() => undefined, 5000);
  assert.equal(await sendPush(config, target, "{}", { send: hang, timeoutMs: 60 }), "failed");
  clearTimeout(hold);
  assert.ok(Date.now() - started < 2000);
});

const goal = randomUUID();
const digest = "ab".repeat(32);
const mady = randomUUID(), advik = randomUUID();
const handoff: NoticeJob = { goal, kind: "handoff", title: "Receive 28 of 30 pieces", mac: "Advik's MacBook", macOwner: advik, anyDevice: false };

test("a queue request becomes a notice only at the four moments worth an interruption", () => {
  assert.deepEqual(noticeFrom("report", { goal, fence: 3, state: "awaiting_plan_approval", plan: {} }, { state: "awaiting_plan_approval", parked: true, planSha256: digest }),
    { kind: "plan_ready", goal, key: digest });
  assert.deepEqual(noticeFrom("founder", { action: "approve_plan", goal, planSha256: digest }, { state: "awaiting_plan_approval", control: null }, mady),
    { kind: "confirm", goal, key: digest, actor: mady });
  assert.deepEqual(noticeFrom("result", { goal, fence: 4, candidate: {} }, { state: "awaiting_delivery" }), { kind: "result", goal, key: "4" });
  assert.deepEqual(noticeFrom("report", { goal, fence: 4, state: "failed", reason: "provider_exhausted" }, { state: "failed", recorded: 1 }),
    { kind: "failed", goal, key: "4", reason: "provider_exhausted" });
  // Progress, a Mac's own confirmation, the move to running, a pause, a cancel and every other founder control say nothing.
  for (const [input, output] of [[{ goal, fence: 4, events: [{ seq: 1, kind: "progress" }] }, { state: "running", recorded: 1 }],
    [{ goal, fence: 4, events: [{ seq: 2, kind: "mac_approved" }] }, { state: "awaiting_plan_approval", recorded: 1 }],
    [{ goal, fence: 4, state: "running" }, { state: "running", recorded: 0 }], [{ goal, fence: 4, state: "paused" }, { state: "paused", recorded: 0 }],
    [{ goal, fence: 4, state: "cancelled" }, { state: "cancelled", recorded: 0 }], [{ goal, fence: 4, state: "discovery" }, { state: "discovery", recorded: 0 }]] as const) {
    assert.equal(noticeFrom("report", input, output), null);
  }
  for (const action of ["pause", "resume", "cancel", "release_to_any_mac", "release_stalled"]) {
    assert.equal(noticeFrom("founder", { action, goal, planSha256: digest }, { state: "queued", control: null }, mady), null);
  }
  // Nothing is inferred from a request HQ did not answer in the expected way.
  assert.equal(noticeFrom("report", { goal, fence: 3, state: "awaiting_plan_approval" }, { state: "awaiting_plan_approval" }), null);
  assert.equal(noticeFrom("report", { goal, fence: 3, state: "failed", reason: "Bad Reason" }, { state: "failed" }), null);
  // A plan that ends in a draft pull request is announced once, when that is settled.
  assert.equal(noticeFrom("result", { goal, fence: 4 }, { state: "awaiting_delivery", delivery: "planned" }), null);
  assert.deepEqual(noticeFrom("result", { goal, fence: 5 }, { state: "awaiting_delivery", delivery: "opened" }), { kind: "result", goal, key: "5", delivery: "opened" });
  assert.equal(noticeFrom("result", { goal, fence: 0 }, { state: "awaiting_delivery" }), null);
  assert.equal(noticeFrom("result", { goal: "not-a-goal", fence: 1 }, { state: "awaiting_delivery" }), null);
  assert.equal(noticeFrom("founder", { action: "approve_plan", goal, planSha256: "short" }, {}, mady), null);
  assert.equal(noticeFrom("founder", { action: "approve_plan", goal, planSha256: digest }, {}), null);
});

test("a notification is a few plain words and the job's title, and opens that job in HQ", () => {
  const notices: WorkerNotice[] = [{ kind: "plan_ready", goal, key: digest }, { kind: "confirm", goal, key: digest, actor: mady }, { kind: "result", goal, key: "4" },
    { kind: "failed", goal, key: "4", reason: "run_failed" }, { kind: "failed", goal, key: "4", reason: "provider_exhausted" },
    { kind: "failed", goal, key: "4", reason: "subscriptions_exhausted" }];
  assert.deepEqual(notices.map(notice => { const { title, body } = noticeMessage(notice, handoff); return [title, body]; }), [
    ["Plan to approve", "Receive 28 of 30 pieces · from Advik's MacBook"],
    ["Confirm on Advik's MacBook", "Receive 28 of 30 pieces · approved in HQ. It starts when someone confirms it on the Mac."],
    ["Result ready", "Receive 28 of 30 pieces"],
    ["Job stopped", "Receive 28 of 30 pieces · the run failed"],
    ["Out of tokens · job stopped", "Receive 28 of 30 pieces · on Advik's MacBook"],
    ["Out of tokens · job stopped", "Receive 28 of 30 pieces · on Advik's MacBook"]]);
  const judge: NoticeJob = { ...handoff, kind: "assess", title: "Judge Purchase against its manifesto" };
  assert.equal(noticeMessage(notices[0], judge).title, "Judge plan to approve");
  assert.equal(noticeMessage(notices[2], judge).title, "Verdict ready");
  assert.equal(noticeMessage(notices[1], { ...handoff, anyDevice: true }).title, "Confirm on a Mac");
  for (const notice of notices) {
    const message = noticeMessage(notice, handoff);
    assert.equal(message.url, jobPath(goal));
    assert.equal(message.url, "/internal/control-room/map?area=work&job=" + goal);
    assert.equal(message.tag, "hq-job-" + goal);
    assert.deepEqual(Object.keys(message), ["title", "body", "url", "tag"]);
    assert.ok(message.title.length <= 80 && message.body.length <= 200);
  }
  // A title or a Mac name that looks like a path or a key is left out whole. The words around it stay.
  for (const leak of ["Fix /Users/mady/threadflo/lib/pay.ts", "Use sk-" + "a".repeat(30), "Token eyJ" + "a".repeat(20) + ".x", "Read /home/advik/notes", "See /tmp/plan.txt"]) {
    for (const notice of notices) {
      const message = noticeMessage(notice, { ...handoff, title: leak, mac: leak });
      assert.ok(!containsPrivateMaterial(JSON.stringify(message)), leak);
      assert.ok(message.body.startsWith("An HQ job"), message.body);
    }
  }
  assert.equal(noticeMessage(notices[2], { ...handoff, title: null }).body, "An HQ job");
  assert.equal(noticeMessage(notices[2], { ...judge, title: null }).body, "A judge job");
  assert.ok(noticeMessage(notices[0], { ...handoff, title: "x".repeat(400), mac: "y".repeat(90) }).body.length <= 200);
  assert.equal(noticeMessage(notices[0], { ...handoff, title: "Line\u202eone\ttwo" }).body, "Line one two · from Advik's MacBook");
});

test("the right founders are told: readers only, never the one who did it", () => {
  const both = [mady, advik];
  // A new plan and a finished job concern everyone who can read the job.
  assert.deepEqual(noticeRecipients({ kind: "plan_ready", goal, key: digest }, handoff, both), both);
  assert.deepEqual(noticeRecipients({ kind: "result", goal, key: "4" }, handoff, both), both);
  assert.deepEqual(noticeRecipients({ kind: "failed", goal, key: "4", reason: "provider_exhausted" }, handoff, both), both);
  // Session membership decides who can read. A founder outside the session hears nothing.
  assert.deepEqual(noticeRecipients({ kind: "result", goal, key: "4" }, handoff, [mady]), [mady]);
  assert.deepEqual(noticeRecipients({ kind: "result", goal, key: "4" }, handoff, []), []);
  // Mady approves a plan from Advik's Mac: Advik is told to confirm. Advik approving his own Mac's plan tells nobody.
  assert.deepEqual(noticeRecipients({ kind: "confirm", goal, key: digest, actor: mady }, handoff, both), [advik]);
  assert.deepEqual(noticeRecipients({ kind: "confirm", goal, key: digest, actor: advik }, handoff, both), []);
  // Released to any Mac, or a Mac nobody is recorded for: the other founder is told.
  assert.deepEqual(noticeRecipients({ kind: "confirm", goal, key: digest, actor: advik }, { ...handoff, anyDevice: true }, both), [mady]);
  assert.deepEqual(noticeRecipients({ kind: "confirm", goal, key: digest, actor: advik }, { ...handoff, macOwner: null }, both), [mady]);
  // Declining or stopping at a Mac is that Mac's founder's own action.
  assert.deepEqual(noticeRecipients({ kind: "failed", goal, key: "4", reason: "mac_declined" }, handoff, both), [mady]);
  assert.deepEqual(noticeRecipients({ kind: "failed", goal, key: "4", reason: "stopped_on_mac" }, handoff, both), [mady]);
  assert.deepEqual(noticeRecipients({ kind: "result", goal, key: "4" }, handoff, [mady, mady, advik]), both);
});

const job = (over: Partial<WorkerJobView>): WorkerJobView => ({ goal: randomUUID(), state: "queued", parked: false, control: null, fence: 1, worker: null,
  leaseExpiresAt: null, stalledAt: null, plan: null, planSha256: null, approvedPlanSha256: null, approvedBy: null, approvedAt: null, proposedBy: null,
  proposedByName: null, anyDevice: false, macApproved: false, macApprovedBy: null, macApprovedAt: null, candidate: null, reason: null, queuedBy: null,
  queuedAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z", ...over });

test("the count on Today and in the tab title is the jobs waiting for a person, with no setup at all", () => {
  const waitingForFounder = job({ state: "awaiting_plan_approval", parked: true, planSha256: digest });
  const waitingForMac = job({ state: "awaiting_plan_approval", parked: true, planSha256: digest, approvedPlanSha256: digest });
  const confirmed = job({ state: "awaiting_plan_approval", planSha256: digest, approvedPlanSha256: digest, macApproved: true });
  const pausing = job({ state: "awaiting_plan_approval", planSha256: digest, approvedPlanSha256: digest, control: "pause" });
  const others = ["queued", "claimed", "running", "awaiting_delivery", "failed", "paused", "stalled", "cancelled"].map(state => job({ state }));
  assert.ok(needsApproval(waitingForFounder) && !awaitsMac(waitingForFounder));
  assert.ok(awaitsMac(waitingForMac) && !needsApproval(waitingForMac));
  assert.ok(!awaitsMac(confirmed) && !awaitsMac(pausing));
  assert.equal(waitingJobs([waitingForFounder, waitingForMac, confirmed, pausing, ...others]), 2);
  assert.equal(waitingJobs(others), 0);
  assert.equal(waitingTitle("Living Map | Threadflo", 2), "(2) Living Map | Threadflo");
  assert.equal(waitingTitle("(2) Living Map | Threadflo", 5), "(5) Living Map | Threadflo");
  assert.equal(waitingTitle("(5) Living Map | Threadflo", 0), "Living Map | Threadflo");
  assert.equal(waitingTitle("Living Map | Threadflo", 0), "Living Map | Threadflo");
});

test("\"Notify me on this device\" says plainly why it is off, and is on only when both HQ and the browser agree", () => {
  const ready: PushView = { state: "ready", publicKey: "k", devices: ["aa", "bb"] };
  const here = { supported: true, permission: "granted" as const, hash: "aa" };
  assert.equal(notifyState(ready, here), "on");
  assert.equal(notifyState(ready, { ...here, hash: "cc" }), "off");
  assert.equal(notifyState(ready, { ...here, hash: null }), "off");
  assert.equal(notifyState(ready, { ...here, permission: "default" }), "off");
  assert.equal(notifyState(ready, { ...here, permission: "denied" }), "blocked");
  assert.equal(notifyState(ready, { ...here, supported: false }), "unsupported");
  // Without the keys, or without the table, HQ says so instead of offering a switch that cannot work.
  assert.equal(notifyState({ state: "unset", publicKey: null, devices: [] }, here), "unset");
  assert.equal(notifyState({ state: "unstored", publicKey: null, devices: [] }, here), "unstored");
  assert.equal(notifyState({ state: "ready", publicKey: null, devices: ["aa"] }, here), "unset");
  assert.match(notifyText.unset, /keys are not set/);
  assert.match(notifyText.unstored, /database/);
  assert.match(notifyText.unsupported, /Home Screen/);
  for (const text of Object.values(notifyText)) assert.ok(text.length <= 160);
});

test("the HQ notification worker shows and opens, and does nothing else; the merchant worker is untouched", () => {
  const worker = readFileSync(new URL("../public/hq-sw.js", import.meta.url), "utf8");
  const listeners = [...worker.matchAll(/addEventListener\("([a-z]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(listeners, ["install", "notificationclick", "push"]);
  for (const absent of ["caches", "fetch(", "importScripts", "indexedDB", "postMessage"]) assert.ok(!worker.includes(absent), absent);
  assert.ok(worker.includes('url.origin === self.location.origin && url.pathname.startsWith(HQ)'));
  assert.ok(worker.includes('const HQ = "/internal/control-room/"'));
  // The merchant app's worker knows nothing about push, and no merchant screen registers the HQ worker.
  const merchant = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.ok(!/push|notification/i.test(merchant));
  assert.ok(!readFileSync(new URL("../components/pwa/PWAClient.tsx", import.meta.url), "utf8").includes("hq-sw"));
  const card = readFileSync(new URL("../app/internal/control-room/map/hq-notify.tsx", import.meta.url), "utf8");
  assert.ok(card.includes('const worker = "/hq-sw.js"') && card.includes('const scope = "/internal/control-room/"'));
  // Only the hosted HQ serves it.
  const middleware = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
  assert.ok(middleware.includes('if (pathname === HQ_SERVICE_WORKER && !isHostedHqDeployment()) return new NextResponse("Not found", { status: 404 });'));
  // No key is written anywhere in the code: the names are read from the environment.
  const push = readFileSync(new URL("../lib/living-map/hq-push.ts", import.meta.url), "utf8");
  assert.deepEqual([...new Set(push.match(/THREADFLO_HQ_PUSH_[A-Z_]+/g))].sort(), ["THREADFLO_HQ_PUSH_PRIVATE_KEY", "THREADFLO_HQ_PUSH_PUBLIC_KEY", "THREADFLO_HQ_PUSH_SUBJECT"]);
});

test("the HQ notification worker always shows something, and a click opens only a page inside HQ", async () => {
  const origin = "https://hq.example.test";
  const listeners: Record<string, (event: Record<string, unknown>) => void> = {};
  const shown: { title: string; options: { body: string; tag?: string; renotify?: boolean; data: { url: string } } }[] = [];
  const opened: string[] = [];
  let windows: { url: string; focus: () => string }[] = [];
  const self = { location: { origin }, skipWaiting() {}, addEventListener: (name: string, run: (event: Record<string, unknown>) => void) => { listeners[name] = run; },
    registration: { showNotification: async (title: string, options: (typeof shown)[number]["options"]) => { shown.push({ title, options }); } },
    clients: { matchAll: async () => windows, openWindow: async (url: string) => { opened.push(url); } } };
  runInNewContext(readFileSync(new URL("../public/hq-sw.js", import.meta.url), "utf8"), { self, URL });
  const push = async (data: unknown) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners.push({ data: data === undefined ? null : { json: () => { if (data === "broken") throw new Error("not json"); return data; } }, waitUntil: (work: Promise<unknown>) => { done = work; } });
    await done;
    // The worker runs in its own realm: compare what it showed as plain data.
    return JSON.parse(JSON.stringify(shown.pop()!)) as (typeof shown)[number];
  };
  const job = "/internal/control-room/map?area=work&job=" + goal;
  assert.deepEqual(await push({ title: "Plan to approve", body: "Receive 28 of 30 pieces", url: job, tag: "hq-job-" + goal }),
    { title: "Plan to approve", options: { body: "Receive 28 of 30 pieces", icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: origin + job }, tag: "hq-job-" + goal, renotify: true } });
  // A push with nothing readable in it still shows a notification: browsers withdraw a subscription that stays silent.
  for (const empty of [undefined, "broken", null, 7, {}, { title: 5, body: [], url: 3 }]) {
    const fallback = await push(empty);
    assert.equal(fallback.title, "Threadflo HQ");
    assert.equal(fallback.options.body, "Something in HQ needs a look.");
    assert.equal(fallback.options.data.url, origin + "/internal/control-room/map?area=overview");
    assert.equal(fallback.options.tag, undefined);
  }
  // Whatever address a push names, only a page inside HQ on this origin is opened.
  for (const url of ["https://evil.test/internal/control-room/map", "//evil.test/internal/control-room/", "/login?next=https://evil.test", "/api/internal/hq-worker/founder",
    "javascript:alert(1)", "/internal/control-room-evil"]) {
    assert.equal((await push({ title: "x", url })).options.data.url, origin + "/internal/control-room/map?area=overview", url);
  }
  assert.equal((await push({ title: "x".repeat(500), body: "y".repeat(500) })).title.length, 80);
  const click = async (url: unknown) => {
    let done: Promise<unknown> = Promise.resolve();
    let closed = false;
    listeners.notificationclick({ notification: { close() { closed = true; }, data: { url } }, waitUntil: (work: Promise<unknown>) => { done = work; } });
    assert.ok(closed);
    return done;
  };
  await click(origin + job);
  assert.deepEqual(opened.splice(0), [origin + job]);
  await click("https://evil.test/");
  assert.deepEqual(opened.splice(0), [origin + "/internal/control-room/map?area=overview"]);
  // A tab already on that job is brought forward instead of opening another.
  windows = [{ url: origin + "/internal/control-room/map?area=overview", focus: () => "other" }, { url: origin + job, focus: () => "focused" }];
  assert.equal(await click(origin + job), "focused");
  assert.equal(opened.length, 0);
});
