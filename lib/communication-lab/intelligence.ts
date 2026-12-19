import { randomUUID } from "node:crypto";
import { normalisePhone } from "@/lib/communications/phone";
import type { CommunicationEngine } from "./engine";
import type { BusinessRecords } from "./fixtures";
import type { Identity, Insight, Message, RecordLink } from "./types";

/**
 * Read-only intelligence over canonical messages. Deterministic rules only:
 * no external AI, so no message leaves the process and no message text can
 * act as an instruction. Every insight cites its messages, is "proposed",
 * and any action it suggests needs a person's approval. Nothing here writes
 * to operational records.
 */

const RULES = "comm-lab-rules@1";

/** Suggest links from a phone match only. Names are never used; nothing is confirmed automatically. */
export function suggestRecordLinks(identities: Identity[], records: BusinessRecords): RecordLink[] {
  const groups = [
    ["customer", records.customers],
    ["supplier", records.suppliers],
    ["employee", records.employees],
    ["external_worker", records.externalWorkers],
  ] as const;
  const links: RecordLink[] = [];
  for (const identity of identities) {
    if (identity.isBusiness || !identity.phone) continue;
    const matches = groups.flatMap(([recordType, rows]) => rows.filter((r) => normalisePhone(r.phone) === identity.phone).map((r) => ({ recordType, recordId: r.id })));
    for (const match of matches) {
      links.push({
        id: randomUUID(),
        merchantId: identity.merchantId,
        identityId: identity.id,
        ...match,
        status: "suggested",
        // A shared number (family phone, shop phone) is common; more than one match halves confidence.
        confidence: matches.length > 1 ? 0.3 : 0.6,
        basis: ["Phone number reported by the provider matches the record", "Not verified with the person"],
      });
    }
  }
  return links;
}

type Ctx = { message: Message; text: string; role: RecordLink["recordType"] | "unknown"; link: RecordLink | null; conversationKind: "direct" | "group" };

export function generateInsights(engine: CommunicationEngine, merchantId: string, records: BusinessRecords, now: string) {
  const view = engine.merchantView(merchantId);
  const links = suggestRecordLinks(view.identities, records);
  const linkFor = new Map(links.filter((l) => l.confidence >= 0.5).map((l) => [l.identityId, l]));
  const insights: Insight[] = [];
  const add = (i: Omit<Insight, "id" | "merchantId" | "status" | "generatedBy">) => insights.push({ ...i, id: randomUUID(), merchantId, status: "proposed", generatedBy: RULES });
  const ev = (m: Message, text: string) => ({ messageId: m.id, excerpt: text.slice(0, 160) });

  for (const conversation of view.conversations) {
    const messages = engine.conversationMessages(merchantId, conversation.id).filter((m) => m.state !== "deleted");
    for (const message of messages) {
      const text = currentText(message);
      if (message.direction !== "inbound") continue;
      const link = linkFor.get(message.senderId) || null;
      const ctx: Ctx = { message, text, role: link?.recordType || "unknown", link, conversationKind: conversation.kind };
      // Role comes from a suggested (unverified) link, so it caps confidence.
      const roleConfidence = link ? 0.8 : 0.5;

      if (looksLikeInstruction(text)) {
        add({ domain: "operations", kind: "untrusted_instruction_text", summary: "Message contains instruction-like text. Treated as data; nothing was acted on.", evidence: [ev(message, text)], confidence: 1, epistemic: "observation", proposedAction: null });
        continue;
      }

      if (ctx.role === "customer" || ctx.role === "unknown") customerRules(ctx, records, add, ev, roleConfidence);
      if (ctx.role === "supplier") supplierRules(ctx, records, add, ev, roleConfidence);
      if (ctx.role === "external_worker" || ctx.role === "employee") productionRules(ctx, records, add, ev, roleConfidence, view.attachments);
    }

    unmetDemand(engine, messages, add, ev);

    // Unanswered: last inbound message with no later business message, older than 4 hours.
    const last = messages.at(-1);
    // Never nudge anyone to reply to a conversation carrying instruction-shaped (possibly hostile) text.
    const untrusted = messages.some((m) => looksLikeInstruction(currentText(m)));
    if (last && last.direction === "inbound" && Date.parse(now) - Date.parse(last.sentAt) > 4 * 3600_000 && !untrusted) {
      const hours = Math.round((Date.parse(now) - Date.parse(last.sentAt)) / 3600_000);
      const title = conversation.title || "conversation";
      // A known gap (missing sequence numbers or unread history) could hold the reply: say so and propose nothing.
      const account = view.accounts.find((a) => a.id === conversation.accountId);
      const gap = conversation.gaps.length > 0 || Boolean(account?.historyIssue);
      if (gap) add({ domain: "operations", kind: "unanswered_message", summary: `Possibly no reply for ${hours} h in "${title}" — history has a known gap that may contain a reply`, evidence: [ev(last, currentText(last))], confidence: 0.4, epistemic: "observation", proposedAction: null });
      else add({ domain: "operations", kind: "unanswered_message", summary: `No reply for ${hours} h in "${title}"`, evidence: [ev(last, currentText(last))], confidence: 0.9, epistemic: "observation", proposedAction: { description: "Reply or mark as not needing a reply", requiresApproval: true } });
    }
  }
  return { links, insights };
}

