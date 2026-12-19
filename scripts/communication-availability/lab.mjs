/** Optional synthetic report. Run with node --import tsx from the repository root. */
import { mkdir } from "node:fs/promises";
import lab from "../../lib/communication-lab/lab.ts";
import intelligence from "../../lib/communication-lab/intelligence.ts";
import { assess } from "./candidate.mjs";
import { localPredictor } from "./local-model.mjs";

const { runSyntheticLab, conversationNames } = lab;
const { currentText } = intelligence;
const cache = process.argv[2];
if (!cache) throw new Error("Provide a local synthetic receipt directory");
await mkdir(cache, { recursive: true });
const { engine, insights, view } = await runSyntheticLab();
const labels = conversationNames(view);
const messages = new Map(view.messages.map(m => [m.id, m]));
const inquiries = new Map();
for (const insight of insights) {
  if (!["product_inquiry", "unresolved_product_inquiry"].includes(insight.kind)) continue;
  const id = insight.evidence[0].messageId;
  inquiries.set(id, { id, chat: labels.get(id), question: currentText(messages.get(id)),
    status: "unconfirmed", evidence: null, replyId: null });
}
// Reuse the existing unique-word attribution only where the lab has already identified a pair.
const wordMatches = new Map();
for (const insight of insights) {
  if (insight.kind === "unmet_demand" && insight.evidence.length === 2) {
    wordMatches.set(insight.evidence[1].messageId, insight.evidence[0].messageId);
  }
}
for (const reply of [...view.messages].sort((a,b) => a.sentAt.localeCompare(b.sentAt))) {
  if (reply.direction !== "outbound_observed" || reply.state === "deleted") continue;
  const target = reply.replyToProviderMessageId ? engine.replyTarget(reply) : messages.get(wordMatches.get(reply.id));
  if (!target || target.state === "deleted" || target.conversationId !== reply.conversationId) continue;
  const row = inquiries.get(target.id);
  if (!row) continue;
  const replyText = currentText(reply);
  const result = await assess({ question: row.question, reply: replyText, linked: true }, localPredictor(cache, replyText));
  if (result.status === "unconfirmed" && row.status !== "unconfirmed") continue;
  Object.assign(row, { status: result.status, evidence: result.evidence, replyId: reply.id });
}
const rows = [...inquiries.values()];
console.log(JSON.stringify({ inquiries: rows.length, unmet: rows.filter(r => r.status === "unavailable").length, rows }, null, 2));
