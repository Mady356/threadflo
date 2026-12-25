/**
 * Communication pilot suite. Synthetic payloads shaped after Meta's and Periskope's
 * published webhook references; no network, no real numbers, no real messages.
 * Passing says the code handles these shapes, not that a live account behaves the same.
 *
 *   npm run test:communication-pilot
 *   COMMS_PILOT_TEST_DATABASE_URL=postgres://...@127.0.0.1/... npm run test:communication-pilot   # also the SQL
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CommunicationEngine } from "@/lib/communication-lab/engine";
import { MetaCloudProvider, metaBodyFor } from "@/lib/communication-lab/providers/meta-cloud";
import { PeriskopeProvider, verifyPeriskopeSignature } from "@/lib/communication-lab/providers/periskope";
import { ProviderError, type NormalizedEvent } from "@/lib/communication-lab/types";
import { filterEvents, parsePolicy } from "@/lib/communication-pilot/policy";
import { classifyGroup, outreachTracker } from "@/lib/communication-pilot/outreach";
import { connectorAccount, connectorKeyHash, createConnectorKey, handleConnector, pickerLink } from "@/lib/communication-pilot/connector";
import { maskPhone as maskOf } from "@/lib/communications/phone";
import { link } from "../hq-whatsapp-mac/picker.mjs";
import { translator } from "../hq-whatsapp-mac/wire.mjs";
import { attentionItems, defaultContext } from "@/lib/living-map/hq-today";
import { canManage, whatsappAttention, handleMetaChallenge, handleMetaWebhook, handlePeriskopeWebhook, ingestPayload, loadAccountView, PILOT_MERCHANT, providerFor, pullPeriskopeHistory, trackNumber, untrackGroup, untrackNumber, visibleAccounts } from "@/lib/communication-pilot/service";
import { MemoryPilotStore, SqlPilotStore, type PilotAccount } from "@/lib/communication-pilot/store";

void (async () => {
const results: { name: string; ok: boolean; detail?: string }[] = [];
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, detail: (error as Error).stack });
  }
}

// ── Synthetic fixtures (fictional numbers in the 91900000xxxx range) ──────────
const BUSINESS = "919000000001";
const PNID = "100000000000001";
const ANITA = "919000000101"; // an outreach contact
const RAVI = "919000000102"; // another
const FAMILY = "919000000199"; // a personal chat that must never be stored
const t = (iso: string) => String(Math.floor(Date.parse(iso) / 1000));
const NOW = new Date("2026-12-21T12:00:00Z");

const envelope = (field: string, value: Record<string, unknown>, phoneNumberId = PNID, display = BUSINESS) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA1", changes: [{ field, value: { messaging_product: "whatsapp", metadata: { display_phone_number: display, phone_number_id: phoneNumberId }, ...value } }] }],
});
const inbound = (id: string, from: string, at: string, text: string, extra: Record<string, unknown> = {}, name = "Contact") =>
  envelope("messages", { contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id, timestamp: t(at), type: "text", text: { body: text }, ...extra }] });
const echo = (id: string, to: string, at: string, text: string) => envelope("smb_message_echoes", { message_echoes: [{ from: BUSINESS, to, id, timestamp: t(at), type: "text", text: { body: text } }] });
const history = (phase: number, chunk: number, progress: number, threads: { id: string; messages: Record<string, unknown>[] }[]) =>
  envelope("history", { history: [{ metadata: { phase, chunk_order: chunk, progress }, threads }] });
const hmsg = (id: string, from: string, at: string, text: string, status = "READ") => ({ from, id, timestamp: t(at), type: "text", text: { body: text }, history_context: { status } });

const account = (over: Partial<PilotAccount> = {}): PilotAccount => ({
  id: "00000000-0000-4000-8000-000000000001",
  label: "Advik outreach (synthetic)",
  providerKind: "meta_cloud_api",
  routingKey: PNID,
  ownerUserId: "user-advik",
  viewerUserIds: ["user-advik"],
  chatPolicy: parsePolicy({ mode: "denylist", numbers: [FAMILY], groups: [] }),
  consent: { grantedBy: "synthetic", grantedAt: "2026-12-21T00:00:00Z", scope: "synthetic test" },
  retentionDays: 365,
  state: "active",
  createdAt: "2026-12-21T00:00:00Z",
  ...over,
});
const meta = new MetaCloudProvider();
const ENV = { THREADFLO_HQ_WHATSAPP: "1", THREADFLO_HQ_WHATSAPP_META_APP_SECRET: "synthetic-app-secret", THREADFLO_HQ_WHATSAPP_META_VERIFY_TOKEN: "synthetic-verify", THREADFLO_HQ_WHATSAPP_PERISKOPE_SIGNING_SECRET: "synthetic-periskope-secret", THREADFLO_HQ_WHATSAPP_PERISKOPE_API_KEY: "synthetic-key" } as unknown as NodeJS.ProcessEnv;
const signMeta = (body: unknown) => {
  const raw = Buffer.from(JSON.stringify(body));
  return { raw: new Uint8Array(raw), sig: `sha256=${createHmac("sha256", "synthetic-app-secret").update(raw).digest("hex")}` };
};
const of = <T extends NormalizedEvent["type"]>(events: NormalizedEvent[], type: T) => events.filter((e): e is Extract<NormalizedEvent, { type: T }> => e.type === type);

// ── Meta provider ───────────────────────────────────────────────────────────
await test("meta: an inbound text becomes a direct message from the contact, named from the profile", () => {
  const [m] = of(meta.normalize(inbound("wamid.A1", ANITA, "2026-12-20T09:00:00Z", "Hi, saw your message", { context: { id: "wamid.E1" } }, "Anita")), "message");
  assert.equal(m.fromBusiness, false);
  assert.equal(m.counterpartPhone, ANITA);
  assert.equal(m.providerConversationId, ANITA);
  assert.equal(m.conversationTitle, "Anita");
  assert.equal(m.replyToProviderMessageId, "wamid.E1");
  assert.deepEqual(m.body, { type: "text", text: "Hi, saw your message" });
});

await test("meta: an echo from the Business app is ours, in the chat with the `to` number", () => {
  const [m] = of(meta.normalize(echo("wamid.E1", ANITA, "2026-12-20T08:00:00Z", "Hello from Threadflo")), "message");
  assert.equal(m.fromBusiness, true);
  assert.equal(m.counterpartPhone, ANITA);
  assert.equal(m.sender.providerIdentityId, `business:${PNID}`);
});

await test("meta: statuses, reactions, edits and revokes point at their message", () => {
  const events = meta.normalize(envelope("messages", {
    statuses: [{ id: "wamid.E1", status: "read", timestamp: t("2026-12-20T08:05:00Z"), recipient_id: ANITA }],
    messages: [
      { from: ANITA, id: "wamid.R1", timestamp: t("2026-12-20T09:01:00Z"), type: "reaction", reaction: { message_id: "wamid.E1", emoji: "👍" } },
      { from: ANITA, id: "wamid.X1", timestamp: t("2026-12-20T09:02:00Z"), type: "edit", edit: { original_message_id: "wamid.A1", message: { type: "text", text: { body: "Hi, saw your note" } } } },
      { from: ANITA, id: "wamid.X2", timestamp: t("2026-12-20T09:03:00Z"), type: "revoke", revoke: { original_message_id: "wamid.A2" } },
    ],
  }));
  assert.deepEqual(events.map((e) => [e.type, "providerMessageId" in e ? e.providerMessageId : null]), [["reaction", "wamid.E1"], ["edit", "wamid.A1"], ["delete", "wamid.A2"], ["status", "wamid.E1"]]);
});

await test("meta: history marks business-sent messages as ours, carries their final status, and reports progress", () => {
  const events = meta.normalize(history(1, 1, 40, [{ id: RAVI, messages: [hmsg("wamid.H1", BUSINESS, "2026-11-01T10:00:00Z", "Intro"), hmsg("wamid.H2", RAVI, "2026-11-02T10:00:00Z", "Thanks")] }]));
  const messages = of(events, "message");
  assert.deepEqual(messages.map((m) => [m.providerMessageId, m.fromBusiness, m.counterpartPhone]), [["wamid.H1", true, RAVI], ["wamid.H2", false, RAVI]]);
  assert.deepEqual(of(events, "status").map((s) => [s.providerMessageId, s.status]), [["wamid.H1", "read"]]);
  assert.deepEqual(of(events, "history_progress").map((p) => p.progress), [40]);
});

await test("meta: history completes only at 100%, out-of-order chunks never move it back, and declining is shown", async () => {
  const engine = new CommunicationEngine();
  const a = await engine.addAccount({ merchantId: "m", providerKind: "meta_cloud_api", label: "x", purpose: "synthetic", consent: null }, meta);
  engine.ingest("m", a.id, history(2, 2, 100, []));
  // A chunk with no threads still reports progress.
  assert.equal(engine.accounts.get(a.id)!.historyComplete, true);
  engine.ingest("m", a.id, history(1, 1, 60, []));
  assert.equal(engine.accounts.get(a.id)!.historyProgress!.percent, 100);
  const b = await engine.addAccount({ merchantId: "m", providerKind: "meta_cloud_api", label: "y", purpose: "synthetic", consent: null }, meta);
  engine.ingest("m", b.id, envelope("history", { history: [{ errors: [{ code: 2593109, title: "History sharing is turned off by the business" }] }] }));
  assert.equal(engine.accounts.get(b.id)!.historyComplete, false);
  assert.equal(engine.accounts.get(b.id)!.historyProgress!.declined, true);
  assert.deepEqual(await engine.syncHistory(b.id), { pages: 0, complete: false, error: null }, "push history makes no fetch");
});

await test("meta: unknown fields and account removal never throw; removal revokes", () => {
  assert.deepEqual(meta.normalize(envelope("smb_app_state_sync", { state_sync: [] })).map((e) => e.type), ["unsupported"]);
  const removed = meta.normalize({ object: "whatsapp_business_account", entry: [{ id: "W", time: 1766300000, changes: [{ field: "account_update", value: { event: "PARTNER_REMOVED" } }] }] });
  assert.equal(removed[0].type, "connection");
  assert.equal((removed[0] as Extract<NormalizedEvent, { type: "connection" }>).state, "revoked");
  assert.throws(() => meta.normalize({ object: "page" }), /Not a WhatsApp Business Account/);
});

await test("meta: a body for two numbers is split so each account only sees its own changes", () => {
  const body = { object: "whatsapp_business_account", entry: [{ id: "W", changes: [inbound("wamid.1", ANITA, "2026-12-20T09:00:00Z", "a").entry[0].changes[0], envelope("messages", {}, "999").entry[0].changes[0]] }] };
  assert.equal(metaBodyFor(body, PNID).entry[0].changes.length, 1);
  assert.equal(metaBodyFor(body, "999").entry[0].changes[0].value.metadata.phone_number_id, "999");
});

// ── Chat policy: excluded chats leave nothing behind ────────────────────────
await test("policy: a denylisted personal chat is never stored, not even its id or number", async () => {
  const store = new MemoryPilotStore([account()]);
  const a = account();
  await ingestPayload(store, a, meta, inbound("wamid.F1", FAMILY, "2026-12-20T07:00:00Z", "Dinner at 8?"), "webhook");
  await ingestPayload(store, a, meta, echo("wamid.F2", FAMILY, "2026-12-20T07:01:00Z", "Yes"), "webhook");
  await ingestPayload(store, a, meta, envelope("messages", { statuses: [{ id: "wamid.F2", status: "read", timestamp: t("2026-12-20T07:02:00Z"), recipient_id: FAMILY }] }), "webhook");
  await ingestPayload(store, a, meta, inbound("wamid.A1", ANITA, "2026-12-20T09:00:00Z", "Hello"), "webhook");
  const dump = JSON.stringify(store.rows);
  assert.ok(!dump.includes(FAMILY) && !dump.includes("wamid.F") && !dump.includes("Dinner"), "nothing from the personal chat is stored");
  assert.equal(store.rows.length, 1);
  assert.deepEqual(store.logs.map((l) => [l.kept, l.skippedChat, l.skippedUnknown]), [[0, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 0]]);
});

await test("policy: an allowlist stores only the listed numbers; groups need to be named in either mode", () => {
  const policy = parsePolicy({ mode: "allowlist", numbers: ["+91 90000 00101"], groups: ["123@g.us"] });
  assert.deepEqual(policy.numbers, [ANITA], "numbers are normalised to wa_id digits");
  const msg = (conv: string, kind: "direct" | "group", phone: string | null): NormalizedEvent => ({ type: "message", providerEventKey: conv, providerConversationId: conv, conversationKind: kind, conversationTitle: null, providerMessageId: `m-${conv}`, sender: { providerIdentityId: "x", phone, displayName: null }, fromBusiness: false, sentAt: "2026-12-20T00:00:00Z", sequence: null, body: { type: "text", text: "x" }, replyToProviderMessageId: null, counterpartPhone: phone, attachments: [] });
  const r = filterEvents(policy, [msg(ANITA, "direct", ANITA), msg(RAVI, "direct", RAVI), msg("123@g.us", "group", null), msg("456@g.us", "group", null), msg("unknown", "direct", null)], new Set());
  assert.deepEqual(r.kept.map((e) => (e as { providerConversationId: string }).providerConversationId), [ANITA, "123@g.us"]);
  assert.deepEqual(r.skipped, { chatNotAllowed: 2, groupNotAllowed: 1, unknownMessage: 0 });
  assert.throws(() => parsePolicy({ mode: "everything", numbers: [] }), /allowlist/);
});

// ── Webhooks ────────────────────────────────────────────────────────────────
await test("meta webhook: off without the flag, refuses a bad signature, stores a signed delivery once", async () => {
  const store = new MemoryPilotStore([account()]);
  const body = inbound("wamid.A1", ANITA, "2026-12-20T09:00:00Z", "Hello");
  const { raw, sig } = signMeta(body);
  assert.equal((await handleMetaWebhook(store, raw, sig, { ...ENV, THREADFLO_HQ_WHATSAPP: "0" })).status, 404);
  assert.equal((await handleMetaWebhook(store, raw, "sha256=" + "0".repeat(64), ENV)).status, 401);
  assert.equal((await handleMetaWebhook(store, raw, sig, { ...ENV, THREADFLO_HQ_WHATSAPP_META_APP_SECRET: "" })).status, 503);
  assert.equal(store.rows.length, 0);
  const ok = await handleMetaWebhook(store, raw, sig, ENV);
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.body).kept, 1);
  assert.equal(JSON.parse((await handleMetaWebhook(store, raw, sig, ENV)).body).duplicate, 1, "a redelivery is not stored twice");
  assert.equal(store.rows.length, 1);
});

await test("meta webhook: an unknown number is acknowledged and nothing about it is stored", async () => {
  const store = new MemoryPilotStore([account()]);
  const { raw, sig } = signMeta(envelope("messages", { messages: [{ from: ANITA, id: "wamid.Z", timestamp: t("2026-12-20T09:00:00Z"), type: "text", text: { body: "secret" } }] }, "555"));
  const r = await handleMetaWebhook(store, raw, sig, ENV);
  assert.equal(r.status, 200);
  assert.equal(store.rows.length, 0);
  assert.ok(!JSON.stringify(store.logs).includes("secret") && !JSON.stringify(store.logs).includes(ANITA), "the log keeps counts only");
});

await test("meta webhook: a revoked account stores nothing", async () => {
  const store = new MemoryPilotStore([account({ state: "revoked" })]);
  const { raw, sig } = signMeta(inbound("wamid.A1", ANITA, "2026-12-20T09:00:00Z", "Hello"));
  assert.equal(JSON.parse((await handleMetaWebhook(store, raw, sig, ENV)).body).rejected, 1);
  assert.equal(store.rows.length, 0);
});

await test("meta challenge: only the configured verify token, only with the flag on", () => {
  const params = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "synthetic-verify", "hub.challenge": "12345" });
  assert.deepEqual(handleMetaChallenge(params, ENV), { status: 200, body: "12345" });
  assert.equal(handleMetaChallenge(new URLSearchParams({ ...Object.fromEntries(params), "hub.verify_token": "wrong" }), ENV).status, 403);
  assert.equal(handleMetaChallenge(params, { ...ENV, THREADFLO_HQ_WHATSAPP: "" }).status, 404);
});

await test("meta: the same message live and in history is stored once", async () => {
  const store = new MemoryPilotStore([account()]);
  const a = account();
  await ingestPayload(store, a, meta, inbound("wamid.A1", ANITA, "2026-12-20T09:00:00Z", "Hello"), "webhook");
  await ingestPayload(store, a, meta, history(0, 1, 100, [{ id: ANITA, messages: [hmsg("wamid.A1", ANITA, "2026-12-20T09:00:00Z", "Hello")] }]), "history");
  assert.equal(store.rows.filter((r) => r.event.type === "message").length, 1);
});

// ── Periskope ───────────────────────────────────────────────────────────────
const pmsg = (over: Record<string, unknown>) => ({ message_id: "true_919000000101@c.us_AAA", chat_id: `${ANITA}@c.us`, org_phone: `${BUSINESS}@c.us`, from_me: false, sender_phone: `${ANITA}@c.us`, body: "Hello", message_type: "chat", timestamp: "2026-12-20T09:00:00.000Z", updated_at: "2026-12-20T09:00:00.000Z", quoted_message_id: null, ack: null, is_deleted: null, prev_body: null, media: null, ...over });
const pk = new PeriskopeProvider({ token: "k", phone: BUSINESS, historyChats: [] });

await test("periskope: created, edited, deleted and acked messages normalise; the original text is kept as a revision", async () => {
  const engine = new CommunicationEngine();
  const a = await engine.addAccount({ merchantId: "m", providerKind: "periskope", label: "p", purpose: "synthetic", consent: null }, pk);
  const ours = pmsg({ message_id: "true_x_1", from_me: true, sender_phone: `${BUSINESS}@c.us`, body: "Intro from us", ack: "1" });
  engine.ingest("m", a.id, { event_type: "message.created", data: ours });
  engine.ingest("m", a.id, { event_type: "message.ack.updated", data: { ...ours, ack: "4" } });
  engine.ingest("m", a.id, { event_type: "message.created", data: pmsg({ message_id: "false_x_2", body: "Who is this?", quoted_message_id: "true_x_1" }) });
  engine.ingest("m", a.id, { event_type: "message.updated", data: pmsg({ message_id: "false_x_2", body: "Who is this, please?", prev_body: "Who is this?", updated_at: "2026-12-20T09:05:00.000Z" }) });
  engine.ingest("m", a.id, { event_type: "message.created", data: pmsg({ message_id: "false_x_3", body: "oops" }) });
  engine.ingest("m", a.id, { event_type: "message.deleted", data: pmsg({ message_id: "false_x_3", body: null, is_deleted: true }) });
  const byId = (id: string) => [...engine.messages.values()].find((m) => m.providerMessageId === id)!;
  assert.equal(byId("true_x_1").direction, "outbound_observed");
  assert.equal(byId("true_x_1").status, "read");
  assert.equal(byId("false_x_2").replyToProviderMessageId, "true_x_1");
  assert.deepEqual([(byId("false_x_2").body as { text: string }).text, byId("false_x_2").revisions.at(-1)?.text], ["Who is this?", "Who is this, please?"]);
  assert.equal(byId("false_x_3").state, "deleted");
  assert.equal(engine.conversations.size, 1);
});

await test("periskope: groups are stored only when named; signature accepts raw or re-serialised JSON only", async () => {
  const store = new MemoryPilotStore();
  const a = account({ providerKind: "periskope", routingKey: BUSINESS, chatPolicy: parsePolicy({ mode: "denylist", numbers: [], groups: [] }) });
  await ingestPayload(store, a, pk, { event_type: "message.created", data: pmsg({ chat_id: "120363000000000001@g.us", message_id: "g1" }) }, "webhook");
  assert.equal(store.rows.length, 0);
  const body = { event_type: "message.created", data: pmsg({}), org_id: "o", timestamp: "2026-12-20T09:00:00Z" };
  const pretty = Buffer.from(JSON.stringify(body, null, 2));
  const sign = (b: Buffer) => createHmac("sha256", "s").update(b).digest("hex");
  assert.ok(verifyPeriskopeSignature(new Uint8Array(pretty), sign(pretty), "s"), "raw bytes");
  assert.ok(verifyPeriskopeSignature(new Uint8Array(pretty), sign(Buffer.from(JSON.stringify(body))), "s"), "re-serialised, as Periskope documents");
  assert.ok(!verifyPeriskopeSignature(new Uint8Array(pretty), sign(Buffer.from("{}")), "s"));
  assert.ok(!verifyPeriskopeSignature(new Uint8Array(pretty), "nothex", "s"));
});

await test("periskope webhook: routes by org_phone, refuses unsigned, and stores allowed chats only", async () => {
  const a = account({ providerKind: "periskope", routingKey: BUSINESS, chatPolicy: parsePolicy({ mode: "allowlist", numbers: [ANITA], groups: [] }) });
  const store = new MemoryPilotStore([a]);
  const send = async (data: Record<string, unknown>, secret = "synthetic-periskope-secret") => {
    const raw = Buffer.from(JSON.stringify({ event_type: "message.created", data, org_id: "o", timestamp: "2026-12-20T09:00:00Z" }));
    return handlePeriskopeWebhook(store, new Uint8Array(raw), createHmac("sha256", secret).update(raw).digest("hex"), ENV);
  };
  assert.equal((await send(pmsg({}), "wrong")).status, 401);
  assert.equal(JSON.parse((await send(pmsg({}))).body).kept, 1);
  assert.equal(JSON.parse((await send(pmsg({ message_id: "r1", chat_id: `${RAVI}@c.us`, sender_phone: `${RAVI}@c.us` }))).body).skippedChat, 1);
  assert.equal(JSON.parse((await send(pmsg({ message_id: "o1", org_phone: "919000000777@c.us" }))).body).rejected, 1);
  assert.equal(store.rows.length, 1);
});

await test("periskope history: only GETs, only allowed chats, only this number; pages and auth errors", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const pages: Record<string, unknown[][]> = { [ANITA]: [[pmsg({ message_id: "h1" }), pmsg({ message_id: "h2" })], [pmsg({ message_id: "h3" })]] };
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const chat = decodeURIComponent(url.split("/chats/")[1].split("/")[0]).split("@")[0];
    const offset = Number(new URL(url).searchParams.get("offset"));
    return new Response(JSON.stringify({ messages: pages[chat]?.[offset / 2] ?? [] }), { status: 200 });
  }) as typeof fetch;
  const a = account({ providerKind: "periskope", routingKey: BUSINESS, chatPolicy: parsePolicy({ mode: "allowlist", numbers: [ANITA], groups: [] }) });
  const store = new MemoryPilotStore([a]);
  const provider = new PeriskopeProvider({ token: "k", phone: BUSINESS, historyChats: [ANITA], pageSize: 2, fetch: fakeFetch });
  const r = await pullPeriskopeHistory(store, a, provider);
  assert.equal(r.complete, true);
  assert.equal(r.kept, 3);
  assert.ok(calls.every((c) => c.init.method === "GET" && (c.init.headers as Record<string, string>)["x-phone"] === BUSINESS && c.url.includes(`/chats/${encodeURIComponent(`${ANITA}@c.us`)}/messages`)));
  const denied = new PeriskopeProvider({ token: "k", phone: BUSINESS, historyChats: [ANITA], fetch: (async () => new Response("", { status: 401 })) as unknown as typeof fetch });
  await assert.rejects(denied.fetchHistory({} as never, null), (e) => e instanceof ProviderError && e.kind === "auth");
  assert.deepEqual((providerFor(account({ providerKind: "periskope", routingKey: BUSINESS }), ENV) as PeriskopeProvider)["config"].historyChats, [], "a denylist pulls no history");
});

// ── Outreach tracker ────────────────────────────────────────────────────────
await test("outreach: each status from a synthetic week of chats, with who started and whether they replied", async () => {
  const store = new MemoryPilotStore([account()]);
  const a = account();
  const feed = (body: unknown) => ingestPayload(store, a, meta, body, "webhook");
  const C = (n: number) => `9190000002${String(n).padStart(2, "0")}`;
  // 1: we wrote 5 days ago, no answer → follow-up due
  await feed(echo("e1", C(1), "2026-12-16T10:00:00Z", "Hi, Threadflo here"));
  // 2: we wrote today → waiting
  await feed(echo("e2", C(2), "2026-12-21T09:00:00Z", "Hi"));
  // 3: they replied 2 days ago, we have not answered → needs our reply
  await feed(echo("e3", C(3), "2026-12-18T10:00:00Z", "Hi"));
  await feed(inbound("i3", C(3), "2026-12-19T10:00:00Z", "Interested, tell me more"));
  // 4: they wrote an hour ago → reply soon; they started it
  await feed(inbound("i4", C(4), "2026-12-21T11:00:00Z", "Saw your post"));
  // 5: three messages from us over a month, never a reply → no response
  for (const [i, d] of ["2026-11-01", "2026-11-10", "2026-11-20"].entries()) await feed(echo(`e5${i}`, C(5), `${d}T10:00:00Z`, "Following up"));
  const { outreach } = await loadAccountView(store, a, NOW);
  const status = Object.fromEntries(outreach.map((r) => [r.contactPhone, r.status]));
  assert.deepEqual(status, { [C(1)]: "follow_up_due", [C(2)]: "waiting_for_reply", [C(3)]: "needs_our_reply", [C(4)]: "reply_soon", [C(5)]: "no_response" });
  const row3 = outreach.find((r) => r.contactPhone === C(3))!;
  assert.deepEqual([row3.startedBy, row3.replied, row3.outbound, row3.inbound], ["us", true, 1, 1]);
  assert.equal(outreach.find((r) => r.contactPhone === C(4))!.startedBy, "them");
  assert.equal(outreach[0].status, "needs_our_reply", "most urgent first");
  assert.ok(outreach.every((r) => r.historyComplete === false), "no history sync yet: rows say so");
  assert.ok(outreach.every((r) => r.evidence.excerpt.length > 0));
});

await test("outreach: a deleted last message is cited without its text; thresholds are configurable", async () => {
  const engine = new CommunicationEngine();
  const a = await engine.addAccount({ merchantId: PILOT_MERCHANT, providerKind: "meta_cloud_api", label: "x", purpose: "synthetic", consent: null }, meta);
  engine.ingest(PILOT_MERCHANT, a.id, echo("e1", ANITA, "2026-12-20T10:00:00Z", "Wrong chat, sorry"));
  engine.ingest(PILOT_MERCHANT, a.id, echo("e2", ANITA, "2026-12-20T10:01:00Z", "x"));
  engine.ingest(PILOT_MERCHANT, a.id, envelope("smb_message_echoes", { message_echoes: [{ from: BUSINESS, to: ANITA, id: "e3", timestamp: t("2026-12-20T10:02:00Z"), type: "revoke", revoke: { original_message_id: "e2" } }] }));
  const [row] = outreachTracker(engine, PILOT_MERCHANT, NOW, { followUpDays: 1 });
  assert.equal(row.status, "follow_up_due");
  assert.equal(row.evidence.excerpt, "(deleted)");
});

// ── Durability, access and read-only guarantees ─────────────────────────────
await test("restart: rebuilding from stored events gives the same chats, edits and statuses", async () => {
  const store = new MemoryPilotStore([account()]);
  const a = account();
  await ingestPayload(store, a, meta, echo("e1", ANITA, "2026-12-20T08:00:00Z", "Hello"), "webhook");
  await ingestPayload(store, a, meta, envelope("messages", { statuses: [{ id: "e1", status: "read", timestamp: t("2026-12-20T08:05:00Z"), recipient_id: ANITA }] }), "webhook");
  await ingestPayload(store, a, meta, inbound("i1", ANITA, "2026-12-20T09:00:00Z", "Hi"), "webhook");
  await ingestPayload(store, a, meta, envelope("messages", { messages: [{ from: ANITA, id: "x1", timestamp: t("2026-12-20T09:01:00Z"), type: "edit", edit: { original_message_id: "i1", message: { type: "text", text: { body: "Hi there" } } } }] }), "webhook");
  const one = await loadAccountView(store, a, NOW);
  const two = await loadAccountView(store, a, NOW);
  const shape = (v: typeof one) => v.view.messages.map((m) => [m.providerMessageId, m.status, m.revisions.at(-1)?.text ?? null]).sort();
  assert.deepEqual(shape(one), [["e1", "read", null], ["i1", null, "Hi there"]]);
  assert.deepEqual(shape(two), shape(one));
});

await test("access: each user sees only accounts that list them", () => {
  const accounts = [account(), account({ id: "a2", viewerUserIds: ["user-maadhavan"], ownerUserId: "user-maadhavan" })];
  assert.deepEqual(visibleAccounts(accounts, "user-advik").map((a) => a.id), [account().id]);
  assert.deepEqual(visibleAccounts(accounts, null), []);
  assert.deepEqual(visibleAccounts(accounts, "someone-else"), []);
});

await test("read-only: no provider can send, and pilot code makes no POST to WhatsApp", async () => {
  for (const p of [meta, pk]) {
    assert.equal(p.capabilities().outbound_send.support, "unsupported");
    assert.ok(!Object.getOwnPropertyNames(Object.getPrototypeOf(p)).some((n) => /send|reply|broadcast/i.test(n)), `${p.kind} has no send method`);
  }
  for (const file of ["lib/communication-lab/providers/meta-cloud.ts", "lib/communication-lab/providers/periskope.ts", "lib/communication-pilot/service.ts", "lib/communication-pilot/policy.ts", "lib/communication-pilot/store.ts", "lib/communication-pilot/outreach.ts"]) {
    const src = await readFile(file, "utf8");
    assert.ok(!/method:\s*"POST"|\/messages"\s*,\s*\{|message\/send|graph\.facebook\.com/.test(src), `${file} has no outbound write`);
  }
});

// ── Personal number on Periskope: only contacts the owner picks ─────────────
await test("personal number: nothing is stored until the owner tracks a contact; tracking reads only that chat's history", async () => {
  const a = account({ providerKind: "periskope", routingKey: BUSINESS, ownerUserId: "user-j", viewerUserIds: ["user-j"], chatPolicy: parsePolicy({ mode: "allowlist", numbers: [], groups: [] }) });
  const store = new MemoryPilotStore([a]);
  const hook = async (data: Record<string, unknown>) => {
    const raw = Buffer.from(JSON.stringify({ event_type: "message.created", data, org_id: "o", timestamp: "2026-12-20T09:00:00Z" }));
    return JSON.parse((await handlePeriskopeWebhook(store, new Uint8Array(raw), createHmac("sha256", "synthetic-periskope-secret").update(raw).digest("hex"), ENV)).body);
  };
  // Friends and family write; nothing is kept.
  assert.equal((await hook(pmsg({ message_id: "f1", chat_id: `${FAMILY}@c.us`, sender_phone: `${FAMILY}@c.us`, body: "Call mum" }))).skippedChat, 1);
  assert.equal((await hook(pmsg({ message_id: "a0" }))).skippedChat, 1, "an outreach contact is not kept before it is tracked");
  assert.equal(store.rows.length, 0);

  const calls: string[] = [];
  const fakeFetch = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ messages: [pmsg({ message_id: "a0" }), pmsg({ message_id: "a-1", from_me: true, sender_phone: `${BUSINESS}@c.us`, body: "Hi Anita, this is J", timestamp: "2026-12-19T09:00:00.000Z" })] }), { status: 200 });
  }) as typeof fetch;
  const reader = new PeriskopeProvider({ token: "k", phone: BUSINESS, historyChats: [ANITA], fetch: fakeFetch });
  const r = await trackNumber(store, a, "+91 90000 00101", reader);
  assert.equal(r.phone, ANITA);
  assert.equal(r.history!.kept, 2);
  assert.deepEqual(calls.map((u) => decodeURIComponent(u.split("/chats/")[1].split("/")[0])), [`${ANITA}@c.us`], "only the tracked chat is requested");
  assert.deepEqual(store.list[0].chatPolicy.numbers, [ANITA]);

  assert.equal((await hook(pmsg({ message_id: "a1", body: "Sounds good" }))).kept, 1, "new messages from a tracked contact are kept");
  assert.equal((await hook(pmsg({ message_id: "f2", chat_id: `${FAMILY}@c.us`, sender_phone: `${FAMILY}@c.us` }))).skippedChat, 1);
  const { outreach } = await loadAccountView(store, store.list[0], NOW);
  assert.deepEqual(outreach.map((o) => [o.contactPhone, o.startedBy, o.inbound, o.outbound]), [[ANITA, "us", 2, 1]]);
  assert.ok(!JSON.stringify(store.rows).includes(FAMILY));

  assert.equal(await untrackNumber(store, store.list[0], ANITA), 3, "stopping deletes the chat");
  assert.equal(store.rows.length, 0);
  assert.equal((await hook(pmsg({ message_id: "a2" }))).skippedChat, 1, "and stops new messages");
});

await test("personal number: only the owner manages tracking; bad input and the wrong mode are refused", async () => {
  const a = account({ providerKind: "periskope", routingKey: BUSINESS, ownerUserId: "user-j", viewerUserIds: ["user-j", "user-maadhavan"], chatPolicy: parsePolicy({ mode: "allowlist", numbers: [], groups: [] }) });
  assert.equal(canManage(a, "user-j"), true);
  assert.equal(canManage(a, "user-maadhavan"), false, "a viewer cannot change which chats are read");
  assert.equal(canManage(a, null), false);
  assert.equal(canManage({ ...a, state: "revoked" }, "user-j"), false);
  const store = new MemoryPilotStore([a]);
  const never = new PeriskopeProvider({ token: "k", phone: BUSINESS, historyChats: [], fetch: (async () => { throw Error("must not be called"); }) as unknown as typeof fetch });
  await assert.rejects(trackNumber(store, a, "12", never), /country code/);
  await assert.rejects(trackNumber(store, a, BUSINESS, never), /own number/);
  await assert.rejects(trackNumber(store, account({ providerKind: "periskope" }), ANITA, never), /allowlist/);
  await assert.rejects(trackNumber(store, { ...a, state: "revoked" }, ANITA, never), /revoked/);
  assert.deepEqual(store.list[0].chatPolicy.numbers, []);
});

// ── HQ Today ────────────────────────────────────────────────────────────────
await test("today: only replies and follow-ups, only for founders the account lists, named or masked, no message text", async () => {
  const a = account({ ownerUserId: "advik", viewerUserIds: ["advik"], chatPolicy: parsePolicy({ mode: "allowlist", numbers: [ANITA, RAVI, "919000000203", "919000000204"], groups: [], names: { [ANITA]: "Anita" } }) });
  const store = new MemoryPilotStore([a]);
  const feed = (body: unknown) => ingestPayload(store, a, meta, body, "webhook");
  await feed(echo("e1", ANITA, "2026-12-18T10:00:00Z", "Hi Anita"));                       // follow-up due (3 days)
  await feed(echo("e2", RAVI, "2026-12-18T09:00:00Z", "Hi Ravi"));
  await feed(inbound("i2", RAVI, "2026-12-19T10:00:00Z", "Price list please, secret detail"));  // needs our reply (2 days)
  await feed(echo("e3", "919000000203", "2026-12-21T10:00:00Z", "Hi"));                    // waiting: not on Today
  await feed(inbound("i4", "919000000204", "2026-12-21T11:30:00Z", "Hello"));              // reply soon: not on Today
  const rows = (await whatsappAttention(store, "advik", NOW))!;
  assert.deepEqual(rows.map((r) => [r.kind, r.contact, r.waited, r.mine]), [["reply", "+91 90•••••102", "2 days", true], ["follow_up", "Anita", "3 days", true]]);
  assert.ok(!JSON.stringify(rows).includes("secret") && !JSON.stringify(rows).includes(RAVI), "no message text and no full number");
  assert.deepEqual(await whatsappAttention(store, "mady", NOW), null, "a founder the account does not list sees nothing");
  assert.deepEqual(await whatsappAttention(new MemoryPilotStore([{ ...a, state: "revoked" }]), "advik", NOW), []);

  const items = attentionItems({ jobs: [], devices: [], whatsapp: rows }, defaultContext(NOW.getTime()));
  assert.deepEqual(items.map((i) => [i.kind, i.title, i.detail, i.action, i.href]), [
    ["whatsapp", "Reply to +91 90•••••102", "Their message has waited 2 days", "Open chats", "/internal/communication-pilot"],
    ["whatsapp", "Follow up with Anita", "No answer for 3 days", "Open chats", "/internal/communication-pilot"],
  ]);
  assert.equal(items[0].tone, "warn");
});

// ── HQ's own connector on a founder's Mac (hq-whatsapp-mac) ─────────────────
const SG = "6581234567"; // ten digits: must not be read as an Indian mobile
const mac = (numbers = [ANITA], over: Partial<PilotAccount> = {}) => account({ providerKind: "linked_device", routingKey: BUSINESS, ownerUserId: "advik", viewerUserIds: ["advik"], chatPolicy: parsePolicy({ mode: "allowlist", numbers: numbers.map((n) => `+${n}`), groups: [] }), ...over });
const at = (iso: string) => Date.parse(iso);
const said = (chat: string, id: string, me: boolean, when: string, text: string) => ({ t: "message", chat, id, me, at: at(when), text, media: null, reply: null, name: null });

await test("connector: what the Mac reads arrives in HQ, HQ filters it again, and Today shows it", async () => {
  const a = mac([ANITA, SG]);
  const store = new MemoryPilotStore([a], () => NOW);
  const { tracked } = (await handleConnector(store, a, { action: "sync", state: "connected" })).body as { tracked: string[] };
  assert.deepEqual(tracked, [ANITA, SG]);
  const wire = translator({ tracked: () => new Set(tracked), self: () => BUSINESS, normalize: (m: unknown) => m });
  const raw = (chat: string, id: string, fromMe: boolean, when: string, conversation: string) => ({ key: { remoteJid: `${chat}@s.whatsapp.net`, id, fromMe }, messageTimestamp: at(when) / 1000, message: { conversation } });
  const events = await wire.messages([raw(ANITA, "O1", true, "2026-12-15T10:00:00Z", "Hi Anita"), raw(SG, "S1", false, "2026-12-19T10:00:00Z", "Send prices"), raw(FAMILY, "F1", false, "2026-12-19T10:00:00Z", "Dinner")]);
  assert.equal(events.length, 2);
  // Even if the Mac were wrong and sent an untracked chat, HQ drops it.
  const sent = await handleConnector(store, a, { action: "events", events: [...events, said(FAMILY, "F2", false, "2026-12-19T10:00:00Z", "Dinner"), { t: "nonsense" }] });
  assert.deepEqual([sent.status, sent.body.kept, sent.body.skippedChat, sent.body.malformed], [200, 2, 1, 1]);
  assert.equal((await handleConnector(store, a, { action: "events", events })).body.duplicate, 2, "sending again stores nothing new");
  assert.ok(!JSON.stringify(store.rows).includes(FAMILY) && !JSON.stringify(store.rows).includes("Dinner"));
  assert.deepEqual((await whatsappAttention(store, "advik", NOW))!.map((r) => [r.kind, r.contact]), [["reply", maskOf(SG)], ["follow_up", maskOf(ANITA)]]);
  const view = await loadAccountView(store, a, NOW);
  assert.deepEqual(view.outreach.map((r) => r.contactPhone).sort(), [ANITA, SG].sort());
  assert.equal(await untrackNumber(store, a, `+${SG}`), 1, "stopping deletes a foreign contact's chat too");
});

await test("connector: one contact cannot change another's message by reusing its id, nor yours", async () => {
  const a = mac([ANITA, RAVI]);
  const store = new MemoryPilotStore([a]);
  const send = (events: unknown[]) => handleConnector(store, a, { action: "events", events });
  await send([said(ANITA, "SAME", false, "2026-12-20T09:00:00Z", "Anita's words"), said(ANITA, "MINE", true, "2026-12-20T09:01:00Z", "My words")]);
  await send([{ t: "edit", chat: RAVI, id: "SAME", me: false, at: NOW.getTime(), text: "forged" }, { t: "delete", chat: RAVI, id: "SAME", me: false, at: NOW.getTime() }, { t: "delete", chat: ANITA, id: "MINE", me: false, at: NOW.getTime() }]);
  assert.deepEqual((await loadAccountView(store, a, NOW)).view.messages.map((m) => m.state), ["active", "active"]);
  await send([{ t: "edit", chat: ANITA, id: "SAME", me: false, at: NOW.getTime(), text: "Fixed" }, { t: "reaction", chat: ANITA, me: false, at: NOW.getTime(), target: { id: "MINE", me: true }, emoji: "👍" }]);
  const messages = (await loadAccountView(store, a, NOW)).view.messages;
  assert.deepEqual([messages[0].revisions.at(-1)?.text, messages[1].reactions.length], ["Fixed", 1]);
});

await test("connector: a key opens one account, is stored only as a hash, and a new key ends the old one", async () => {
  const a = mac();
  const store = new MemoryPilotStore([a, account({ id: "other" })]);
  const key = await createConnectorKey(store, a);
  assert.match(key, /^tfwa_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([...store.keys.values()], [connectorKeyHash(key)]);
  assert.equal((await connectorAccount(store, `Bearer ${key}`))?.id, a.id);
  for (const bad of [null, "", key, "Bearer x", `Bearer tfwa_${"A".repeat(43)}`]) assert.equal(await connectorAccount(store, bad), null);
  await createConnectorKey(store, a);
  assert.equal(await connectorAccount(store, `Bearer ${key}`), null);
  await assert.rejects(createConnectorKey(store, account()), /does not use/);
  assert.equal((await handleConnector(store, { ...a, state: "revoked" }, { action: "sync", state: "connected" })).status, 410);
  assert.equal((await handleConnector(store, mac([], { chatPolicy: parsePolicy({ mode: "denylist", numbers: [], groups: [] }) }), { action: "sync", state: "connected" })).status, 409);
  for (const body of [null, {}, { action: "read" }, { action: "sync", state: "hacked" }, { action: "events", events: [] }, { action: "events", events: Array(201).fill({}) }]) assert.equal((await handleConnector(store, a, body)).status, 400);
});

await test("connector: Today says when the Mac has stopped, before the rows that may be out of date", async () => {
  const a = mac();
  const store = new MemoryPilotStore([a], () => new Date("2026-12-19T00:00:00Z"));
  await handleConnector(store, a, { action: "events", events: [said(ANITA, "A", false, "2026-12-18T09:00:00Z", "Hi")] });
  assert.deepEqual((await whatsappAttention(store, "advik", NOW))!.map((r) => r.kind), ["reply"], "not set up yet is not a problem");
  await createConnectorKey(store, a);
  await store.connectorSeen(a.id, "connected");
  const items = attentionItems({ jobs: [], devices: [], whatsapp: await whatsappAttention(store, "advik", NOW) }, defaultContext(NOW.getTime()));
  assert.deepEqual(items.map((i) => i.title), ["WhatsApp has stopped updating", `Reply to ${maskOf(ANITA)}`]);
  assert.match(items[0].detail, /2 days/);
  assert.deepEqual((await whatsappAttention(store, "advik", new Date("2026-12-19T20:00:00Z")))!.map((r) => r.kind), ["reply"], "a night asleep is normal");
  await store.connectorSeen(a.id, "restricted");
  assert.match((await whatsappAttention(store, "advik", new Date("2026-12-19T00:01:00Z")))![0].contact, /refused the connection/);
});

// ── Groups ──────────────────────────────────────────────────────────────────
const SHOP = "120363000000000001@g.us", KIN = "120363000000000002@g.us", MEENA = "919000000301", RITU = "919000000302";
const jid = (n: string) => `${n}@s.whatsapp.net`;
const groupRaw = (group: string, id: string, who: string | null, when: string, text: string, info?: unknown, name = "Meena") => ({ key: { remoteJid: group, id, fromMe: !who, participant: who ? jid(who) : undefined }, pushName: name, messageTimestamp: at(when) / 1000,
  message: info ? { extendedTextMessage: { text, contextInfo: info } } : { conversation: text } });

await test("groups: the Mac adds only what the owner ticked; HQ never hears a member's number and marks who asked us", async () => {
  const a = mac([]);
  const store = new MemoryPilotStore([a], () => NOW);
  const chosen = await handleConnector(store, a, { action: "track", contacts: [{ phone: ANITA, name: "Anita\n" }], groups: [{ id: SHOP, name: "Kalaa Silks orders", size: 6 }] });
  assert.deepEqual([chosen.status, chosen.body.tracked, chosen.body.groups, chosen.body.account, chosen.body.groupsRefused], [200, [ANITA], [SHOP], a.id, false]);
  const now = store.list[0];
  assert.deepEqual([now.chatPolicy.names, now.chatPolicy.groupInfo], [{ [ANITA]: "Anita" }, { [SHOP]: { name: "Kalaa Silks orders", size: 6 } }]);
  const read = translator({ tracked: () => new Set([SHOP]), self: () => BUSINESS, account: () => a.id, nameOf: async (j: string) => (j.startsWith(RITU) ? "Ritu" : null), normalize: (m: unknown) => m } as never);
  const events = await read.messages([
    groupRaw(SHOP, "G1", null, "2026-12-18T10:00:00Z", "Shall we start?"), groupRaw(SHOP, "G2", RITU, "2026-12-18T11:00:00Z", "Yes", undefined, "Ritu"),
    groupRaw(SHOP, "G3", MEENA, "2026-12-19T10:00:00Z", `@${BUSINESS} job card please, ask @${RITU}`, { mentionedJid: [jid(BUSINESS), jid(RITU)] }), groupRaw(SHOP, "G4", RITU, "2026-12-21T10:00:00Z", "And the GST line", undefined, "Ritu")]);
  const sent = await handleConnector(store, now, { action: "events", events: [...events, { ...events[1], chat: KIN }, { ...events[1], from: MEENA }] });
  assert.deepEqual([sent.body.kept, sent.body.skippedGroup, sent.body.malformed], [4, 1, 1], "another group, and a member sent by number, are refused");
  for (const secret of [MEENA, RITU]) assert.ok(!JSON.stringify(store.rows).includes(secret), "no member's number is stored");
  const { groups, outreach, view } = await loadAccountView(store, now, NOW);
  assert.deepEqual(groups.map((g) => [g.status, g.asker, g.waited, g.ours, g.theirs, g.toUs.size]), [["asked_us", "Meena", "2 days", 1, 3, 1]]);
  assert.deepEqual([outreach.length, view.identities.filter((i) => !i.isBusiness).map((i) => [i.displayName, i.phone]).sort()], [0, [["Meena", null], ["Ritu", null]]]);
  const rows = (await whatsappAttention(store, "advik", NOW))!;
  assert.deepEqual(rows.map((r) => [r.kind, r.group, r.contact, r.waited]), [["reply", true, "Kalaa Silks orders", "2 days"]]);
  assert.ok(!JSON.stringify(rows).includes("job card") && !JSON.stringify(rows).includes("Meena"));
  assert.deepEqual(attentionItems({ jobs: [], devices: [], whatsapp: rows }, defaultContext(NOW.getTime())).map((i) => [i.title, i.detail]), [["Reply in Kalaa Silks orders", "Someone asked you 2 days ago"]]);
  await handleConnector(store, now, { action: "events", events: await read.messages([groupRaw(SHOP, "G5", null, "2026-12-21T11:00:00Z", "Here it is")]) });
  assert.deepEqual(await whatsappAttention(store, "advik", NOW), [], "writing in the group clears it");
  assert.equal(await untrackGroup(store, now, SHOP), 5);
  assert.deepEqual([store.rows.length, store.list[0].chatPolicy.groups, store.list[0].chatPolicy.groupInfo, store.list[0].chatPolicy.numbers], [0, [], undefined, [ANITA]]);
  await assert.rejects(untrackGroup(store, store.list[0], KIN), /not tracked/);
});

await test("groups: one member cannot change another's message; an edit by its own writer counts", async () => {
  const a = mac([], { chatPolicy: parsePolicy({ mode: "allowlist", numbers: [], groups: [SHOP] }) });
  const store = new MemoryPilotStore([a]), M = "a".repeat(20), R = "b".repeat(20);
  const send = (events: unknown[]) => handleConnector(store, a, { action: "events", events });
  const base = { chat: SHOP, id: "SAME", me: false, at: NOW.getTime() };
  await send([{ t: "message", ...base, from: M, text: "Meena's words", media: null, reply: null, name: "Meena", asked: false }]);
  await send([{ t: "edit", ...base, from: R, text: "forged" }, { t: "delete", ...base, from: R }, { t: "delete", ...base, me: true }]);
  assert.deepEqual((await loadAccountView(store, a, NOW)).view.messages.map((m) => [m.state, m.revisions.length]), [["active", 0]], "a forged edit or delete changes nothing");
  await send([{ t: "edit", ...base, from: M, text: "Fixed" }]);
  assert.equal((await loadAccountView(store, a, NOW)).view.messages[0].revisions.at(-1)?.text, "Fixed");
});

await test("groups: when one waits for us, and when it does not", () => {
  const s = (lastOurs: string | null, lastTheirs: string | null, askedAt: string | null) => classifyGroup({ lastOurs, lastTheirs, askedAt }, NOW).status;
  assert.equal(s(null, "2026-12-01T00:00:00Z", null), "quiet", "others talking is never a reason to chase a founder");
  assert.equal(s("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z", null), "quiet");
  assert.equal(s(null, "2026-12-21T11:00:00Z", "2026-12-21T11:00:00Z"), "asked_recently");
  assert.equal(s("2026-12-01T00:00:00Z", "2026-12-20T00:00:00Z", "2026-12-20T00:00:00Z"), "asked_us");
  assert.equal(s("2026-12-20T00:00:00Z", "2026-12-19T00:00:00Z", null), "waiting");
  assert.equal(s("2026-12-17T00:00:00Z", null, null), "follow_up_due");
});

await test("choosing on the Mac: adds only, keeps the owner's names, refuses odd input; HQ and the Mac make the same link", async () => {
  const a = mac([ANITA], { chatPolicy: parsePolicy({ mode: "allowlist", numbers: [`+${ANITA}`], groups: [], names: { [`+${ANITA}`]: "Anita Silks" } }) });
  const store = new MemoryPilotStore([a]);
  const ask = (contacts: unknown, groups: unknown = []) => handleConnector(store, store.list[0], { action: "track", contacts, groups });
  assert.deepEqual((await ask([{ phone: SG, name: "Wei" }, { phone: ANITA, name: "someone else" }])).body.tracked, [ANITA, SG]);
  assert.deepEqual(store.list[0].chatPolicy.names, { [ANITA]: "Anita Silks", [SG]: "Wei" });
  for (const [c, g] of [["all", []], [[{ phone: "abc" }], []], [[{ phone: BUSINESS }], []], [[], [{ id: "1@s.whatsapp.net", name: "x" }]], [[], [{ id: SHOP }]], [[], Array.from({ length: 31 }, (_, i) => ({ id: `12036300000000${i + 10}@g.us`, name: "g" }))]] as const) assert.equal((await ask(c, g)).status, 400);
  assert.deepEqual(store.list[0].chatPolicy.numbers, [ANITA, SG], "a refused choice changes nothing");
  await trackNumber(store, store.list[0], `+${RAVI}`); await untrackNumber(store, store.list[0], `+${SG}`);
  assert.deepEqual(store.list[0].chatPolicy.numbers, [ANITA, RAVI]);
  assert.equal(await pickerLink(store, store.list[0], new Date()), null, "no key, no link");
  const key = await createConnectorKey(store, store.list[0]);
  assert.equal(await pickerLink(store, store.list[0], new Date()), link(key));
  assert.ok(!(await pickerLink(store, store.list[0], new Date()))!.includes(connectorKeyHash(key)));
});

// ── SQL (optional: needs a disposable loopback Postgres; recreates the threadflo_hq schema there) ──
const dbUrl = process.env.COMMS_PILOT_TEST_DATABASE_URL;
if (dbUrl) {
  const { Pool } = await import("pg");
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(dbUrl).hostname), "SQL tests only run against a loopback database");
  const admin = new Pool({ connectionString: dbUrl, max: 1 });
  const migration = await readFile("supabase/hq/009_whatsapp.sql", "utf8");
  await admin.query(`drop schema if exists threadflo_hq cascade;
    do $r$ begin
      if not exists (select 1 from pg_roles where rolname = 'threadflo_hq_writer') then create role threadflo_hq_writer nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
    end $r$;
    create schema threadflo_hq; grant usage on schema threadflo_hq to threadflo_hq_writer;`);
  await admin.query(migration);
  await admin.query(migration); // safe to run again
  const connectorMigration = await readFile("supabase/hq/010_whatsapp_connector.sql", "utf8");
  await admin.query(connectorMigration);
  await admin.query(connectorMigration);
  // The app connects as a login that has only threadflo_hq_writer: test as exactly that role.
  const pool = new Pool({ connectionString: dbUrl, max: 1 });
  pool.on("connect", (client) => { void client.query("set role threadflo_hq_writer"); });
  const store = new SqlPilotStore(pool);
  const OWNER = "11111111-1111-4111-8111-111111111111";
  const insertAccount = (over: Record<string, unknown> = {}) => {
    const row = { label: "Synthetic", provider_kind: "meta_cloud_api", routing_key: PNID, owner_user_id: OWNER, viewer_user_ids: [OWNER], chat_policy: { mode: "denylist", numbers: [FAMILY], groups: [] }, consent: { grantedBy: "synthetic", grantedAt: "2026-12-21", scope: "test" }, retention_days: 365, ...over };
    return admin.query(`insert into threadflo_hq.whatsapp_accounts (label, provider_kind, routing_key, owner_user_id, viewer_user_ids, chat_policy, consent, retention_days)
      values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8) returning id`, [row.label, row.provider_kind, row.routing_key, row.owner_user_id, JSON.stringify(row.viewer_user_ids), JSON.stringify(row.chat_policy), JSON.stringify(row.consent), row.retention_days]);
  };

  await test("sql: constraints refuse an owner who is not a viewer, a bad policy, missing consent and a non-numeric route", async () => {
    await assert.rejects(insertAccount({ viewer_user_ids: [] }), /whatsapp_accounts_viewers/);
    await assert.rejects(insertAccount({ chat_policy: { mode: "all", numbers: [], groups: [] } }), /whatsapp_accounts_policy/);
    await assert.rejects(insertAccount({ consent: {} }), /whatsapp_accounts_consent/);
    await assert.rejects(insertAccount({ routing_key: "abc" }), /routing_key/);
  });

  await test("sql (as the HQ writer role): store, deduplicate, page past 1000, summarise, set policy, forget a chat", async () => {
    const { rows: [row] } = await insertAccount({ retention_days: 30 });
    const a = (await store.accounts()).find((x) => x.id === row.id)!;
    assert.deepEqual(a.chatPolicy.numbers, [FAMILY]);
    await ingestPayload(store, a, meta, echo("old", RAVI, "2026-10-01T10:00:00Z", "Old intro"), "webhook");
    await ingestPayload(store, a, meta, envelope("messages", { statuses: [{ id: "old", status: "read", timestamp: t("2026-10-01T11:00:00Z"), recipient_id: RAVI }] }), "webhook");
    await ingestPayload(store, a, meta, inbound("new", ANITA, "2026-12-20T09:00:00Z", "Hello"), "webhook");
    await ingestPayload(store, a, meta, inbound("new", ANITA, "2026-12-20T09:00:00Z", "Hello"), "webhook");
    assert.equal((await store.events(a.id)).length, 3, "duplicate delivery stored once");
    assert.deepEqual([...(await store.knownMessageIds(a.id, ["old", "new", "nope"]))].sort(), ["new", "old"]);
    const summaries = await store.chatSummaries([a.id]);
    assert.deepEqual(summaries.map((x) => [x.conversationKey, x.startedByUs, x.ours, x.theirs]).sort(), [[ANITA, false, 0, 1], [RAVI, true, 1, 0]]);
    const many = Array.from({ length: 1205 }, (_, i) => ({ type: "unsupported" as const, providerEventKey: `bulk:${i}`, providerType: "x", at: "2026-12-20T00:00:00Z" }));
    assert.equal(await store.append(a, "webhook", many), 1205);
    assert.equal((await store.events(a.id)).length, 1208, "reads page past 1000 rows");
    await store.setPolicy(a.id, parsePolicy({ mode: "allowlist", numbers: [RAVI, ANITA], groups: [], names: { [ANITA]: "Anita" } }));
    assert.deepEqual((await store.accounts()).find((x) => x.id === a.id)!.chatPolicy.names, { [ANITA]: "Anita" });
    assert.equal(await store.forgetChat(a.id, ANITA), 1);
    assert.equal((await store.recentLog(a.id, 2)).length, 2);
  });

  await test("sql: retention purge and account deletion (admin); the writer cannot change an account's owner or number", async () => {
    const { rows: [{ id }] } = await admin.query("select id from threadflo_hq.whatsapp_accounts limit 1");
    const purged = await admin.query<{ deleted: number }>("select * from threadflo_hq.whatsapp_purge_expired($1)", [NOW.toISOString()]);
    assert.deepEqual(purged.rows.map((p) => p.deleted), [2], "the 81-day-old message and its status are past 30-day retention");
    await assert.rejects(pool.query("update threadflo_hq.whatsapp_accounts set owner_user_id = gen_random_uuid() where id = $1", [id]), /permission denied/);
    await assert.rejects(pool.query("update threadflo_hq.whatsapp_accounts set routing_key = '123456789' where id = $1", [id]), /permission denied/);
    await assert.rejects(pool.query("select threadflo_hq.whatsapp_delete_account($1)", [id]), /permission denied/);
    const { rows: [{ n }] } = await admin.query("select threadflo_hq.whatsapp_delete_account($1) as n", [id]);
    assert.equal(n, 1205);
    assert.equal((await admin.query("select count(*)::int n from threadflo_hq.whatsapp_events")).rows[0].n, 0);
  });

  await test("sql (as the HQ writer role): a Mac account keeps to an allowlist; its key, state and events are stored", async () => {
    const policy = { mode: "allowlist", numbers: [ANITA, SG], groups: [] };
    const linked = { provider_kind: "linked_device", routing_key: BUSINESS, chat_policy: policy };
    await assert.rejects(insertAccount({ ...linked, chat_policy: { mode: "denylist", numbers: [], groups: [] } }), /whatsapp_accounts_linked_allowlist/);
    await assert.rejects(insertAccount({ ...linked, chat_policy: { ...policy, groups: [SHOP] } }), /whatsapp_accounts_linked_allowlist/);
    const { rows: [{ id }] } = await insertAccount(linked);
    const fresh = async () => (await store.accounts()).find((x) => x.id === id)!;
    assert.deepEqual((await fresh()).chatPolicy.numbers, [ANITA, SG], "a stored ten-digit foreign number stays as it is");
    const key = await createConnectorKey(store, await fresh());
    const a = (await connectorAccount(store, `Bearer ${key}`))!;
    assert.equal(a.id, id);
    await handleConnector(store, a, { action: "sync", state: "connected" });
    assert.ok((await fresh()).connector?.connectedAt);
    await handleConnector(store, a, { action: "sync", state: "logged_out" });
    assert.deepEqual([(await fresh()).connector?.state, Boolean((await fresh()).connector?.connectedAt)], ["logged_out", true]);
    assert.equal((await handleConnector(store, a, { action: "events", events: [said(SG, "S1", false, "2026-12-19T10:00:00Z", "नमस्ते")] })).body.kept, 1);
    assert.equal(await untrackNumber(store, a, `+${SG}`), 1);
    await admin.query("select threadflo_hq.whatsapp_delete_account($1)", [id]);
  });

  await test("sql (as the HQ writer role): groups wait for migration 015, people do not; then groups are stored and summarised", async () => {
    const { rows: [{ id }] } = await insertAccount({ provider_kind: "linked_device", routing_key: BUSINESS, chat_policy: { mode: "allowlist", numbers: [], groups: [] } });
    const fresh = async () => (await store.accounts()).find((x) => x.id === id)!;
    const choose = async () => (await handleConnector(store, await fresh(), { action: "track", contacts: [{ phone: ANITA, name: "Anita" }], groups: [{ id: SHOP, name: "Kalaa Silks orders", size: 6 }] })).body;
    assert.deepEqual([(await choose()).groupsRefused, (await fresh()).chatPolicy.numbers, (await fresh()).chatPolicy.groups], [true, [ANITA], []]);
    const groupsMigration = await readFile("supabase/hq/015_whatsapp_groups.sql", "utf8");
    await admin.query(groupsMigration); await admin.query(groupsMigration);
    assert.deepEqual([(await choose()).groupsRefused, (await fresh()).chatPolicy.groups, (await fresh()).chatPolicy.groupInfo?.[SHOP].name], [false, [SHOP], "Kalaa Silks orders"]);
    for (const groups of [["all"], [5], [`${SHOP} `], Array.from({ length: 31 }, (_, i) => `12036300000000${i + 10}@g.us`)]) await assert.rejects(admin.query("update threadflo_hq.whatsapp_accounts set chat_policy = jsonb_set(chat_policy, '{groups}', $2::jsonb) where id = $1", [id, JSON.stringify(groups)]), /linked_allowlist/);
    const M = "a".repeat(20), say = (mid: string, me: boolean, when: string, asked = false) => ({ t: "message", chat: SHOP, id: mid, me, ...(!me && { from: M }), at: at(when), text: "x", media: null, reply: null, name: me ? null : "Meena", asked });
    const memory = new MemoryPilotStore([await fresh()]);
    for (const target of [store, memory]) await handleConnector(target, await fresh(), { action: "events", events: [say("1", false, "2026-12-17T10:00:00Z", true), say("2", true, "2026-12-18T10:00:00Z"), say("3", false, "2026-12-19T10:00:00Z", true), say("4", false, "2026-12-20T10:00:00Z", true), say("5", false, "2026-12-21T10:00:00Z")] });
    const summary = await store.groupSummaries([id]);
    assert.deepEqual(summary, [{ accountId: id, conversationKey: SHOP, lastOurs: "2026-12-18T10:00:00.000Z", lastTheirs: "2026-12-21T10:00:00.000Z", askedAt: "2026-12-19T10:00:00.000Z" }]);
    assert.deepEqual(await memory.groupSummaries([id]), summary, "memory and SQL agree");
    assert.deepEqual((await store.chatSummaries([id])).length, 0);
    const key = await createConnectorKey(store, await fresh());
    assert.equal(await pickerLink(store, await fresh(), new Date()), link(key));
    assert.equal(await untrackGroup(store, await fresh(), SHOP), 5);
    await admin.query("select threadflo_hq.whatsapp_delete_account($1)", [id]);
  });

  await test("sql: client roles cannot read WhatsApp tables", async () => {
    const client = await admin.connect();
    try {
      for (const role of ["authenticated", "anon", "service_role"]) {
        await client.query(`set role ${role}`);
        await assert.rejects(client.query("select * from threadflo_hq.whatsapp_events"), /permission denied/);
        await client.query("reset role");
      }
    } finally {
      await client.query("reset role");
      client.release();
    }
  });
  await pool.end();
  await admin.end();
}

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${r.ok ? "" : `\n${r.detail}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed${dbUrl ? " (including SQL)" : " (SQL skipped: set COMMS_PILOT_TEST_DATABASE_URL)"}`);
process.exit(failed.length ? 1 : 0);
})();
