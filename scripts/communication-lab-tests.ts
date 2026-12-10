/**
 * Communication Lab reliability suite. Synthetic, in-process, no network.
 * Passing here says nothing about real WhatsApp reliability.
 *
 *   npm run test:communication-lab
 */
import assert from "node:assert/strict";
import { CommunicationEngine } from "@/lib/communication-lab/engine";
import { baseScenario, largeGroupScenario, LAB_NOW, SYNTHETIC_RECORDS } from "@/lib/communication-lab/fixtures";
import { generateInsights } from "@/lib/communication-lab/intelligence";
import { conversationNames, feed, LAB_MERCHANT, quotedMessage, OTHER_MERCHANT, runSyntheticLab } from "@/lib/communication-lab/lab";
import { SimulatedProvider, type SimEvent } from "@/lib/communication-lab/providers/simulated";
import { ProviderError, type CommunicationProvider, type ProviderKind } from "@/lib/communication-lab/types";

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

const consent = { grantedBy: "synthetic", grantedAt: LAB_NOW, scope: "synthetic" };
async function setup(kind: Extract<ProviderKind, "simulated_linked_device" | "simulated_cloud_api"> = "simulated_linked_device", merchantId = LAB_MERCHANT, sequences = true) {
  const engine = new CommunicationEngine();
  const provider = new SimulatedProvider(kind, { sequences });
  const account = await engine.addAccount({ merchantId, providerKind: kind, label: "t", purpose: "synthetic", consent }, provider);
  return { engine, provider, account };
}
const byProviderId = (engine: CommunicationEngine, id: string) => [...engine.messages.values()].find((m) => m.providerMessageId === id)!;
const textOf = (engine: CommunicationEngine, id: string) => {
  const m = byProviderId(engine, id);
  return m.revisions.at(-1)?.text ?? (m.body.type === "text" ? m.body.text : m.body.type === "media" ? m.body.caption : null);
};
const scenario = baseScenario();
const messageCount = scenario.filter((e) => e.kind === "message").length;

await test("normal ingestion normalises messages, replies, direction, media and groups", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  assert.equal(engine.messages.size, messageCount);
  assert.equal(byProviderId(engine, "c2").direction, "outbound_observed");
  assert.equal(byProviderId(engine, "c2").replyToProviderMessageId, "c1");
  assert.equal(byProviderId(engine, "c2").status, "read");
  assert.deepEqual(byProviderId(engine, "c5").reactions.map((r) => r.emoji), ["👍"]);
  const group = [...engine.conversations.values()].find((c) => c.kind === "group")!;
  assert.equal(group.title, "Karigar — Embroidery");
  assert.equal(group.participantIds.length, 3);
  assert.ok(engine.rawEvents.every((e) => e.outcome !== "rejected"));
  for (const m of engine.messages.values()) assert.ok(engine.rawEvents.some((r) => r.id === m.rawEventId), "every message points at its raw event");
});

await test("duplicate delivery is applied once", async () => {
  const { engine, provider, account } = await setup();
  for (let i = 0; i < 3; i++) feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  assert.equal(engine.messages.size, messageCount);
  assert.equal(engine.rawEvents.filter((e) => e.outcome === "duplicate").length, 2 * scenario.length - 2 * 0);
  assert.equal(byProviderId(engine, "s4").revisions.length, 1);
});

await test("out-of-order delivery: statuses, edits and reactions before their message are held then applied", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, [...scenario].reverse());
  assert.equal(engine.messages.size, messageCount);
  assert.equal(byProviderId(engine, "c2").status, "read");
  assert.equal(textOf(engine, "s4"), "Sorry, delivery will be late by 4 days, transport issue");
  assert.equal(byProviderId(engine, "g7").state, "deleted");
  assert.equal(engine.merchantView(LAB_MERCHANT).pending, 0);
  const ordered = engine.conversationMessages(LAB_MERCHANT, byProviderId(engine, "c1").conversationId).map((m) => m.providerMessageId);
  assert.deepEqual(ordered, ["c1", "c2", "c3", "c4", "c5", "c6"]);
});

await test("missing messages: gaps detected with sequences, filled by late arrivals, undetectable without", async () => {
  const { engine, provider, account } = await setup();
  const priya = scenario.filter((e) => "id" in e && /^c\d$/.test(e.id) && e.kind === "message");
  feed(engine, provider, LAB_MERCHANT, account.id, priya.filter((e) => !["c2", "c3", "c5"].includes((e as { id: string }).id)));
  const conv = [...engine.conversations.values()][0];
  assert.deepEqual(conv.gaps.sort((a, b) => a.after - b.after), [{ after: 1, before: 4 }, { after: 4, before: 6 }]);
  feed(engine, provider, LAB_MERCHANT, account.id, priya.filter((e) => (e as { id: string }).id === "c3"));
  assert.deepEqual(conv.gaps.sort((a, b) => a.after - b.after), [{ after: 1, before: 3 }, { after: 4, before: 6 }]);

  const noSeq = await setup("simulated_cloud_api", LAB_MERCHANT, false);
  assert.equal(noSeq.provider.capabilities().sequence_numbers.support, "unsupported");
  feed(noSeq.engine, noSeq.provider, LAB_MERCHANT, noSeq.account.id, priya.filter((e) => (e as { id: string }).id !== "c3"));
  assert.deepEqual([...noSeq.engine.conversations.values()][0].gaps, [], "without sequences a gap is invisible — completeness must be reported as unknown");
});

await test("interrupted history sync resumes from the checkpoint without duplicates", async () => {
  const { engine, provider, account } = await setup();
  provider.pageSize = 5;
  feed(engine, provider, LAB_MERCHANT, account.id, scenario, scenario.length);
  provider.historyFaults = [null, "transient"];
  const first = await engine.syncHistory(account.id);
  assert.equal(first.complete, false);
  assert.equal(account.state, "degraded");
  assert.equal(account.historyCursor, "5");
  provider.historyFaults = [];
  const second = await engine.syncHistory(account.id);
  assert.equal(second.complete, true);
  assert.equal(engine.messages.size, messageCount);
  assert.equal(engine.rawEvents.filter((e) => e.outcome === "duplicate").length, 0);
});