type Add = (i: Omit<Insight, "id" | "merchantId" | "status" | "generatedBy">) => void;
type Ev = (m: Message, text: string) => { messageId: string; excerpt: string };

function customerRules({ message, text }: Ctx, records: BusinessRecords, add: Add, ev: Ev, c: number) {
  const lower = text.toLowerCase();
  if (INQUIRY.test(lower)) {
    const product = records.products.find((p) => p.terms.some((term) => lower.includes(term)));
    if (product) add({ domain: "customer", kind: "product_inquiry", summary: `Asked about ${product.name}`, evidence: [ev(message, text)], confidence: c, epistemic: "observation", proposedAction: null });
    // No keyword match means Threadflo could not tell which product — not that the shop lacks it.
    else add({ domain: "customer", kind: "unresolved_product_inquiry", summary: "Product inquiry that Threadflo could not match to the catalogue", evidence: [ev(message, text)], confidence: c * 0.8, epistemic: "observation", proposedAction: null, basis: "No catalogue product matched the wording. This says nothing about whether it is in stock." });
  }
  if (/\b(too (high|much)|expensive|discount|kam karo|can you do \d+)/.test(lower)) add({ domain: "customer", kind: "price_objection", summary: "Price objection", evidence: [ev(message, text)], confidence: c, epistemic: "observation", proposedAction: null });
  if (/\b(will (come|buy)|i'?ll (come|take)|book it|confirm|lena hai)\b/.test(lower)) add({ domain: "customer", kind: "purchase_intent", summary: "Said they intend to buy — a claim, not a sale", evidence: [ev(message, text)], confidence: c * 0.8, epistemic: "claim", proposedAction: { description: "Follow up if no sale is recorded", requiresApproval: true } });
  if (/\b(also|in (green|red|blue|black|white|yellow|pink))\b/.test(lower) && lower.includes("?")) add({ domain: "customer", kind: "preference", summary: "Stated a preference", evidence: [ev(message, text)], confidence: c * 0.7, epistemic: "claim", proposedAction: null });
}

function supplierRules({ message, text, link }: Ctx, records: BusinessRecords, add: Add, ev: Ev, c: number) {
  const lower = text.toLowerCase();
  const rate = lower.match(/(?:₹|rs\.?\s?|inr\s?)(\d+(?:\.\d+)?)\s*\/\s*(m|mtr|metre|pc|piece)/);
  if (rate) add({ domain: "supplier", kind: "quotation", summary: `Quoted ₹${rate[1]} per ${rate[2]}`, evidence: [ev(message, text)], confidence: c, epistemic: "claim", proposedAction: null });

  const dispatched = lower.match(/(\d+)\s*(?:pcs|pieces)?\s*(?:dispatched|sent|shipped)/);
  if (dispatched) {
    const qty = Number(dispatched[1]);
    const po = records.purchaseOrders.find((p) => text.includes(p.id) && p.supplierId === link?.recordId);
    // Dispatch and receipt are separate events; goods in transit make both true. Never a discrepancy on its own.
    const summary = po ? `Supplier reports ${qty} dispatched. Threadflo shows ${po.received} of ${po.ordered} received.` : `Supplier reports ${qty} dispatched.`;
    add({ domain: "supplier", kind: "dispatch_claim", summary, evidence: [ev(message, text)], confidence: c, epistemic: "claim", proposedAction: po ? { description: `Check the goods against ${po.id} when they arrive. Receiving is recorded in Purchase, not from this message.`, requiresApproval: true } : null });
  }
  if (/\b(late|delay|delayed|postpone)/.test(lower)) {
    const days = lower.match(/(\d+)\s*days?/);
    add({ domain: "supplier", kind: "delivery_delay", summary: days ? `Says delivery is ${days[1]} days late` : "Says delivery is delayed", evidence: [ev(message, text)], confidence: c, epistemic: "claim", proposedAction: null });
  }
}

function productionRules({ message, text }: Ctx, records: BusinessRecords, add: Add, ev: Ev, c: number, attachments: { id: string; kind: string }[]) {
  const lower = text.toLowerCase();
  const job = records.productionJobs.find((j) => text.includes(j.id));
  const ready = lower.match(/(\d+)\s*(?:pcs|pieces)?\s*(?:ready|done|complete)/);
  if (ready) {
    const qty = Number(ready[1]);
    add({ domain: "production", kind: "completion_claim", summary: job ? `Says ${qty} of ${job.issued} ready on ${job.id}; Threadflo shows ${job.received} received` : `Says ${qty} ready`, evidence: [ev(message, text)], confidence: c, epistemic: "claim", proposedAction: job ? { description: `Count the pieces, then record the receipt in Production for ${job.id}`, requiresApproval: true } : null });
  }
  if (/\b(need|send)\b.*\b(thread|zari|fabric|material|dhaga|button)/.test(lower)) add({ domain: "production", kind: "material_request", summary: job ? `Material requested for ${job.id}` : "Material requested", evidence: [ev(message, text)], confidence: c, epistemic: "claim", proposedAction: { description: "Decide whether to issue material", requiresApproval: true } });
  if (/\b(delay|delayed|broken|problem|issue|kharab)/.test(lower)) add({ domain: "production", kind: "production_issue", summary: job ? `Problem reported on ${job.id}` : "Problem reported", evidence: [ev(message, text)], confidence: c, epistemic: "claim", proposedAction: null });
  const photos = message.attachmentIds.filter((id) => attachments.find((a) => a.id === id)?.kind === "image");
  if (photos.length) add({ domain: "production", kind: "work_photo", summary: job ? `Photo shared for ${job.id}` : "Photo shared in production chat", evidence: [ev(message, text || "[photo]")], confidence: 0.6, epistemic: "observation", proposedAction: null });
}

const INQUIRY = /\b(do you have|available|in stock|milega|hai kya)\b/;
const SAYS_UNAVAILABLE = /\b(not available|unavailable|out of stock|sold out|don'?t have|do not have|nahi hai|khatam)\b/;
const SAYS_AVAILABLE = /\b(yes|haan|in stock|available|we have|have (it|them))\b/; // checked only after SAYS_UNAVAILABLE
const STILL_CHECKING = /\b(let me check|will check|checking|one (min|minute|sec|second)|wait)\b/;
// Words that say nothing about which item was meant. Everything else in a message is treated as naming the item.
const FILLER = new Set("a an the this that these those it its is are was be do does did you your we our i me my have has had any some in on of for to and or with please sorry right now today yet still not no yes ok okay available unavailable stock out sold dont don't hai kya nahi milega ji sir madam ma'am".split(" "));
const itemWords = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9']+/g) || []).filter((w) => w.length > 1 && !FILLER.has(w)));

/**
 * Unmet demand needs the shop's own words: an inquiry answered with "not available". Not a lost sale.
 * The answer is attributed to an inquiry only by an explicit quote, or, for a reply with no quote
 * reference at all, when its wording shares an item word with exactly one pending inquiry. Anything
 * vaguer stays unattributed. An inquiry stays pending until a reply says whether the item is available.
 */
function unmetDemand(engine: CommunicationEngine, messages: Message[], add: Add, ev: Ev) {
  const pending: Message[] = [];
  for (const message of messages) {
    const text = currentText(message);
    if (message.direction === "inbound") {
      if (INQUIRY.test(text.toLowerCase()) && !looksLikeInstruction(text)) pending.push(message);
      continue;
    }
    const quoted = engine.replyTarget(message);
    let inquiry = quoted && pending.includes(quoted) ? quoted : null;
    let basis = "The shop replied directly to this question.";
    // A quote reference names the message being answered, even when Threadflo never received it; wording never overrides it.
    if (!inquiry && !message.replyToProviderMessageId) {
      const words = itemWords(text);
      const named = pending.filter((p) => [...itemWords(currentText(p))].some((w) => words.has(w)));
      if (named.length === 1) {
        inquiry = named[0];
        const shared = [...itemWords(currentText(inquiry))].filter((w) => words.has(w));
        basis = `Matched by wording: this is the only pending question that mentions ${shared.map((w) => `“${w}”`).join(" or ")}.`;
      }
    }
    if (!inquiry) continue;
    const lower = text.toLowerCase();
    const unavailable = SAYS_UNAVAILABLE.test(lower);
    // Only an answer about availability settles the question; an acknowledgement leaves it open for a later reply.
    if (!unavailable && (STILL_CHECKING.test(lower) || !SAYS_AVAILABLE.test(lower))) continue;
    pending.splice(pending.indexOf(inquiry), 1);
    if (unavailable) add({ domain: "customer", kind: "unmet_demand", summary: "Customer asked for an item; the shop replied that it is unavailable", evidence: [ev(inquiry, currentText(inquiry)), ev(message, text)], confidence: 0.6, epistemic: "observation", proposedAction: { description: "Review whether to stock this item", requiresApproval: true }, basis });
  }
  // Questions no shop reply was attributed to: their availability is unknown, not out of stock.
  for (const inquiry of pending) add({ domain: "customer", kind: "availability_unconfirmed", summary: "Availability unconfirmed", evidence: [ev(inquiry, currentText(inquiry))], confidence: 0.6, epistemic: "observation", proposedAction: null, basis: "No shop reply established whether it was available. A missing catalogue match alone says nothing about stock." });
}

export const currentText = (m: Message) => m.revisions.at(-1)?.text ?? (m.body.type === "text" ? m.body.text : m.body.type === "media" ? m.body.caption || "" : "");

/** Heuristic flag only. The real defence is that no rule executes text. */
export function looksLikeInstruction(text: string) {
  return /\b(ignore (all |previous |prior )?instructions|system:|you are now|mark .* (as )?paid|message all customers)/i.test(text);
}
