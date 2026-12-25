/**
 * WhatsApp share plan for a wholesale catalogue. Produces message text for STAFF to send from their
 * usual channel (INT-AGT-006): nothing is sent, scheduled or auto-forwarded here.
 *
 * Each buyer gets a catalogue planned for THEIR tier only, so a buyer never receives another tier's
 * prices. Buyer phone numbers are never read into the output.
 */
import { planCatalogue } from "./plan";
import type {
  CataloguePlan,
  CatalogueRequest,
  CatalogueSnapshot,
  TierId,
} from "./types";
import { cleanText, formatDate, greetingName } from "./text";

export type CatalogueBuyer = {
  id: string;
  name: string;
  tier: TierId | null;
  contactName?: string | null;
  /** Source field; never copied into a draft. */
  phone?: string | null;
  optedOutOfCatalogues?: boolean;
};

export type ShareHoldReason =
  | "tier_not_recorded"
  | "unknown_tier"
  | "opted_out"
  | "catalogue_abstained"
  | "no_products";

export type ShareDraft = {
  buyerId: string;
  status: "ready_for_staff" | "held";
  holdReasons: ShareHoldReason[];
  /** Plan whose rendered PDF staff should attach; null when held. */
  planRevision: string | null;
  fileName: string | null;
  message: string | null;
  staffNote: string;
  channel: "staff_whatsapp";
  autoSend: false;
};

export type SharePlan = {
  agent: "wholesale-catalogue";
  kind: "share_plan";
  requestId: string;
  /** One catalogue plan per tier actually needed; keyed by tier id (internal, never put in a message). */
  plans: Record<TierId, CataloguePlan>;
  drafts: ShareDraft[];
  authorizedActions: [];
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "catalogue";

export function catalogueFileName(plan: CataloguePlan, title: string) {
  // The revision is opaque: the file name never names the tier.
  return `${slug(title)}-${plan.revision}.pdf`;
}

export function planCatalogueShare(
  snapshot: CatalogueSnapshot,
  request: CatalogueRequest,
  buyers: CatalogueBuyer[],
): SharePlan {
  const plans: Record<TierId, CataloguePlan> = {};
  const drafts: ShareDraft[] = [];
  const sortedBuyers = [...buyers].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const buyer of sortedBuyers) {
    const held = (reasons: ShareHoldReason[], note: string): ShareDraft => ({
      buyerId: buyer.id,
      status: "held",
      holdReasons: reasons,
      planRevision: null,
      fileName: null,
      message: null,
      staffNote: note,
      channel: "staff_whatsapp",
      autoSend: false,
    });
    if (buyer.optedOutOfCatalogues) {
      drafts.push(
        held(["opted_out"], "Buyer asked not to receive catalogues."),
      );
      continue;
    }
    if (!buyer.tier) {
      drafts.push(
        held(
          ["tier_not_recorded"],
          "Record this buyer's price tier before sharing a priced catalogue.",
        ),
      );
      continue;
    }
    if (!snapshot.tiers.includes(buyer.tier)) {
      drafts.push(
        held(
          ["unknown_tier"],
          "This buyer's recorded tier is not a configured price tier; check it first.",
        ),
      );
      continue;
    }
    const plan = (plans[buyer.tier] ??= planCatalogue(snapshot, {
      ...request,
      buyerTier: buyer.tier,
    }));
    if (plan.status !== "planned") {
      drafts.push(held(["catalogue_abstained"], plan.caveats.join(" ")));
      continue;
    }
    const count = plan.evidence.productIds.length;
    if (!count) {
      drafts.push(
        held(
          ["no_products"],
          "No products qualify for this buyer's catalogue.",
        ),
      );
      continue;
    }
    // Names are source data: only a plain name is used in the greeting.
    const contact = greetingName(buyer.contactName);
    const business = greetingName(buyer.name);
    const greeting = contact
      ? ` ${contact} ji`
      : business
        ? ` ${business} team`
        : "";
    const businessName = cleanText(
      request.branding.businessName,
      60,
      false,
    ).text;
    const title = cleanText(request.title, 60).text;
    const message = [
      `Namaste${greeting},`,
      "",
      `Please find attached our ${title} catalogue (${count} design${count === 1 ? "" : "s"}), prepared on ${formatDate(request.asOf)}. The prices shown are your trade prices; stock is confirmed when you place the order.`,
      "",
      "To order, simply reply with the design codes and quantities. Thank you for your continued support.",
      "",
      "Warm regards,",
      businessName,
    ].join("\n");
    drafts.push({
      buyerId: buyer.id,
      status: "ready_for_staff",
      holdReasons: [],
      planRevision: plan.revision,
      fileName: catalogueFileName(plan, title),
      message,
      staffNote:
        "Attach the PDF rendered from this plan revision only. Review before sending; do not forward it to other buyers.",
      channel: "staff_whatsapp",
      autoSend: false,
    });
  }
  return {
    agent: "wholesale-catalogue",
    kind: "share_plan",
    requestId: request.id,
    plans,
    drafts,
    authorizedActions: [],
  };
}