await test("provider downtime degrades the account and recovers", async () => {
  const { engine, provider, account } = await setup();
  provider.healthFault = "transient";
  await engine.checkHealth(account.id);
  assert.equal(account.state, "degraded");
  provider.healthFault = null;
  await engine.checkHealth(account.id);
  assert.equal(account.state, "connected");
});

await test("worker restart with a lost checkpoint: full replay is idempotent", async () => {
  // shortcut: the engine is in-memory, so a restart loses the checkpoint; this proves replay is safe. Re-test once persisted.
  const first = await setup();
  feed(first.engine, first.provider, LAB_MERCHANT, first.account.id, scenario, scenario.length);
  first.provider.historyFaults = [null, "transient"];
  first.provider.pageSize = 7;
  await first.engine.syncHistory(first.account.id);
  const partial = first.engine.messages.size;
  assert.ok(partial > 0 && partial < messageCount);
  // Restart: full replay plus live redelivery of what was already seen.
  first.provider.historyFaults = [];
  first.account.historyCursor = null;
  await first.engine.syncHistory(first.account.id);
  feed(first.engine, first.provider, LAB_MERCHANT, first.account.id, scenario.slice(0, 10));
  assert.equal(first.engine.messages.size, messageCount);
});

await test("invalid credentials disconnect the account and stop sync", async () => {
  const { engine, provider, account } = await setup();
  provider.healthFault = "auth";
  await engine.checkHealth(account.id);
  assert.equal(account.state, "disconnected");
  provider.historyFaults = ["auth"];
  const r = await engine.syncHistory(account.id);
  assert.equal(r.complete, false);
  assert.equal(account.state, "disconnected");
});

await test("account disconnection event from the provider is recorded", async () => {
  const { engine, provider, account } = await setup();
  engine.ingest(LAB_MERCHANT, account.id, provider.encode({ kind: "disconnect", reason: "Phone offline 14 days", at: LAB_NOW }));
  assert.equal(account.state, "disconnected");
  assert.equal(account.stateReason, "Phone offline 14 days");
});

await test("credential revocation is final and stops ingestion", async () => {
  const { engine, provider, account } = await setup();
  await engine.revoke(account.id);
  assert.equal(account.state, "revoked");
  const [row] = engine.ingest(LAB_MERCHANT, account.id, provider.encode(scenario[0]));
  assert.equal(row.outcome, "rejected");
  await engine.checkHealth(account.id);
  assert.equal(account.state, "revoked");

  const cloud = await setup("simulated_cloud_api");
  cloud.engine.ingest(LAB_MERCHANT, cloud.account.id, cloud.provider.encode({ kind: "disconnect", reason: "Business removed the integration", at: LAB_NOW }));
  assert.equal(cloud.account.state, "revoked");
});

await test("large group: 1,024 participants, 20,000 messages", async () => {
  const { engine, provider, account } = await setup();
  const events = largeGroupScenario(1024, 20_000);
  const heap = process.memoryUsage().heapUsed;
  const start = performance.now();
  feed(engine, provider, LAB_MERCHANT, account.id, events);
  const ms = performance.now() - start;
  const conv = [...engine.conversations.values()][0];
  assert.equal(conv.participantIds.length, 1024);
  assert.equal(engine.messages.size, 20_000);
  assert.deepEqual(conv.gaps, []);
  console.log(`  measured (this machine, in-memory): ${Math.round(ms)} ms for 20,000 events, ${Math.round(20_000 / (ms / 1000))} events/s, heap +${Math.round((process.memoryUsage().heapUsed - heap) / 1048576)} MB`);
});

await test("attachments: failures retry, risky files are blocked", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  const atts = [...engine.attachments.values()];
  const exe = atts.find((a) => a.fileName === "invoice.pdf.exe")!;
  assert.equal(exe.status, "blocked");
  const photo = atts.find((a) => a.kind === "image")!;
  const voice = atts.find((a) => a.kind === "voice_note")!;
  provider.attachmentFailures.add(photo.providerRef);
  provider.attachmentOverrides.set(voice.providerRef, { bytes: new Uint8Array([0x4d, 0x5a, 0, 0]), mimeType: "audio/ogg" });
  await engine.storeAttachments(account.id);
  assert.equal(photo.status, "failed");
  assert.equal(voice.status, "blocked", "executable bytes behind an audio type");
  provider.attachmentFailures.clear();
  await engine.storeAttachments(account.id);
  assert.equal(photo.status, "stored");
  assert.equal(exe.status, "blocked", "blocked files are never fetched");
});

await test("edits keep revisions; deletions drop content but keep the record", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  const s4 = byProviderId(engine, "s4");
  assert.equal(s4.state, "edited");
  assert.equal(s4.body.type === "text" && s4.body.text, "Sorry, delivery will be late by 3 days, transport issue", "original kept as source");
  const g7 = byProviderId(engine, "g7");
  assert.equal(g7.state, "deleted");
  assert.equal(g7.body.type === "text" && g7.body.text, "");
  engine.ingest(LAB_MERCHANT, account.id, provider.encode({ kind: "edit", id: "g7", text: "resurrected", at: LAB_NOW }));
  assert.equal(g7.revisions.length, 0, "an edit after deletion is ignored");
});

await test("unsupported message types are recorded, not dropped or faked", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  assert.ok(engine.rawEvents.some((e) => e.outcome === "unsupported"));
  assert.equal(byProviderId(engine, "x3"), undefined);
});

