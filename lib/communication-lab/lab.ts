import { CommunicationEngine } from "./engine";
import { baseScenario, LAB_NOW, SYNTHETIC_RECORDS } from "./fixtures";
import { currentText, generateInsights } from "./intelligence";
import type { Message } from "./types";
import { SimulatedProvider, type SimEvent } from "./providers/simulated";

export const LAB_MERCHANT = "lab-merchant-synthetic";
export const OTHER_MERCHANT = "lab-merchant-other";

/** The lab is off unless explicitly enabled; the page also requires an operator. */
export const labEnabled = () => process.env.THREADFLO_COMMUNICATION_LAB === "1";

/** One label per conversation, used by both the conversation list and the insights; repeated names are numbered in list order. */
export function conversationLabels(view: ReturnType<CommunicationEngine["merchantView"]>) {
  const base = (c: (typeof view.conversations)[number]) => `${c.kind === "group" ? "Group" : "Chat"}: ${c.title || "Untitled"}`;
  return new Map(view.conversations.map((c) => {
    const same = view.conversations.filter((o) => base(o) === base(c));
    return [c.id, same.length > 1 ? `${base(c)} (${same.indexOf(c) + 1})` : base(c)];
  }));
}

/** The conversation each message is in, by the label above. */
export function conversationNames(view: ReturnType<CommunicationEngine["merchantView"]>) {
  const labels = conversationLabels(view);
  return new Map(view.messages.map((m) => [m.id, labels.get(m.conversationId) ?? "Unknown conversation"]));
}

/**
 * What a reply quotes. Null when it quotes nothing. Resolved only within the reply's own conversation and
 * provider connection; anything else, including a deleted original, is "unavailable" and shows no text.
 */
export function quotedMessage(engine: CommunicationEngine, message: Message) {
  if (!message.replyToProviderMessageId) return null;
  const target = engine.replyTarget(message);
  if (!target || target.conversationId !== message.conversationId || target.state === "deleted") return { state: "unavailable" as const };
  const text = currentText(target);
  return { state: "resolved" as const, senderId: target.senderId, excerpt: text.length > 80 ? `${text.slice(0, 79)}…` : text };
}

/** Feed a scenario to a provider: some events as history, the rest live, as a real connection would. */
export function feed(engine: CommunicationEngine, provider: SimulatedProvider, merchantId: string, accountId: string, events: SimEvent[], liveFrom = 0) {
  const encoded = events.map((e) => provider.encode(e));
  provider.history = encoded.slice(0, liveFrom).filter((e) => e !== null);
  const notRepresentable = encoded.filter((e) => e === null).length;
  for (const raw of encoded.slice(liveFrom)) if (raw !== null) engine.ingest(merchantId, accountId, raw);
  return { notRepresentable };
}

/** Build the synthetic lab state shown on /internal/communication-lab. */
export async function runSyntheticLab() {
  const started = performance.now();
  const heapBefore = process.memoryUsage().heapUsed;
  const engine = new CommunicationEngine();
  const consent = { grantedBy: "synthetic", grantedAt: LAB_NOW, scope: "synthetic data only" };
  const linked = new SimulatedProvider("simulated_linked_device", { sequences: true });
  const cloud = new SimulatedProvider("simulated_cloud_api");
  const a = await engine.addAccount({ merchantId: LAB_MERCHANT, providerKind: linked.kind, label: "Shop number (simulated linked device)", purpose: "synthetic", consent }, linked);
  const b = await engine.addAccount({ merchantId: LAB_MERCHANT, providerKind: cloud.kind, label: "Second number (simulated Cloud API)", purpose: "synthetic", consent }, cloud);
  const other = new SimulatedProvider("simulated_linked_device");
  const c = await engine.addAccount({ merchantId: OTHER_MERCHANT, providerKind: other.kind, label: "Another merchant", purpose: "synthetic", consent }, other);

  const scenario = baseScenario();
  // The supplier talks to the second number; everything else reaches the shop number.
  const supplier = scenario.filter((e) => "id" in e && /^s\d/.test(e.id));
  const shop = scenario.filter((e) => !supplier.includes(e));
  feed(engine, linked, LAB_MERCHANT, a.id, shop, Math.floor(shop.length / 2));
  await engine.syncHistory(a.id);
  feed(engine, cloud, LAB_MERCHANT, b.id, supplier, 2);
  // One unreadable history event: the account stays incomplete and the page shows the retry checkpoint.
  cloud.history.push({ object: "whatsapp_business_account" });
  await engine.syncHistory(b.id);
  feed(engine, other, OTHER_MERCHANT, c.id, scenario.slice(0, 3));
  // Replays: the same webhook delivered twice.
  engine.ingest(LAB_MERCHANT, a.id, linked.encode(scenario[0]));
  await engine.storeAttachments(a.id);

  const { links, insights } = generateInsights(engine, LAB_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW);
  return {
    engine,
    view: engine.merchantView(LAB_MERCHANT),
    capabilities: { [linked.kind]: linked.capabilities(), [cloud.kind]: cloud.capabilities() },
    cloudNotRepresentable: scenario.filter((e) => cloud.encode(e) === null).length,
    links,
    insights,
    measured: { ms: Math.round(performance.now() - started), heapDeltaKb: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1024) },
  };
}
