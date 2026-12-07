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
import { feed, LAB_MERCHANT, OTHER_MERCHANT, runSyntheticLab } from "@/lib/communication-lab/lab";
import { SimulatedProvider, type SimEvent } from "@/lib/communication-lab/providers/simulated";
import type { ProviderKind } from "@/lib/communication-lab/types";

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
  const { engine, provider, account } = await setup();
  feed(engine, provider, LAB_MERCHANT, account.id, directOnly.slice(0, 5));
  const before = engine.messages.size;
  engine.replaceProvider(account.id, cloud);
  feed(engine, cloud, LAB_MERCHANT, account.id, directOnly);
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
  for (const k of ["product_inquiry", "unavailable_product_request", "price_objection", "purchase_intent", "quotation", "dispatch_claim", "delivery_delay", "completion_claim", "material_request", "production_issue", "work_photo", "unanswered_message", "untrusted_instruction_text"]) assert.ok(kinds.has(k), `missing ${k}`);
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
  const dispatch = lab.insights.find((i) => i.kind === "dispatch_claim")!;
  assert.equal(dispatch.epistemic, "discrepancy");
  assert.match(dispatch.summary, /0 of 30 received/);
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

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.detail ? `\n${r.detail}` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} passed (synthetic only — not evidence of production WhatsApp reliability)`);
process.exit(failed.length ? 1 : 0);
})();