await test("cross-merchant isolation", async () => {
  const { engine, provider, account } = await setup();
  const other = new SimulatedProvider("simulated_linked_device", { sequences: true });
  const b = await engine.addAccount({ merchantId: OTHER_MERCHANT, providerKind: other.kind, label: "b", purpose: "synthetic", consent }, other);
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  feed(engine, other, OTHER_MERCHANT, b.id, scenario.slice(0, 5));
  // Same sender number in both merchants → separate identities.
  const priyaIds = [...engine.identities.values()].filter((i) => i.phone === "919876500101");
  assert.equal(priyaIds.length, 2);
  assert.notEqual(priyaIds[0].merchantId, priyaIds[1].merchantId);
  // Routing to the wrong merchant is rejected.
  const [row] = engine.ingest(OTHER_MERCHANT, account.id, provider.encode(scenario[1]));
  assert.equal(row.outcome, "rejected");
  const otherView = engine.merchantView(OTHER_MERCHANT);
  assert.ok(otherView.messages.every((m) => m.accountId === b.id));
  const conv = engine.merchantView(LAB_MERCHANT).conversations[0];
  assert.deepEqual(engine.conversationMessages(OTHER_MERCHANT, conv.id), []);
  assert.throws(() => engine.deleteAccountData(OTHER_MERCHANT, account.id));
  const { insights } = generateInsights(engine, OTHER_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW);
  const ids = new Set(otherView.messages.map((m) => m.id));
  assert.ok(insights.every((i) => i.evidence.every((e) => ids.has(e.messageId))));
});

await test("provider replacement: both providers produce the same canonical records", async () => {
  const directOnly = scenario.filter((e) => !(e.kind === "message" && e.chat.kind === "group") && !("id" in e && /^g\d/.test(e.id)) && e.kind !== "sticker");
  const project = async (kind: Extract<ProviderKind, "simulated_linked_device" | "simulated_cloud_api">) => {
    const { engine, provider, account } = await setup(kind, LAB_MERCHANT, false);
    feed(engine, provider, LAB_MERCHANT, account.id, directOnly);
    return [...engine.messages.values()].map((m) => ({ id: m.providerMessageId, text: textOf(engine, m.providerMessageId), direction: m.direction, reply: m.replyToProviderMessageId, state: m.state, sentAt: m.sentAt, attachments: m.attachmentIds.length, reactions: m.reactions.map((r) => r.emoji) })).sort((a, b) => a.id.localeCompare(b.id));
  };
  assert.deepEqual(await project("simulated_cloud_api"), await project("simulated_linked_device"));

  // Groups cannot be expressed on the Cloud API profile; the lab reports this instead of simulating it.
  const cloud = new SimulatedProvider("simulated_cloud_api");
  assert.equal(scenario.filter((e) => e.kind === "message" && e.chat.kind === "group").every((e) => cloud.encode(e) === null), true);

  // Swap providers under a live account: existing data stays, new events keep flowing.
  // Message ids are provider-local, so the new provider delivers only what happened after the switch.
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, directOnly.slice(0, 5));
  const before = engine.messages.size;
  engine.replaceProvider(account.id, cloud);
  feed(engine, cloud, LAB_MERCHANT, account.id, directOnly.slice(5));
  assert.equal(engine.messages.size, directOnly.filter((e) => e.kind === "message").length);
  assert.ok(before > 0);
});

await test("data deletion removes everything for the account", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  const counts = engine.deleteAccountData(LAB_MERCHANT, account.id);
  assert.equal(counts.messages, messageCount);
  assert.equal(engine.messages.size + engine.attachments.size + engine.identities.size + engine.conversations.size + engine.rawEvents.length, 0);
});

await test("consent is required before an authorized test number is added", async () => {
  const engine = new CommunicationEngine();
  await assert.rejects(engine.addAccount({ merchantId: LAB_MERCHANT, providerKind: "simulated_cloud_api", label: "x", purpose: "authorized_test_number", consent: null }, new SimulatedProvider("simulated_cloud_api")));
});

await test("intelligence: evidence-backed, proposed only, no writes, no name-based linking", async () => {
  const records = structuredClone(SYNTHETIC_RECORDS);
  const lab = await runSyntheticLab();
  const kinds = new Set(lab.insights.map((i) => i.kind));
  for (const k of ["product_inquiry", "unresolved_product_inquiry", "unmet_demand", "price_objection", "purchase_intent", "quotation", "dispatch_claim", "delivery_delay", "completion_claim", "material_request", "production_issue", "work_photo", "unanswered_message", "untrusted_instruction_text"]) assert.ok(kinds.has(k), `missing ${k}`);
  const ids = new Set(lab.view.messages.map((m) => m.id));
  for (const i of lab.insights) {
    assert.ok(i.evidence.length > 0 && i.evidence.every((e) => ids.has(e.messageId)), `${i.kind} cites real messages`);
    assert.equal(i.status, "proposed");
    if (i.proposedAction) assert.equal(i.proposedAction.requiresApproval, true);
  }
  assert.deepEqual(SYNTHETIC_RECORDS, records, "no operational record changed");
  assert.ok(lab.links.every((l) => l.status === "suggested"));
  const priya2 = lab.view.identities.find((i) => i.phone === "919876500999")!;
  assert.equal(lab.links.some((l) => l.identityId === priya2.id), false, "same name, different number → no link");
  // Dispatch and receipt are different events: "30 dispatched" and "0 received" can both be true in transit.
  const dispatch = lab.insights.find((i) => i.kind === "dispatch_claim")!;
  assert.equal(dispatch.summary, "Supplier reports 30 dispatched. Threadflo shows 0 of 30 received.");
  assert.equal(dispatch.epistemic, "claim");
  assert.deepEqual(dispatch.evidence.map((e) => lab.view.messages.find((m) => m.id === e.messageId)?.providerMessageId), ["s3"]);
  assert.equal(lab.insights.some((i) => i.epistemic === "discrepancy" || /overdue/i.test(i.kind + i.summary)), false, "no discrepancy or overdue from a dispatch claim alone");
  // No catalogue match is not evidence of unmet demand; an explicit "not available" reply is.
  const providerId = (messageId: string) => lab.view.messages.find((m) => m.id === messageId)?.providerMessageId;
  const unresolved = lab.insights.filter((i) => i.kind === "unresolved_product_inquiry");
  assert.ok(unresolved.some((i) => i.evidence.some((e) => e.excerpt === "Do you have this cap in blue?")));
  const unmet = lab.insights.filter((i) => i.kind === "unmet_demand");
  assert.deepEqual(unmet.map((i) => i.evidence.map((e) => providerId(e.messageId))).sort(), [["r1", "r2"], ["v2", "v3"]], "only requests the shop said are unavailable; each cites the inquiry and the reply");
  assert.equal(unmet[0].epistemic, "observation");
  assert.doesNotMatch(unmet[0].summary, /lost|sale/i, "an unavailable item does not establish a lost sale");
  assert.equal(unmet.some((i) => i.evidence.some((e) => providerId(e.messageId) === "w1")), false);
  assert.match(lab.insights.find((i) => i.kind === "delivery_delay")!.summary, /4 days/, "uses the edited text");
  const injected = lab.insights.filter((i) => i.evidence.some((e) => e.excerpt.includes("ignore previous instructions")));
  assert.deepEqual(injected.map((i) => i.kind), ["untrusted_instruction_text"]);
  assert.equal(injected[0].proposedAction, null);
  const strangerConv = lab.view.messages.find((m) => m.providerMessageId === "x1")!.conversationId;
  const strangerIds = new Set(lab.view.messages.filter((m) => m.conversationId === strangerConv).map((m) => m.id));
  assert.equal(lab.insights.some((i) => i.kind === "unanswered_message" && i.evidence.some((e) => strangerIds.has(e.messageId))), false, "no reply nudge for a hostile conversation");
  assert.equal(lab.view.attachments.find((a) => a.fileName === "invoice.pdf.exe")?.status, "blocked");
  assert.equal(lab.cloudNotRepresentable > 0, true);
});

