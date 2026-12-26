/**
 * Draft messages for staff to send through their usual channel (INT-AGT-006). Polite, India-appropriate,
 * and built only from this buyer's own records. Names are cleaned and contact details redacted; phone
 * numbers, emails and other buyers' data are never interpolated.
 */
import {
  cleanText,
  containsContactDetail,
  formatDate,
  formatPaise,
  greetingName,
} from "../wholesale-catalogue/text";
import type { Draft, WholesaleBuyer } from "./types";

export type OverdueLine = {
  number: string;
  date: string;
  dueDate: string;
  balancePaise: number;
};

function greeting(buyer: WholesaleBuyer) {
  // Names are source data: only a plain name is used; anything else falls back to a neutral greeting.
  const contact = greetingName(buyer.contactName);
  if (contact) return `Namaste ${contact} ji,`;
  const business = greetingName(buyer.name);
  return business ? `Namaste ${business} team,` : "Namaste,";
}

function signOff(businessName: string) {
  return ["Warm regards,", cleanText(businessName, 60).text];
}

function draft(kind: Draft["kind"], lines: string[]): Draft {
  let text = lines.join("\n");
  // Belt and braces: names are already redacted, but no draft may carry a contact detail.
  if (containsContactDetail(text))
    text = lines.map((line) => cleanText(line, 1000).text).join("\n");
  return {
    kind,
    channel: "staff_usual_channel",
    text,
    requiresStaffReview: true,
    autoSend: false,
  };
}

export function paymentReminder(
  buyer: WholesaleBuyer,
  businessName: string,
  overdue: OverdueLine[],
): Draft {
  const plural = overdue.length > 1;
  const trade = buyer.kind !== "customer";
  return draft("payment_reminder", [
    greeting(buyer),
    "",
    `${trade ? "Hope business is going well. " : ""}This is a gentle reminder that, as per our records, the following invoice${plural ? "s are" : " is"} past the due date:`,
    ...overdue.map(
      (l) =>
        `• ${cleanText(l.number, 30).text} dated ${formatDate(l.date)}: ${formatPaise(l.balancePaise)} due on ${formatDate(l.dueDate)}`,
    ),
    "",
    "If the payment has already been made, kindly share the transaction details so we can update our records. Please let us know if you need a copy of any invoice.",
    "",
    trade ? "Thank you for your continued business." : "Thank you.",
    ...signOff(businessName),
  ]);
}

export function reorderNudge(
  buyer: WholesaleBuyer,
  businessName: string,
  lastOrderOn: string,
  daysSince: number,
  collection: string | null,
): Draft {
  const extra = collection
    ? `, including our new collection "${cleanText(collection, 60).text}"`
    : "";
  return draft("reorder_nudge", [
    greeting(buyer),
    "",
    `It has been about ${daysSince} days since your last order with us (${formatDate(lastOrderOn)}). If you are planning to restock, we would be happy to share what is currently available${extra}.`,
    "",
    "Just reply with what you are looking for and we will send the catalogue.",
    "",
    ...signOff(businessName),
  ]);
}

export function newCollectionNote(
  buyer: WholesaleBuyer,
  businessName: string,
  title: string,
): Draft {
  return draft("new_collection_note", [
    greeting(buyer),
    "",
    `We have just launched our new collection, "${cleanText(title, 60).text}". Would you like us to send you the catalogue with your trade prices?`,
    "",
    "Thank you for your continued support.",
    ...signOff(businessName),
  ]);
}

export type RhythmNudgeItem = {
  /** A plain category label (already checked), or null to use a neutral phrase. */
  label: string | null;
  daysSince: number;
};

/** Reorder nudge built from the buyer's own cadence. Category names are shown only when they are plain words. */
export function rhythmNudge(
  buyer: WholesaleBuyer,
  businessName: string,
  items: RhythmNudgeItem[],
): Draft {
  const parts = items.map((i) =>
    i.label
      ? `${i.label.toLowerCase()} (last order about ${i.daysSince} days ago)`
      : `your usual range (last order about ${i.daysSince} days ago)`,
  );
  const list =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
      : parts[0];
  return draft("reorder_nudge", [
    greeting(buyer),
    "",
    `Hope business is going well. We noticed it may be time to restock ${list}. We would be happy to share what is currently available.`,
    "",
    "Just reply with what you are looking for and we will send the catalogue with your trade prices.",
    "",
    ...signOff(businessName),
  ]);
}
