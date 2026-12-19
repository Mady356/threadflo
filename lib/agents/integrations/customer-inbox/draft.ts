import type {
  CatalogueItem,
  DraftReply,
  MessageAnalysis,
  ProductReference,
  ReviewedFact,
  Topic,
} from "./types";

/**
 * Unsent draft replies for staff. Same evidence rule as `product.customer_reply`
 * (lib/intelligence/product-evidence.ts): a product statement is made only from
 * a reviewed fact with a value, a supported attribute and an accepted basis,
 * and never when observations conflict. Stock, price, order status and payment
 * are never stated; they become explicit "staff to confirm" items. Customer
 * text is never quoted back.
 */

const declared = new Set([
  "supplier_declared",
  "manufacturer_declared",
  "label_declared",
]);
const observed = new Set([...declared, "measured", "staff_observed"]);
/** Mirrors `replyFields` in lib/intelligence/product-evidence.ts. */
export const REPLY_FIELDS = new Map<
  string,
  { name: string; bases: Set<string>; topic: Topic }
>([
  ["colour.primary", { name: "main colour", bases: observed, topic: "colour" }],
  [
    "colour.secondary",
    { name: "secondary colour", bases: observed, topic: "colour" },
  ],
  ["colour.shade_label", { name: "shade", bases: observed, topic: "colour" }],
  ["pattern.family", { name: "pattern", bases: observed, topic: "pattern" }],
  ["closure.type", { name: "closure", bases: observed, topic: "closure" }],
  [
    "materials.fibre_composition",
    { name: "fibre composition", bases: declared, topic: "material" },
  ],
  [
    "materials.fabric_name",
    { name: "material", bases: declared, topic: "material" },
  ],
  ["size.label", { name: "labelled size", bases: declared, topic: "size" }],
  [
    "care.instructions",
    { name: "care guidance", bases: declared, topic: "care" },
  ],
]);
const MAX_FACTS = 8;

export function usableFacts(
  facts: ReviewedFact[],
  sku: string,
): ReviewedFact[] {
  const forSku = facts.filter((f) => f.sku === sku);
  return forSku.filter((f) => {
    const field = REPLY_FIELDS.get(f.attribute);
    const conflicting =
      f.conflict ||
      forSku.some(
        (o) =>
          o.attribute === f.attribute &&
          o.reviewId &&
          o.value?.trim() !== f.value?.trim(),
      );
    return (
      !!field &&
      !!f.reviewId &&
      !!f.value?.trim() &&
      f.value.length <= 160 &&
      field.bases.has(f.basis) &&
      !conflicting
    );
  });
}

export function itemLabel(item: CatalogueItem): string {
  const size =
    item.size && !/^(one|free)\s*size$/i.test(item.size)
      ? ` (size ${item.size})`
      : "";
  return `${[item.colour, item.title].filter(Boolean).join(" ")}${size}`;
}

function uncataloguedLabel(ref: ProductReference): string {
  return ref.item.replace(/^uncatalogued:/, "").replace(/-/g, " ");
}

export function buildDraft(input: {
  messages: MessageAnalysis[];
  linkedOrders: string[];
  catalogue: Map<string, CatalogueItem>;
  facts: ReviewedFact[];
}): DraftReply | null {
  const { messages, catalogue, facts } = input;
  if (!messages.length) return null;
  const said: string[] = [];
  const toConfirm: string[] = [];
  const factIds: string[] = [];
  const categories = new Set(messages.map((m) => m.category));
  const orders = input.linkedOrders.length
    ? ` ${input.linkedOrders.join(", ")}`
    : "";

  if (categories.has("return_or_complaint")) {
    said.push(
      "We are sorry to hear about this. Our team will look into it and get back to you.",
    );
    toConfirm.push("Return or exchange eligibility under the shop's policy");
  }
  if (categories.has("payment_claim")) {
    said.push(
      `Thank you. We will check this payment against our records${orders ? ` for order${orders}` : ""} and confirm.`,
    );
    toConfirm.push(
      `Cash to verify the payment${orders ? ` for${orders}` : ""} against bank or UPI records (do not mark anything paid from this message)`,
    );
  }
  if (categories.has("order_status")) {
    said.push(`Thank you for checking on your order${orders}.`);
    toConfirm.push(
      orders
        ? `Current status of order${orders} in Sales`
        : "Which order the customer means (no order reference found)",
    );
  }
  const seen = new Set<string>();
  for (const m of messages.filter((x) => x.category === "product_request")) {
    for (const ref of m.references) {
      if (seen.has(ref.item)) continue;
      seen.add(ref.item);
      const item = catalogue.get(ref.item);
      if (ref.status === "not_in_catalogue") {
        toConfirm.push(
          `Whether the shop can offer ${uncataloguedLabel(ref)} (not in the catalogue)`,
        );
        continue;
      }
      if (ref.status === "ambiguous") {
        const sizes = new Set(
          ref.candidates.map((sku) => catalogue.get(sku)?.size),
        );
        said.push(
          sizes.size > 1
            ? "Could you tell us which size you would like?"
            : "Could you tell us which product you mean?",
        );
        continue;
      }
      if (!item) continue;
      const label = itemLabel(item);
      if (m.topics.includes("availability"))
        toConfirm.push(
          `Current availability of the ${label}${ref.quantityStated ? ` for ${ref.quantity} piece${ref.quantity === 1 ? "" : "s"}` : ""}`,
        );
      if (m.topics.includes("price")) toConfirm.push(`Price of the ${label}`);
      const usable = usableFacts(facts, item.sku).filter((f) =>
        m.topics.includes(REPLY_FIELDS.get(f.attribute)!.topic),
      );
      for (const fact of usable.slice(0, MAX_FACTS - factIds.length)) {
        const value = fact
          .value!.trim()
          .replace(/\s+/g, " ")
          .replace(/\.$/, "");
        said.push(
          `For the ${label}, the ${REPLY_FIELDS.get(fact.attribute)!.name} is ${value}.`,
        );
        factIds.push(fact.observationId);
      }
      for (const topic of [
        "material",
        "care",
        "size",
        "colour",
        "pattern",
        "closure",
      ] as const) {
        if (
          !m.topics.includes(topic) ||
          usable.some((f) => REPLY_FIELDS.get(f.attribute)!.topic === topic)
        )
          continue;
        if (topic === "size" && ref.size) continue;
        toConfirm.push(
          `${topic === "care" ? "Care guidance" : topic[0].toUpperCase() + topic.slice(1)} of the ${label} (no reviewed detail)`,
        );
      }
    }
    if (!m.references.length)
      toConfirm.push(
        "Which product the customer is asking about (no catalogue match)",
      );
  }
  if (categories.has("unclear"))
    toConfirm.push(
      "What the customer is asking (the message did not match a known request)",
    );
  if (
    categories.has("compliment_or_other") &&
    said.length === 0 &&
    toConfirm.length === 0
  )
    said.push("Thank you so much for the kind words!");

  const unique = [...new Set(toConfirm)];
  const text = [
    "Hello, thank you for your message.",
    ...said,
    ...unique.map((c) => `[Staff to confirm: ${c}.]`),
  ].join(" ");
  return {
    status: unique.length ? "needs_staff_confirmation" : "draft_ready",
    text,
    factIds,
    toConfirm: unique,
    sent: false,
  };
}