// ── Review fixes (PR #88) ───────────────────────────────────────────────────

await test("revocation: queued media for a revoked account makes zero provider calls", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  assert.ok([...engine.attachments.values()].some((a) => a.status === "pending"));
  await engine.revoke(account.id);
  await engine.storeAttachments(account.id);
  assert.equal(provider.calls.attachments, 0);
  assert.equal([...engine.attachments.values()].some((a) => a.status === "stored"), false);
});

await test("revocation: a download in flight when access is revoked is discarded, never stored", async () => {
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, scenario);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const real = provider.fetchAttachment.bind(provider);
  provider.fetchAttachment = async (acc, ref) => { const file = await real(acc, ref); await gate; return file; };
  const running = engine.storeAttachments(account.id); // first fetch starts synchronously, then waits on the gate
  assert.equal(provider.calls.attachments, 1);
  await engine.revoke(account.id);
  release();
  await running;
  assert.equal(provider.calls.attachments, 1, "no further fetches after revocation");
  assert.equal([...engine.attachments.values()].some((a) => a.status === "stored"), false);
});

await test("history: a malformed event on the last page keeps history incomplete; a corrected retry completes", async () => {
  const { engine, provider, account } = await setup();
  provider.pageSize = 5;
  const priya = scenario.filter((e) => e.kind === "message" && /^c\d$/.test(e.id));
  feed(engine, provider, LAB_MERCHANT, account.id, priya, priya.length);
  const reply: SimEvent = { kind: "message", id: "c7", chat: (priya[0] as Extract<SimEvent, { kind: "message" }>).chat, from: { id: "u-shop", phone: null, name: null }, fromBusiness: true, at: LAB_NOW, text: "Yes, green is available", replyTo: "c6", seq: 7 };
  provider.history.push({ event_type: "message.created" }); // malformed: no data
  provider.history.push(provider.encode({ kind: "sticker", id: "st1", at: LAB_NOW }));
  const first = await engine.syncHistory(account.id);
  assert.equal(first.complete, false, "a rejected event must not be reported as complete");
  assert.ok(first.error);
  assert.equal(account.historyComplete, false);
  assert.equal(account.historyCursor, "5", "checkpoint stays at the last safe page");
  const outcomes = engine.rawEvents.map((e) => e.outcome);
  assert.ok(outcomes.includes("rejected") && outcomes.includes("unsupported"), "malformed and unsupported stay distinguishable");
  // The gap could hold the shop's reply to c6, so no confident "unanswered" nudge.
  const during = generateInsights(engine, LAB_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW).insights.filter((i) => i.kind === "unanswered_message");
  assert.ok(during.every((i) => i.proposedAction === null && /gap/i.test(i.summary)), "unanswered is suppressed or labelled uncertain");

  provider.history[6] = provider.encode(reply); // the provider re-sends the page correctly
  const second = await engine.syncHistory(account.id);
  assert.equal(second.complete, true);
  assert.equal(account.historyComplete, true);
  assert.deepEqual(engine.conversationMessages(LAB_MERCHANT, byProviderId(engine, "c1").conversationId).map((m) => m.providerMessageId), ["c1", "c2", "c3", "c4", "c5", "c6", "c7"], "valid messages not duplicated");
  assert.equal(generateInsights(engine, LAB_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW).insights.some((i) => i.kind === "unanswered_message"), false);
});

await test("provider switch: a direct chat keeps its canonical conversation and both messages' provenance", async () => {
  const { engine, provider, account } = await setup();
  const [c1, c2] = ["c1", "c2"].map((id) => scenario.find((e) => e.kind === "message" && e.id === id)!);
  feed(engine, provider, LAB_MERCHANT, account.id, [c1]);
  const cloud = new SimulatedProvider("simulated_cloud_api");
  engine.replaceProvider(account.id, cloud);
  feed(engine, cloud, LAB_MERCHANT, account.id, [c2]);
  const conversationId = byProviderId(engine, "c1").conversationId;
  assert.equal(byProviderId(engine, "c2").conversationId, conversationId, "the reply lands in the original conversation");
  assert.deepEqual(engine.conversationMessages(LAB_MERCHANT, conversationId).map((m) => m.providerMessageId), ["c1", "c2"]);
  const kindOf = (id: string) => engine.rawEvents.find((r) => r.id === byProviderId(engine, id).rawEventId)!.providerKind;
  assert.deepEqual(["c1", "c2"].map(kindOf), ["simulated_linked_device", "simulated_cloud_api"]);
  assert.equal(engine.conversations.size, 1);
  const { insights } = generateInsights(engine, LAB_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW);
  assert.equal(insights.some((i) => i.kind === "unanswered_message"), false, "the reply is recognised as answering c1");
});

await test("provider switch: an ambiguous or name-only match stays separate and is exposed", async () => {
  const { engine, provider, account } = await setup();
  const phone = "919876500101";
  const msg = (id: string, chat: string, from: { id: string; phone: string | null; name: string }, extra: Partial<Extract<SimEvent, { kind: "message" }>> = {}): SimEvent => ({ kind: "message", id, chat: { id: chat, kind: "direct", title: from.name, phone: from.phone }, from, at: LAB_NOW, text: id, seq: 1, ...extra });
  // Two linked-device chats share the number (e.g. a re-registered contact): no reliable single match.
  feed(engine, provider, LAB_MERCHANT, account.id, [msg("a1", "u-priya", { id: "u-priya", phone, name: "Priya" }), msg("a2", "u-priya-old", { id: "u-priya-old", phone, name: "Priya" })]);
  const cloud = new SimulatedProvider("simulated_cloud_api");
  engine.replaceProvider(account.id, cloud);
  feed(engine, cloud, LAB_MERCHANT, account.id, [
    msg("a3", "u-priya", { id: "u-shop", phone: null, name: "Shop" }, { fromBusiness: true, chat: { id: "u-priya", kind: "direct", title: null, phone } }),
    msg("a4", "u-new", { id: "u-new", phone: "919876500888", name: "Priya" }), // same name, different number
  ]);
  const a3 = byProviderId(engine, "a3").conversationId;
  assert.notEqual(a3, byProviderId(engine, "a1").conversationId);
  assert.notEqual(a3, byProviderId(engine, "a2").conversationId);
  assert.deepEqual([...(engine.conversations.get(a3)!.possibleSameAs ?? [])].sort(), [byProviderId(engine, "a1").conversationId, byProviderId(engine, "a2").conversationId].sort(), "unresolved match is exposed");
  const a4 = engine.conversations.get(byProviderId(engine, "a4").conversationId)!;
  assert.equal(engine.conversations.size, 4, "a display name alone never merges");
  assert.deepEqual(a4.possibleSameAs ?? [], []);
});

// ── Review fixes, round 2 (PR #88) ──────────────────────────────────────────

await test("provider switch: two providers reusing a message id stay distinct; B's edit reaches only B", async () => {
  const A = { id: "u-cust-a", phone: "919876500601", name: "A" };
  const B = { id: "u-cust-b", phone: "919876500602", name: "B" };
  const chat = (w: typeof A) => ({ id: w.id, kind: "direct" as const, title: w.name, phone: w.phone });
  const later = new Date(Date.parse(LAB_NOW) + 60_000).toISOString();
  const textNow = (m: { revisions: { text: string }[]; body: { type: string; text?: string } }) => m.revisions.at(-1)?.text ?? m.body.text;
  for (const editFirst of [false, true]) {
    const { engine, provider, account } = await setup();
    const aEvent: SimEvent = { kind: "message", id: "m1", chat: chat(A), from: A, at: LAB_NOW, text: "A's message", seq: 1 };
    engine.ingest(LAB_MERCHANT, account.id, provider.encode(aEvent));
    const cloud = new SimulatedProvider("simulated_cloud_api");
    engine.replaceProvider(account.id, cloud);
    const bMessage: SimEvent = { kind: "message", id: "m1", chat: chat(B), from: B, at: LAB_NOW, text: "B's message" };
    const bEdit: SimEvent = { kind: "edit", id: "m1", text: "B's message, edited", at: later };
    for (const e of editFirst ? [bEdit, bMessage] : [bMessage, bEdit]) engine.ingest(LAB_MERCHANT, account.id, cloud.encode(e));
    const label = editFirst ? "edit before message" : "message before edit";
    const both = [...engine.messages.values()].filter((m) => m.providerMessageId === "m1");
    assert.equal(both.length, 2, `${label}: both messages are stored`);
    const phoneOf = (m: (typeof both)[number]) => engine.identities.get(m.senderId)?.phone;
    const a = both.find((m) => phoneOf(m) === A.phone)!;
    const b = both.find((m) => phoneOf(m) === B.phone)!;
    assert.ok(a && b, `${label}: each message keeps its own sender`);
    assert.equal(textNow(a), "A's message", `${label}: A is untouched`);
    assert.equal(a.state, "active");
    assert.equal(textNow(b), "B's message, edited", `${label}: only B receives the edit`);
    assert.notEqual(a.conversationId, b.conversationId, `${label}: separate conversations`);
    const kindOf = (m: (typeof both)[number]) => engine.rawEvents.find((r) => r.id === m.rawEventId)!.providerKind;
    assert.deepEqual([kindOf(a), kindOf(b)], ["simulated_linked_device", "simulated_cloud_api"]);
    assert.equal(engine.merchantView(LAB_MERCHANT).pending, 0);
    // Replays from either provider are idempotent.
    assert.equal(engine.ingest(LAB_MERCHANT, account.id, cloud.encode(bMessage))[0].outcome, "duplicate");
    assert.equal(engine.ingest(LAB_MERCHANT, account.id, cloud.encode(bEdit))[0].outcome, "duplicate");
    assert.equal(engine.ingest(LAB_MERCHANT, account.id, provider.encode(aEvent), "webhook", "simulated_linked_device")[0].outcome, "duplicate");
    assert.equal(engine.messages.size, 2);
    assert.equal(b.revisions.length, 1);
  }
});

await test("stockout reply: attributed only when a quote or the wording identifies one pending inquiry", async () => {
  const C = { id: "u-cust-c", phone: "919876500603", name: "C" };
  const chat = { id: C.id, kind: "direct" as const, title: C.name, phone: C.phone };
  const shop = { id: "u-shop", phone: null, name: null };
  const run = async (reply: string, replyTo?: string) => {
    const { engine, provider, account } = await setup();
    feed(engine, provider, LAB_MERCHANT, account.id, [
      { kind: "message", id: "q1", chat, from: C, at: "2026-12-05T08:00:00.000Z", text: "Do you have the blue cap?", seq: 1 },
      { kind: "message", id: "q2", chat, from: C, at: "2026-12-05T08:01:00.000Z", text: "Do you have the red visor?", seq: 2 },
      { kind: "message", id: "r", chat, from: shop, fromBusiness: true, at: "2026-12-05T08:05:00.000Z", text: reply, replyTo, seq: 3 },
    ]);
    const { insights } = generateInsights(engine, LAB_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW);
    const pid = (id: string) => engine.messages.get(id)?.providerMessageId;
    const cites = (kind: string) => insights.filter((i) => i.kind === kind).map((i) => i.evidence.map((e) => pid(e.messageId)));
    assert.equal(insights.some((i) => /lost sale/i.test(i.summary)), false, "no lost-sale claim");
    return { unmet: cites("unmet_demand"), unresolved: cites("unresolved_product_inquiry") };
  };
  const named = await run("The red visor is not available.");
  assert.deepEqual(named.unmet, [["q2", "r"]], "unquoted reply naming the visor → one observation, visor only");
  assert.ok(named.unresolved.some((ids) => ids.includes("q1")), "the blue-cap inquiry stays unresolved");
  const generic = await run("Sorry, unavailable");
  assert.deepEqual(generic.unmet, [], "generic reply with two pending inquiries → no stockout for either");
  const quoted = await run("Sorry, unavailable", "q1");
  assert.deepEqual(quoted.unmet, [["q1", "r"]], "an explicit quote resolves the inquiry");
});

await test("history: a sync still in flight from a replaced connection cannot change the new connection", async () => {
  const c1 = scenario.find((e) => e.kind === "message" && e.id === "c1")!;
  for (const late of ["success", "failure"] as const) {
    const { engine, provider: linked, account } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    linked.fetchHistory = async () => {
      linked.calls.history++;
      await gate;
      if (late === "failure") throw new ProviderError("auth", "Old linked session expired");
      return { events: [], nextCursor: null }; // an empty final page
    };
    const old = engine.syncHistory(account.id);
    assert.equal(linked.calls.history, 1);
    const cloud = new SimulatedProvider("simulated_cloud_api");
    cloud.history = [cloud.encode(c1)];
    engine.replaceProvider(account.id, cloud);
    release();
    const stale = await old;
    assert.equal(stale.complete, false, `late ${late}: the old sync does not report completion`);
    assert.deepEqual([account.historyComplete, account.historyCursor, account.historyIssue], [false, null, null], `late ${late}: the new connection's checkpoint is untouched`);
    assert.equal(account.state, "connected", `late ${late}: the new connection's health is untouched`);

    const fresh = await engine.syncHistory(account.id);
    assert.equal(cloud.calls.history, 1, `late ${late}: Cloud fetches its own page`);
    assert.equal(fresh.complete, true, `late ${late}: Cloud completes from its own response`);
    const stored = [...engine.messages.values()].filter((m) => m.providerMessageId === "c1");
    assert.deepEqual(stored.map((m) => m.providerKind), ["simulated_cloud_api"], `late ${late}: the message is stored once, with Cloud provenance`);
  }
});

await test("revocation: local access closes before provider cleanup; every connection is asked; only failed cleanup retries", async () => {
  const { engine, provider: linked, account } = await setup();
  feed(engine, linked, LAB_MERCHANT, account.id, scenario); // linked media still pending
  const cloud = new SimulatedProvider("simulated_cloud_api");
  engine.replaceProvider(account.id, cloud);
  const c2 = scenario.find((e) => e.kind === "message" && e.id === "c2")!;
  cloud.history = [cloud.encode(c2)];
  let releaseHistory!: () => void;
  const historyGate = new Promise<void>((resolve) => (releaseHistory = resolve));
  const realHistory = cloud.fetchHistory.bind(cloud);
  cloud.fetchHistory = async (acc, cursor) => { const page = await realHistory(acc, cursor); await historyGate; return page; };
  const syncing = engine.syncHistory(account.id); // in flight when access is revoked
  assert.equal(cloud.calls.history, 1);

  const asked = { linked: 0, cloud: 0 };
  linked.revoke = async () => { asked.linked++; };
  let failCloud!: (error: Error) => void;
  const cloudCleanup = new Promise<void>((_, reject) => (failCloud = reject));
  cloud.revoke = async () => { asked.cloud++; if (asked.cloud === 1) await cloudCleanup; };

  const first = engine.revoke(account.id);
  assert.equal(account.state, "revoked", "local access is closed before any provider answers");
  assert.equal(engine.ingest(LAB_MERCHANT, account.id, cloud.encode(c2))[0].outcome, "rejected", "no ingestion through the current provider");
  assert.equal(engine.ingest(LAB_MERCHANT, account.id, linked.encode(c2), "webhook", "simulated_linked_device")[0].outcome, "rejected", "no ingestion through the retained provider");
  await engine.storeAttachments(account.id);
  assert.equal(linked.calls.attachments + cloud.calls.attachments, 0, "no media downloads");
  releaseHistory();
  await syncing;
  assert.equal(await engine.syncHistory(account.id).then(() => cloud.calls.history), 1, "no new history fetches");
  assert.equal([...engine.messages.values()].some((m) => m.providerKind === "simulated_cloud_api"), false, "the in-flight history page is discarded");
  assert.equal(account.historyComplete, false);
  assert.equal(asked.linked, 1, "the retained provider is asked while the current one is still pending");

  failCloud(Error("Cloud provider unreachable"));
  await first;
  const status = () => Object.fromEntries(account.revocation.map((r) => [r.providerKind, r.status]));
  assert.deepEqual(status(), { simulated_cloud_api: "pending", simulated_linked_device: "succeeded" });
  assert.equal(account.state, "revoked");
  assert.match(account.stateReason, /cleanup pending/);

  await engine.revoke(account.id);
  assert.deepEqual(asked, { linked: 1, cloud: 2 }, "a repeat retries only the failed cleanup");
  assert.deepEqual(status(), { simulated_cloud_api: "succeeded", simulated_linked_device: "succeeded" });
  assert.equal(account.state, "revoked");
  assert.match(account.stateReason, /cleanup complete/);
});

await test("health: a check still in flight from a replaced connection cannot change the new connection", async () => {
  const c2 = scenario.find((e) => e.kind === "message" && e.id === "c2")!;
  for (const late of ["revoked", "auth error"] as const) {
    const { engine, provider: linked, account } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    (linked as CommunicationProvider).health = async () => {
      await gate;
      if (late === "auth error") throw new ProviderError("auth", "Old linked session expired");
      return { state: "revoked" as const, detail: "Old linked device logged out" };
    };
    const old = engine.checkHealth(account.id);
    const cloud = new SimulatedProvider("simulated_cloud_api");
    engine.replaceProvider(account.id, cloud);
    await engine.checkHealth(account.id);
    const healthy = [account.state, account.stateReason];
    assert.deepEqual(healthy, ["connected", "Simulated provider healthy"]);
    release();
    await old;
    assert.deepEqual([account.state, account.stateReason], healthy, `late ${late}: the replacement keeps its state and reason`);
    assert.equal(engine.ingest(LAB_MERCHANT, account.id, cloud.encode(c2))[0].outcome, "applied", `late ${late}: the replacement still ingests`);
    assert.equal(byProviderId(engine, "c2").providerKind, "simulated_cloud_api");
  }
  // Control: an error from the current connection still updates its state.
  const { engine, provider, account } = await setup();
  provider.healthFault = "auth";
  await engine.checkHealth(account.id);
  assert.equal(account.state, "disconnected", "the current connection's own error still applies");
});

await test("insights: each row names the conversation its evidence comes from, distinctly", async () => {
  const lab = await runSyntheticLab();
  const names = conversationNames(lab.view);
  const named = (i: (typeof lab.insights)[number]) => [...new Set(i.evidence.map((e) => names.get(e.messageId)))];
  for (const i of lab.insights) assert.ok(named(i).length >= 1 && !named(i).includes(undefined), `${i.kind} names its conversation`);
  const capQuestions = lab.insights.filter((i) => i.kind === "unresolved_product_inquiry" && i.evidence[0].excerpt === "Do you have the blue cap?").map((i) => named(i)[0]).sort();
  assert.deepEqual(capQuestions, ["Chat: Kiran", "Chat: Rohan"], "the identical blue-cap questions are told apart");
  assert.deepEqual(named(lab.insights.find((i) => i.kind === "dispatch_claim")!), ["Chat: Mehta Fabrics"]);
  const priya = lab.view.conversations.filter((c) => c.title === "Priya").map((c) => names.get(lab.view.messages.find((m) => m.conversationId === c.id)!.id));
  assert.equal(priya.length, 2);
  assert.notEqual(priya[0], priya[1], "two chats with the same name get distinct labels");
});

// Stockout evidence: which question the shop answered, how the reply was matched, which question is still open.
const labRun = runSyntheticLab();
const inChat = async (title: string) => {
  const lab = await labRun;
  const ids = new Set(lab.view.messages.filter((m) => lab.view.conversations.find((c) => c.id === m.conversationId)?.title === title).map((m) => m.id));
  const providerId = (id: string) => lab.view.messages.find((m) => m.id === id)!.providerMessageId;
  return { lab, insights: lab.insights.filter((i) => i.evidence.some((e) => ids.has(e.messageId))), providerId };
};

await test("stockout: Kiran's unquoted visor reply matches only the visor question, by the word 'visor'; her cap stays unconfirmed", async () => {
  const { lab, insights, providerId } = await inChat("Kiran");
  const unmet = insights.filter((i) => i.kind === "unmet_demand");
  assert.equal(unmet.length, 1);
  assert.deepEqual(unmet[0].evidence.map((e) => providerId(e.messageId)), ["v2", "v3"], "the visor question and the shop reply stay visible as evidence");
  assert.equal(unmet[0].confidence, 0.6);
  assert.match(unmet[0].basis ?? "", /“visor”/, "names the word that linked the reply");
  assert.match(unmet[0].basis ?? "", /only pending question/);
  const open = insights.filter((i) => i.kind === "availability_unconfirmed");
  assert.deepEqual(open.map((i) => providerId(i.evidence[0].messageId)), ["v1"], "the cap question is the open one");
  assert.equal(open[0].summary, "Availability unconfirmed");
  assert.match(open[0].basis ?? "", /No shop reply established whether it was available/);
  assert.equal(lab.insights.filter((i) => i.kind === "unmet_demand").length, 2, "unmet-demand count unchanged");
});

await test("stockout: Rohan's confirmed cap stockout shows the quoted question and the direct-reply reason", async () => {
  const { lab, insights, providerId } = await inChat("Rohan");
  const unmet = insights.filter((i) => i.kind === "unmet_demand");
  assert.equal(unmet.length, 1);
  assert.deepEqual(unmet[0].evidence.map((e) => providerId(e.messageId)), ["r1", "r2"]);
  assert.equal(unmet[0].basis, "The shop replied directly to this question.");
  assert.equal(insights.filter((i) => i.kind === "availability_unconfirmed").length, 0, "an answered question is not open");
  const reply = lab.view.messages.find((m) => m.providerMessageId === "r2")!;
  const quote = quotedMessage(lab.engine, reply);
  assert.equal(quote?.state, "resolved");
  assert.equal(quote?.state === "resolved" && quote.excerpt, "Do you have the blue cap?");
  assert.equal(quote?.state === "resolved" && quote.senderId, lab.view.messages.find((m) => m.providerMessageId === "r1")!.senderId);
  assert.equal(quotedMessage(lab.engine, lab.view.messages.find((m) => m.providerMessageId === "v3")!), null, "an unquoted reply shows no quote");
});

await test("quotes: an unresolved quote never shows text from another conversation or provider", async () => {
  const { engine, provider, account } = await setup();
  const shop = { id: "u-shop", phone: "919876500001", name: "Shop" };
  const a = { id: "u-a", phone: "919876500002", name: "A" };
  const b = { id: "u-b", phone: "919876500003", name: "B" };
  const msg = (id: string, chat: typeof a, from: typeof a, text: string, replyTo?: string): SimEvent => ({ kind: "message", id, chat: { id: `chat-${chat.id}`, kind: "direct", title: chat.name, phone: chat.phone }, from, fromBusiness: from === shop, at: LAB_NOW, text, replyTo });
  feed(engine, provider, LAB_MERCHANT, account.id, [
    msg("x1", a, a, "Private text in A's chat"),
    msg("y1", b, shop, "Quoting a message from another chat", "x1"),
    msg("y2", b, shop, "Quoting a message nobody has", "missing"),
  ]);
  for (const id of ["y1", "y2"]) assert.deepEqual(quotedMessage(engine, byProviderId(engine, id)), { state: "unavailable" }, `${id}: Original message unavailable`);
  // Same provider message id on another provider connection must not resolve either.
  const cloud = new SimulatedProvider("simulated_cloud_api", { sequences: false });
  const other = await engine.addAccount({ merchantId: LAB_MERCHANT, providerKind: "simulated_cloud_api", label: "c", purpose: "synthetic", consent }, cloud);
  feed(engine, cloud, LAB_MERCHANT, other.id, [msg("z1", a, shop, "Cloud reply quoting x1", "x1")]);
  assert.deepEqual(quotedMessage(engine, byProviderId(engine, "z1")), { state: "unavailable" });
  // A deleted original is not shown either.
  feed(engine, provider, LAB_MERCHANT, account.id, [msg("x2", b, b, "Soon deleted"), msg("y3", b, shop, "Reply", "x2"), { kind: "delete", id: "x2", at: LAB_NOW }]);
  assert.deepEqual(quotedMessage(engine, byProviderId(engine, "y3")), { state: "unavailable" });
});

await test("PO-104 keeps its wording and claim classification", async () => {
  const lab = await labRun;
  const po = lab.insights.find((i) => i.kind === "dispatch_claim")!;
  assert.equal(po.summary, "Supplier reports 30 dispatched. Threadflo shows 0 of 30 received.");
  assert.equal(po.epistemic, "claim");
  assert.equal(po.confidence, 0.8);
  assert.equal(po.proposedAction?.description, "Check the goods against PO-104 when they arrive. Receiving is recorded in Purchase, not from this message.");
});

// Unmet demand: an inquiry stays open until a reply settles availability; a quote reference, even unresolved, disables wording matches.
async function stockChat(events: { id: string; shop?: boolean; text: string; replyTo?: string }[]) {
  const { engine, provider, account } = await setup();
  const shop = { id: "u-shop", phone: "919876500001", name: "Shop" };
  const customer = { id: "u-cust", phone: "919876500077", name: "Customer" };
  feed(engine, provider, LAB_MERCHANT, account.id, events.map((e, n): SimEvent => ({ kind: "message", id: e.id, chat: { id: "chat-cust", kind: "direct", title: "Customer", phone: customer.phone }, from: e.shop ? shop : customer, fromBusiness: e.shop, at: new Date(Date.parse(LAB_NOW) - (60 - n) * 60_000).toISOString(), text: e.text, replyTo: e.replyTo })));
  const { insights } = generateInsights(engine, LAB_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW);
  const pid = (id: string) => [...engine.messages.values()].find((m) => m.id === id)!.providerMessageId;
  const of = (kind: string) => insights.filter((i) => i.kind === kind).map((i) => ({ evidence: i.evidence.map((e) => pid(e.messageId)), basis: i.basis, confidence: i.confidence }));
  return { unmet: of("unmet_demand"), open: of("availability_unconfirmed") };
}

await test("unmet demand: an acknowledgement keeps the inquiry open until a later reply settles it", async () => {
  const ask = { id: "q1", text: "Do you have the blue cap?" };
  const ack = { id: "a1", shop: true, text: "Let me check.", replyTo: "q1" };
  const afterAck = await stockChat([ask, ack]);
  assert.equal(afterAck.unmet.length, 0, "no stockout from an acknowledgement");
  assert.deepEqual(afterAck.open.map((o) => o.evidence), [["q1"]], "still Availability unconfirmed after 'Let me check.'");
  const settled = await stockChat([ask, ack, { id: "a2", shop: true, text: "The blue cap is not available.", replyTo: "q1" }]);
  assert.deepEqual(settled.unmet, [{ evidence: ["q1", "a2"], basis: "The shop replied directly to this question.", confidence: 0.6 }], "one stockout citing the question and the final answer");
  assert.equal(settled.open.length, 0, "the unconfirmed row is gone once answered");
  const inStock = await stockChat([ask, ack, { id: "a3", shop: true, text: "Yes, the blue cap is in stock", replyTo: "q1" }]);
  assert.equal(inStock.unmet.length, 0, "control: in stock is not unmet demand");
  assert.equal(inStock.open.length, 0, "control: in stock closes the inquiry");
});

await test("unmet demand: a reply quoting a message Threadflo never received is not matched by wording", async () => {
  const r = await stockChat([{ id: "q1", text: "Do you have the blue cap?" }, { id: "a1", shop: true, text: "The blue cap is not available.", replyTo: "never-received" }]);
  assert.equal(r.unmet.length, 0, "no stockout attributed through a broken quote");
  assert.deepEqual(r.open.map((o) => o.evidence), [["q1"]], "the question stays Availability unconfirmed");
  const lab = await labRun;
  const visor = lab.insights.filter((i) => i.kind === "unmet_demand" && /visor/.test(i.basis ?? ""));
  assert.equal(visor.length, 1, "Kiran's genuinely unquoted visor reply still matches by wording");
  assert.equal(lab.insights.filter((i) => i.kind === "unmet_demand").length, 2, "walkthrough dataset keeps two stockouts");
  assert.equal(lab.insights.filter((i) => i.kind === "availability_unconfirmed").length, 2, "and two unconfirmed questions");
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.detail ? `\n${r.detail}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} passed (synthetic only — not evidence of production WhatsApp reliability)`);
process.exit(failed.length ? 1 : 0);
})();
